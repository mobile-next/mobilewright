import { Device } from '@mobilewright/core';
import type { MobilewrightDriver, PausedRequest } from '@mobilewright/protocol';
import { expect } from './fixtures.js';
import { testWithoutDevice as test } from './test-without-device.js';

const APP = 'com.example.app';
const REQUEST: PausedRequest = { id: 'r1', url: 'https://example.com/', method: 'GET', headers: {}, body: null };

/** A connected device with a running app, whose requests come from `request()`. */
async function deviceWithApp(): Promise<{ device: Device; request: () => void }> {
  let request = (): void => {};
  const driver = {
    launchApp: async () => {},
    getForegroundApp: async () => ({ bundleId: APP }),
    disconnect: async () => {},
    networkBridge: {
      attach: async (_bundleId: string, callbacks: { onRequestPaused: (request: PausedRequest) => void }) => {
        request = () => { callbacks.onRequestPaused(REQUEST); };
        return { fulfill: async () => {}, continue: async () => {}, abort: async () => {}, close: async () => {} };
      },
    },
  };
  const device = new Device(driver as unknown as MobilewrightDriver);
  await device.launchApp(APP);
  return { device, request: () => { request(); } };
}

// The error marks the test failed, so each test undoes that once it has inspected what the runner recorded.
function takeRecordedErrors(): Array<string | undefined> {
  const info = test.info();
  const messages = info.errors.map((error) => error.message);
  expect(info.status).toBe(messages.length > 0 ? 'failed' : 'passed');
  info.errors.length = 0;
  info.status = 'passed';
  return messages;
}

test.describe('device.route() with the Playwright runner', () => {
  test('a handler that throws fails the test, which keeps running', async () => {
    const { device, request } = await deviceWithApp();
    await device.route('**', () => { throw new Error('boom'); });

    request();

    await expect.poll(() => test.info().errors.length).toBe(1);
    const errors = takeRecordedErrors();
    expect(errors).toHaveLength(1);
    expect(errors[0]).toContain('boom');
    await device.disconnect();
  });

  test('a failed assertion in a handler that is still running when the test ends fails it', async () => {
    const { device, request } = await deviceWithApp();
    await device.route('**', async (route) => {
      await new Promise((resolve) => setTimeout(resolve, 50));
      expect(route.request().method()).toBe('POST');
    });

    request();
    // what the device fixture does once the test is over
    await device.disconnect();

    const errors = takeRecordedErrors();
    expect(errors).toHaveLength(1);
    expect(errors[0]).toContain('POST');
  });

  test('a test after those is not affected', async () => {
    const { device, request } = await deviceWithApp();
    await device.route('**', (route) => route.fulfill());

    request();
    await device.disconnect();

    expect(takeRecordedErrors()).toEqual([]);
  });
});
