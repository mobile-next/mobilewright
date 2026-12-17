import { expect, test as base, type TestInfo } from '@playwright/test';
import { mock } from 'node:test';
import {
  createDevicePoolClient,
  Device,
  type AllocationCriteria,
  type DevicePoolClient,
} from 'mobilewright';
import { test as mobileTest } from './fixtures.js';

type DeviceFixtureOptions = { platform: 'android'; deviceName?: RegExp };
type DeviceFixture = (
  options: DeviceFixtureOptions,
  use: (device: Device) => Promise<void>,
  testInfo: TestInfo,
) => Promise<void>;
type FixtureRegistration = {
  fixtures: { device?: [DeviceFixture, unknown] };
};
type FixtureRunOptions = {
  deviceName?: RegExp;
  connectionError?: Error;
  disconnectionError?: Error;
};
type DeviceFixtureHarness = {
  run: (options?: FixtureRunOptions) => Promise<void>;
  allocations: AllocationCriteria[];
  releasedAllocationIds: string[];
};

function getRegisteredDeviceFixture(): DeviceFixture {
  // Invoke the registered fixture directly so a setup or teardown error can be asserted.
  const key = Object.getOwnPropertySymbols(mobileTest).find((symbol) => symbol.description === 'testType');
  if (!key) {
    throw new Error('Playwright test type registration was not found');
  }
  const registration = Reflect.get(mobileTest, key) as { fixtures: FixtureRegistration[] };
  const fixture = registration.fixtures.findLast(({ fixtures }) => fixtures.device)?.fixtures.device?.[0];
  if (!fixture) {
    throw new Error('Mobilewright device fixture was not found');
  }
  return fixture;
}

const test = base.extend<{ deviceFixture: DeviceFixtureHarness }>({
  deviceFixture: async ({}, use, testInfo) => {
    const previousUrl = process.env['MOBILEWRIGHT_COORDINATOR_URL'];
    process.env['MOBILEWRIGHT_COORDINATOR_URL'] = 'http://127.0.0.1:1';
    const allocations: AllocationCriteria[] = [];
    const releasedAllocationIds: string[] = [];
    let options: FixtureRunOptions = {};

    try {
      const client = Object.getPrototypeOf(createDevicePoolClient()) as DevicePoolClient;
      mock.method(client, 'allocate', async (criteria: AllocationCriteria) => {
        allocations.push(criteria);
        return { allocationId: 'pixel-allocation', deviceId: 'pixel', platform: 'android' };
      });
      mock.method(client, 'release', async (allocationId: string) => {
        releasedAllocationIds.push(allocationId);
      });
      mock.method(Device.prototype, 'connect', async () => {
        if (options.connectionError) {
          throw options.connectionError;
        }
        return { deviceId: 'pixel', platform: 'android' };
      });
      mock.method(Device.prototype, 'disconnect', async () => {
        if (options.disconnectionError) {
          throw options.disconnectionError;
        }
      });

      const fixture = getRegisteredDeviceFixture();
      await use({
        run: (runOptions = {}) => {
          options = runOptions;
          return fixture({ platform: 'android', deviceName: options.deviceName }, async () => {}, testInfo);
        },
        allocations,
        releasedAllocationIds,
      });
    } finally {
      mock.restoreAll();
      if (previousUrl === undefined) {
        delete process.env['MOBILEWRIGHT_COORDINATOR_URL'];
      } else {
        process.env['MOBILEWRIGHT_COORDINATOR_URL'] = previousUrl;
      }
    }
  },
});

test('the device fixture releases its allocation when connecting fails', async ({ deviceFixture }) => {
  const connectionError = new Error('connection failed');
  await expect(deviceFixture.run({ connectionError })).rejects.toThrow('connection failed');

  expect(deviceFixture.releasedAllocationIds).toEqual(['pixel-allocation']);
});

test('the device fixture releases its allocation when disconnecting fails', async ({ deviceFixture }) => {
  const disconnectionError = new Error('disconnection failed');
  await expect(deviceFixture.run({ disconnectionError })).rejects.toThrow('disconnection failed');

  expect(deviceFixture.releasedAllocationIds).toEqual(['pixel-allocation']);
});

test('the device fixture sends case-insensitive name matching to the allocator', async ({ deviceFixture }) => {
  await deviceFixture.run({ deviceName: /^pixel 9a$/i });

  expect(deviceFixture.allocations).toEqual([
    expect.objectContaining({ deviceNamePattern: '^pixel 9a$', deviceNameFlags: 'i' }),
  ]);
});
