import { test, expect } from '@playwright/test';
import type { LaunchOptions, MobilewrightDriver } from '@mobilewright/protocol';
import { connectDevice, terminateAppIfRunning } from './launchers.js';

function createDeviceWhoseTerminateFails(message: string) {
  return {
    terminateApp: async () => {
      throw new Error(message);
    },
  };
}

test.describe('terminateAppIfRunning', () => {
  test('ignores a physical iOS device reporting the app is not running', async () => {
    const device = createDeviceWhoseTerminateFails('process of com.example not found');
    await expect(terminateAppIfRunning(device, 'com.example')).resolves.toBeUndefined();
  });

  test('rethrows when the app is not installed', async () => {
    const device = createDeviceWhoseTerminateFails('com.example not installed');
    await expect(terminateAppIfRunning(device, 'com.example')).rejects.toThrow('com.example not installed');
  });

  test('rethrows connection failures', async () => {
    const device = createDeviceWhoseTerminateFails('WebSocket is not connected');
    await expect(terminateAppIfRunning(device, 'com.example')).rejects.toThrow('WebSocket is not connected');
  });
});

test.describe('connectDevice', () => {
  function driverRecordingLaunches(): { driver: MobilewrightDriver; launches: Array<LaunchOptions | undefined> } {
    const launches: Array<LaunchOptions | undefined> = [];
    const driver: Partial<MobilewrightDriver> = {
      connect: async () => ({ deviceId: 'device1', platform: 'ios' }),
      launchApp: async (_bundleId, opts) => {
        launches.push(opts);
      },
      getForegroundApp: async () => ({ bundleId: 'com.example' }),
    };
    return { driver: driver as MobilewrightDriver, launches };
  }

  test('appLaunchOptions reach a launch that passes no options, like the one before each test', async () => {
    const { driver, launches } = driverRecordingLaunches();
    const device = await connectDevice({
      platform: 'ios',
      deviceId: 'device1',
      driver,
      appLaunchOptions: { args: { featureX: 'on' }, env: { LOG_LEVEL: 'debug' } },
    });

    await device.launchApp('com.example');

    expect(launches).toEqual([{ args: { featureX: 'on' }, env: { LOG_LEVEL: 'debug' } }]);
  });
});
