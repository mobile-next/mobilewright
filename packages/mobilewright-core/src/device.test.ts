import { test, expect } from '@playwright/test';
import type {
  AppLaunchOptions,
  FoldState,
  Geolocation,
  LaunchOptions,
  MobilewrightDriver,
  Orientation,
  AppInfo,
  DeviceInfo,
  ScreenSize,
} from '@mobilewright/protocol';
import { Device } from './device.js';
import { App } from './app.js';

function createMockDriver(screenSize: ScreenSize): MobilewrightDriver {
  return {
    connect: async () => ({ deviceId: 'device1', platform: 'ios' as const }),
    disconnect: async () => {},
    getViewHierarchy: async () => [],
    tap: async () => {},
    doubleTap: async () => {},
    longPress: async () => {},
    typeText: async () => {},
    pressKeys: async () => {},
    fill: async () => {},
    swipe: async () => {},
    gesture: async () => {},
    pressButton: async () => {},
    isKeyboardVisible: async () => false,
    hideKeyboard: async () => {},
    screenshot: async () => Buffer.from(''),
    getScreenSize: async () => screenSize,
    getOrientation: async () => 'portrait' as Orientation,
    setOrientation: async () => {},
    setGeolocation: async () => {},
    setFoldState: async () => {},
    launchApp: async () => {},
    terminateApp: async () => {},
    clearAppData: async () => {},
    listApps: async () => [] as AppInfo[],
    getForegroundApp: async () => ({ bundleId: 'com.test' }),
    installApp: async () => {},
    uninstallApp: async () => {},
    listDevices: async () => [] as DeviceInfo[],
    openUrl: async () => {},
    startRecording: async () => {},
    stopRecording: async () => ({}),
    allocate: async () => ({ deviceId: 'device1', platform: 'ios' as const }),
    release: async () => {},
  };
}

test.describe('Device.screenSize', () => {
  test('returns the width, height, and scale from the driver', async () => {
    const driver = createMockDriver({ width: 390, height: 844, scale: 3 });
    const device = new Device(driver);

    const size = await device.screenSize();

    expect(size).toEqual({ width: 390, height: 844, scale: 3 });
  });
});

test.describe('Device.applyDeviceSettings', () => {
  test('forwards the settings to the driver', async () => {
    const driver = createMockDriver({ width: 390, height: 844, scale: 3 });
    const applied: unknown[] = [];
    driver.applyDeviceSettings = async (settings) => {
      applied.push(settings);
    };
    const device = new Device(driver);

    await device.applyDeviceSettings({ animations: 'off' });

    expect(applied).toEqual([{ animations: 'off' }]);
  });

  test('no-ops when the driver does not support device settings', async () => {
    const driver = createMockDriver({ width: 390, height: 844, scale: 3 });
    expect(driver.applyDeviceSettings).toBeUndefined();
    const device = new Device(driver);

    await expect(device.applyDeviceSettings({ animations: 'off' })).resolves.toBeUndefined();
  });
});

test.describe('Device.id', () => {
  test('returns the deviceId from the connected session', async () => {
    const driver = createMockDriver({ width: 390, height: 844, scale: 3 });
    const device = new Device(driver);

    await device.connect({ platform: 'ios' });

    expect(device.id).toBe('device1');
  });

  test('throws when read before connect()', () => {
    const driver = createMockDriver({ width: 390, height: 844, scale: 3 });
    const device = new Device(driver);

    expect(() => device.id).toThrow(/not connected yet/);
  });
});

