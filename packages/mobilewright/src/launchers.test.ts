import { test, expect } from '@playwright/test';
import type { ConnectionConfig, DeviceInfo, LaunchOptions, MobilewrightDriver } from '@mobilewright/protocol';
import { connectDevice, ios, terminateAppIfRunning } from './launchers.js';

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

// Listing devices shells out to mobilecli and takes over a second. launch() already lists them
// to find its device, so the driver must not have to list them again to learn the device type.
test.describe('launch()', () => {
  function driverWithOneSimulator() {
    const simulator: DeviceInfo = { id: 'sim-1', name: 'iPhone', platform: 'ios', type: 'simulator', state: 'online' };
    const connections: ConnectionConfig[] = [];
    const driver = {
      listDevices: async () => [simulator],
      connect: async (config: ConnectionConfig) => {
        connections.push(config);
        return { deviceId: simulator.id, platform: simulator.platform };
      },
    } as unknown as MobilewrightDriver;
    return { driver, connections };
  }

  test('tells the driver the type and name of the device it found', async () => {
    const { driver, connections } = driverWithOneSimulator();

    await ios.launch({ driver, deviceId: 'sim-1' });

    expect(connections).toHaveLength(1);
    expect(connections[0].deviceId).toBe('sim-1');
    expect(connections[0].deviceType).toBe('simulator');
    expect(connections[0].deviceName).toBe('iPhone');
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