test.describe('Device.setGeolocation', () => {
  function createGeolocationRecordingDriver(): { driver: MobilewrightDriver; calls: Array<Geolocation | null> } {
    const driver = createMockDriver({ width: 390, height: 844, scale: 3 });
    const calls: Array<Geolocation | null> = [];
    driver.setGeolocation = async (geolocation) => {
      calls.push(geolocation);
    };
    return { driver, calls };
  }

  test('passes the coordinates to the driver', async () => {
    const { driver, calls } = createGeolocationRecordingDriver();
    const device = new Device(driver);

    await device.setGeolocation({ latitude: -17.833, longitude: 177.947 });

    expect(calls).toEqual([{ latitude: -17.833, longitude: 177.947 }]);
  });

  test('clears the override when called with null', async () => {
    const { driver, calls } = createGeolocationRecordingDriver();
    const device = new Device(driver);

    await device.setGeolocation(null);

    expect(calls).toEqual([null]);
  });

  test('clears the override when called with no arguments', async () => {
    const { driver, calls } = createGeolocationRecordingDriver();
    const device = new Device(driver);

    await device.setGeolocation();

    expect(calls).toEqual([null]);
  });

  test('throws when latitude is out of range', async () => {
    const { driver, calls } = createGeolocationRecordingDriver();
    const device = new Device(driver);

    await expect(device.setGeolocation({ latitude: 90.1, longitude: 0 })).rejects.toThrow(/latitude/);
    await expect(device.setGeolocation({ latitude: -90.1, longitude: 0 })).rejects.toThrow(/latitude/);
    expect(calls).toEqual([]);
  });

  test('throws when longitude is out of range', async () => {
    const { driver, calls } = createGeolocationRecordingDriver();
    const device = new Device(driver);

    await expect(device.setGeolocation({ latitude: 0, longitude: 180.1 })).rejects.toThrow(/longitude/);
    await expect(device.setGeolocation({ latitude: 0, longitude: -180.1 })).rejects.toThrow(/longitude/);
    expect(calls).toEqual([]);
  });
});

test.describe('Device.setFoldState', () => {
  function createFoldRecordingDriver(): { driver: MobilewrightDriver; calls: FoldState[] } {
    const driver = createMockDriver({ width: 390, height: 844, scale: 3 });
    const calls: FoldState[] = [];
    driver.setFoldState = async (state) => {
      calls.push(state);
    };
    return { driver, calls };
  }

  test('passes named states and angles to the driver', async () => {
    const { driver, calls } = createFoldRecordingDriver();
    const device = new Device(driver);

    await device.setFoldState('half-open');
    await device.setFoldState(45);

    expect(calls).toEqual(['half-open', 45]);
  });

  test('throws when the angle is out of range', async () => {
    const { driver, calls } = createFoldRecordingDriver();
    const device = new Device(driver);

    await expect(device.setFoldState(-1)).rejects.toThrow(/angle/);
    await expect(device.setFoldState(180.1)).rejects.toThrow(/angle/);
    await expect(device.setFoldState(NaN)).rejects.toThrow(/angle/);
    expect(calls).toEqual([]);
  });
});

test.describe('Device step reporting', () => {
  function createRecordingStepFn(titles: string[]) {
    return (title: string, fn: () => Promise<unknown>) => {
      titles.push(title);
      return fn();
    };
  }

  test('reports app and device actions as test steps', async () => {
    const driver = createMockDriver({ width: 390, height: 844, scale: 3 });
    const device = new Device(driver);
    const titles: string[] = [];
    device.setStepFn(createRecordingStepFn(titles));

    await device.launchApp('com.test');
    await device.terminateApp('com.test');
    await device.installApp('/tmp/app.apk');
    await device.uninstallApp('com.test');
    await device.openUrl('https://example.com');
    await device.setOrientation('landscape');
    await device.setGeolocation({ latitude: -17.833, longitude: 177.947 });

    expect(titles).toEqual([
      'device.launchApp()',
      'device.terminateApp()',
      'device.installApp()',
      'device.uninstallApp()',
      'device.openUrl()',
      'device.setOrientation()',
      'device.setGeolocation()',
    ]);
  });

  test('propagates the step function to the screen', async () => {
    const driver = createMockDriver({ width: 390, height: 844, scale: 3 });
    const device = new Device(driver);
    const titles: string[] = [];
    device.setStepFn(createRecordingStepFn(titles));

    await device.screen.tap(10, 20);

    expect(titles).toEqual(['screen.tap()']);
  });
});

test.describe('Device.app', () => {
  function createClearRecordingDriver(): { driver: MobilewrightDriver; clearedBundleIds: string[] } {
    const clearedBundleIds: string[] = [];
    const driver = createMockDriver({ width: 390, height: 844, scale: 3 });
    driver.clearAppData = async (bundleId) => {
      clearedBundleIds.push(bundleId);
    };
    return { driver, clearedBundleIds };
  }

  test('returns a new App on each call', () => {
    const device = new Device(createMockDriver({ width: 390, height: 844, scale: 3 }));

    const first = device.app('com.test');
    const second = device.app('com.test');

    expect(first).toBeInstanceOf(App);
    expect(second).not.toBe(first);
  });

  test('the App knows its bundle id', () => {
    const device = new Device(createMockDriver({ width: 390, height: 844, scale: 3 }));

    expect(device.app('com.test').bundleId).toBe('com.test');
  });

  test('clearData clears the data of that app', async () => {
    const { driver, clearedBundleIds } = createClearRecordingDriver();
    const device = new Device(driver);

    await device.app('com.test').clearData();

    expect(clearedBundleIds).toEqual(['com.test']);
  });

  test('clearData is reported as one app.clearData() step', async () => {
    const { driver } = createClearRecordingDriver();
    const device = new Device(driver);
    const app = device.app('com.test');
    const titles: string[] = [];
    // set after app() on purpose: the test fixture wires steps late, and an App must still report
    device.setStepFn((title, fn) => {
      titles.push(title);
      return fn();
    });

    await app.clearData();

    expect(titles).toEqual(['app.clearData()']);
  });

  test('clearData surfaces the driver error', async () => {
    const driver = createMockDriver({ width: 390, height: 844, scale: 3 });
    driver.clearAppData = async () => {
      throw new Error('clearing app data is not supported on real iOS devices');
    };
    const device = new Device(driver);

    await expect(device.app('com.test').clearData()).rejects.toThrow('not supported on real iOS devices');
  });
});

// A driver written before fill() was added, such as BrowserStack's: it clears and types instead.
function createLegacyDriverRecordingCalls(calls: string[]): MobilewrightDriver {
  const withoutFill: Partial<MobilewrightDriver> = createMockDriver({ width: 390, height: 844, scale: 3 });
  delete withoutFill.fill;
  const legacy = {
    ...withoutFill,
    clearText: async () => { calls.push('clearText'); },
    typeText: async (text: string) => { calls.push(`typeText:${text}`); },
  };
  // ponytail: plain JS drivers reach Device without fill(), only a cast models that in TypeScript
  return legacy as unknown as MobilewrightDriver;
}

test.describe('Device with a driver that has no fill()', () => {
  test('fill clears the field and types the text', async () => {
    const calls: string[] = [];
    const device = new Device(createLegacyDriverRecordingCalls(calls));

    await device.driver.fill('hello');

    expect(calls).toEqual(['clearText', 'typeText:hello']);
  });

  test('fill with empty text only clears the field', async () => {
    const calls: string[] = [];
    const device = new Device(createLegacyDriverRecordingCalls(calls));

    await device.driver.fill('');

    expect(calls).toEqual(['clearText']);
  });
});

test.describe('Device.launchApp() launch options', () => {
  function deviceRecordingLaunches(defaults?: AppLaunchOptions): { device: Device; launches: Array<LaunchOptions | undefined> } {
    const driver = createMockDriver({ width: 390, height: 844, scale: 3 });
    const launches: Array<LaunchOptions | undefined> = [];
    driver.launchApp = async (_bundleId, opts) => {
      launches.push(opts);
    };
    return { device: new Device(driver, { appLaunchOptions: defaults }), launches };
  }

  test('the default args and env reach a launch that passes none', async () => {
    const { device, launches } = deviceRecordingLaunches({ args: { featureX: 'on' }, env: { LOG_LEVEL: 'debug' } });

    await device.launchApp('com.test');

    expect(launches).toEqual([{ args: { featureX: 'on' }, env: { LOG_LEVEL: 'debug' } }]);
  });

  test('a launch overrides one default key and keeps the rest', async () => {
    const { device, launches } = deviceRecordingLaunches({ args: { featureX: 'on', apiBaseUrl: 'https://staging.example.com' } });

    await device.launchApp('com.test', { args: { featureX: 'off' }, locales: ['fr-FR'] });

    expect(launches).toEqual([{
      locales: ['fr-FR'],
      args: { featureX: 'off', apiBaseUrl: 'https://staging.example.com' },
    }]);
  });

  test('without defaults the launch options are passed through untouched', async () => {
    const { device, launches } = deviceRecordingLaunches();

    await device.launchApp('com.test', { args: { featureX: 'on' } });

    expect(launches).toEqual([{ args: { featureX: 'on' } }]);
  });
});
