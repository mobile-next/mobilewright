import { test, expect } from '@playwright/test';
import { MobileNextDriver } from './driver.js';

const INSECURE_URL = 'http://localhost:1234';

function withApiKeyEnv(value: string, fn: () => void): void {
  const previous = process.env.MOBILENEXT_API_KEY;
  process.env.MOBILENEXT_API_KEY = value;
  try {
    fn();
  } finally {
    if (previous === undefined) {
      delete process.env.MOBILENEXT_API_KEY;
    } else {
      process.env.MOBILENEXT_API_KEY = previous;
    }
  }
}

// The https guard only fires when an api key is in effect, so it tells us which key was picked.
test('falls back to MOBILENEXT_API_KEY when apiKey is not provided', () => {
  withApiKeyEnv('mob_from_env', () => {
    expect(() => new MobileNextDriver({ apiUrl: INSECURE_URL })).toThrow(/must use https/);
  });
});

test('refuses to send the api key over an insecure websocket url', async () => {
  const driver = new MobileNextDriver({ apiKey: 'mob_key', testResult: { uploadReport: 'off' } });
  await expect(driver.connect({ platform: 'ios', deviceId: 'abc', url: 'ws://localhost:1234/ws' })).rejects.toThrow(/must use wss/);
});

test('explicit apiKey overrides MOBILENEXT_API_KEY', () => {
  withApiKeyEnv('mob_from_env', () => {
    expect(() => new MobileNextDriver({ apiKey: '', apiUrl: INSECURE_URL, testResult: { uploadReport: 'off' } })).not.toThrow();
  });
});

test('getForegroundApp() reports the focused activity along with the app', async () => {
  const driver = new MobileNextDriver({ apiKey: 'mob_key', testResult: { uploadReport: 'off' } });
  (driver as any).session = {
    deviceId: 'cloud-device',
    platform: 'android',
    rpc: {
      call: async () => ({ packageName: 'com.android.settings', appName: 'Settings', version: '15', activity: '.Settings' }),
      disconnect: async () => {},
    },
  };
  await expect(driver.getForegroundApp()).resolves.toEqual({
    bundleId: 'com.android.settings',
    name: 'Settings',
    version: '15',
    activity: '.Settings',
  });
});

// Cloud devices run the same mobilecli agent, whose tap/longpress params are
// Go ints — fractional coordinates are rejected. tap() rounds; the other
// pointer actions must too.
type RecordedCall = { method: string; params: Record<string, unknown> };

function driverWithRecordingSession(platform: 'ios' | 'android' = 'android'): { driver: MobileNextDriver; calls: RecordedCall[] } {
  const driver = new MobileNextDriver({ apiKey: 'mob_key', testResult: { uploadReport: 'off' } });
  const calls: RecordedCall[] = [];
  (driver as any).session = {
    deviceId: 'cloud-device',
    platform,
    rpc: {
      call: async (method: string, params: Record<string, unknown>) => { calls.push({ method, params }); return {}; },
      disconnect: async () => {},
    },
  };
  return { driver, calls };
}

test.describe('launchApp() args and env', () => {
  test('an iOS app gets args as launch arguments and env as its environment', async () => {
    const { driver, calls } = driverWithRecordingSession('ios');
    await driver.launchApp('com.example.app', { args: { featureX: 'on' }, env: { LOG_LEVEL: 'debug' } });
    expect(calls).toEqual([{
      method: 'device.apps.launch',
      params: { deviceId: 'cloud-device', bundleId: 'com.example.app', args: ['-featureX', 'on'], env: { LOG_LEVEL: 'debug' } },
    }]);
  });

  test('an Android app gets args as key=value and no env', async () => {
    const { driver, calls } = driverWithRecordingSession('android');
    await driver.launchApp('com.example.app', { args: { featureX: 'on' }, env: { LOG_LEVEL: 'debug' } });
    expect(calls).toEqual([{
      method: 'device.apps.launch',
      params: { deviceId: 'cloud-device', bundleId: 'com.example.app', args: ['featureX=on'] },
    }]);
  });
});

test.describe('pointer coordinates are sent as integers', () => {
  function sentCoordinates(calls: RecordedCall[]): Array<{ x: unknown; y: unknown }> {
    return calls.map(({ params }) => ({ x: params.x, y: params.y }));
  }

  test('doubleTap() rounds fractional coordinates for both taps', async () => {
    const { driver, calls } = driverWithRecordingSession();
    await driver.doubleTap(10.4, 20.6);
    expect(calls.map((c) => c.method)).toEqual(['device.io.tap', 'device.io.tap']);
    expect(sentCoordinates(calls)).toEqual([{ x: 10, y: 21 }, { x: 10, y: 21 }]);
  });

  test('longPress() rounds fractional coordinates', async () => {
    const { driver, calls } = driverWithRecordingSession();
    await driver.longPress(10.4, 20.6, 300);
    expect(calls[0].method).toBe('device.io.longpress');
    expect(sentCoordinates(calls)).toEqual([{ x: 10, y: 21 }]);
    expect(calls[0].params.duration).toBe(300);
  });
});

test.describe('installApps on allocation', () => {
  type AllocateCall = { fileIds: string[] };

  function driverWithFakeFleet(): { driver: MobileNextDriver; allocations: AllocateCall[]; uploads: string[] } {
    const driver = new MobileNextDriver({ apiKey: 'mob_key', testResult: { uploadReport: 'off' } });
    const allocations: AllocateCall[] = [];
    const uploads: string[] = [];
    (driver as any).getFleetSession = async () => 'session-1';
    (driver as any).fleetClient = {
      uploadFile: async (path: string) => { uploads.push(path); return 'uploaded-id'; },
      allocateDevice: async (_sessionId: string, _filters: unknown, fileIds: string[]) => {
        allocations.push({ fileIds });
        return { id: 'alloc-1', info: { serial: 'serial-1', platform: 'android', name: 'Pixel', osVersion: '15' } };
      },
    };
    return { driver, allocations, uploads };
  }

  test('an already stored file:<id> is installed by id without uploading', async () => {
    const { driver, allocations, uploads } = driverWithFakeFleet();
    await driver.allocate({ platform: 'android', installApps: ['file:file-1'] }, new Set());
    expect(uploads).toEqual([]);
    expect(allocations).toEqual([{ fileIds: ['file-1'] }]);
  });
});

test.describe('keyboard RPC calls', () => {
  type RecordedKeyboardCall = { method: string; params: unknown; timeoutMs?: number };

  function driverRecordingKeyboardCalls(): { driver: MobileNextDriver; calls: RecordedKeyboardCall[] } {
    const driver = new MobileNextDriver({ apiKey: 'test-key' } as any);
    const calls: RecordedKeyboardCall[] = [];
    (driver as any).session = {
      deviceId: 'device-1',
      rpc: {
        call: async (method: string, params: unknown, timeoutMs?: number) => {
          calls.push({ method, params, timeoutMs });
          return { visible: true };
        },
      },
    };
    return { driver, calls };
  }

  test('isKeyboardVisible asks device.io.keyboard.status and returns visible', async () => {
    const { driver, calls } = driverRecordingKeyboardCalls();

    const visible = await driver.isKeyboardVisible();

    expect(visible).toBe(true);
    expect(calls[0]?.method).toBe('device.io.keyboard.status');
  });

  test('hideKeyboard calls device.io.keyboard.hide with a longer timeout', async () => {
    const { driver, calls } = driverRecordingKeyboardCalls();

    await driver.hideKeyboard();

    expect(calls).toEqual([{ method: 'device.io.keyboard.hide', params: { deviceId: 'device-1' }, timeoutMs: 60_000 }]);
  });
});

test('getViewHierarchy returns an empty hierarchy when the UI dump has no elements', async () => {
  const driver = new MobileNextDriver({ apiKey: 'test-key' } as any);
  (driver as any).session = { deviceId: 'device-1', rpc: { call: async () => ({}) } };

  const nodes = await driver.getViewHierarchy();

  expect(nodes).toEqual([]);
});

test.describe('view hierarchy element state', () => {
  function driverReturningUIDump(elements: unknown[]): MobileNextDriver {
    const driver = new MobileNextDriver({ apiKey: 'test-key' } as any);
    (driver as any).session = {
      deviceId: 'device-1',
      rpc: { call: async () => ({ elements }) },
    };
    return driver;
  }

  function elementWithState(state: object): object {
    return { type: 'Switch', rect: { x: 0, y: 0, width: 50, height: 30 }, ...state };
  }

  test('checked, selected and focused in the UI dump are reported on the node', async () => {
    const driver = driverReturningUIDump([elementWithState({ checked: true, selected: true, focused: true })]);

    const [node] = await driver.getViewHierarchy();

    expect([node?.isChecked, node?.isSelected, node?.isFocused]).toEqual([true, true, true]);
  });

  test('a state that is false or missing in the UI dump is reported as false', async () => {
    const driver = driverReturningUIDump([
      elementWithState({ checked: false, selected: false, focused: false }),
      elementWithState({}),
    ]);

    const nodes = await driver.getViewHierarchy();

    expect(nodes.map((node) => [node.isChecked, node.isSelected, node.isFocused])).toEqual([
      [false, false, false],
      [false, false, false],
    ]);
  });
});

// a connected driver that answers each RPC method with a canned result and records the calls
function driverWithRpc(results: Record<string, unknown>): { driver: MobileNextDriver; calls: RecordedCall[] } {
  const driver = new MobileNextDriver({ apiKey: 'mob_key', testResult: { uploadReport: 'off' } });
  const calls: RecordedCall[] = [];
  (driver as any).session = {
    deviceId: 'cloud-device',
    platform: 'ios',
    rpc: {
      call: async (method: string, params: Record<string, unknown>) => { calls.push({ method, params }); return results[method]; },
      disconnect: async () => {},
    },
  };
  return { driver, calls };
}

// Cloud devices run the same mobilecli agent, and the cloud forwards every
// device.* call to it, so webviews are driven with mobilecli's device.webview.* RPCs.
test.describe('webViewBridge', () => {
  test('listWebViews maps device.webview.list entries to WebViewInfo', async () => {
    const { driver, calls } = driverWithRpc({
      'device.webview.list': [
        { id: 'wv-1', url: 'https://example.com/', title: 'Example', bundleId: 'com.example.app', bounds: { x: 0, y: 100, width: 390, height: 700 } },
        { id: 'wv-2', url: 'about:blank', title: '' },
      ],
    });

    expect(await driver.webViewBridge.listWebViews()).toEqual([
      { id: 'wv-1', url: 'https://example.com/', title: 'Example', nativeBounds: { x: 0, y: 100, width: 390, height: 700 } },
      { id: 'wv-2', url: 'about:blank', title: '' },
    ]);
    expect(calls).toEqual([{ method: 'device.webview.list', params: { deviceId: 'cloud-device' } }]);
  });

  test('an attached webview sends its calls with the device and webview ids', async () => {
    const { driver, calls } = driverWithRpc({ 'device.webview.evaluate': 42, 'device.webview.url': 'https://example.com/' });
    const session = await driver.webViewBridge.attachWebView('wv-1');

    expect(await session.evaluate<number>('6 * 7')).toBe(42);
    await session.goto('https://example.com/');
    expect(await session.url()).toBe('https://example.com/');
    await session.waitForLoadState('load');

    expect(calls).toEqual([
      { method: 'device.webview.evaluate', params: { deviceId: 'cloud-device', id: 'wv-1', expression: '6 * 7' } },
      { method: 'device.webview.goto', params: { deviceId: 'cloud-device', id: 'wv-1', url: 'https://example.com/' } },
      { method: 'device.webview.url', params: { deviceId: 'cloud-device', id: 'wv-1' } },
      { method: 'device.webview.waitForLoadState', params: { deviceId: 'cloud-device', id: 'wv-1', state: 'load' } },
    ]);
  });
});

test('networkBridge sends its calls with the device id', async () => {
  const { driver, calls } = driverWithRpc({ 'device.network.enable': { sessionId: 's1' }, 'device.network.poll': { events: [], cursor: 0 } });

  const session = await driver.networkBridge.attach('com.example.app', { onRequestPaused: () => {}, onSessionLost: () => {} });
  await session.close();

  expect(calls[0]).toEqual({ method: 'device.network.enable', params: { deviceId: 'cloud-device', bundleId: 'com.example.app' } });
  expect(calls.at(-1)).toEqual({ method: 'device.network.disable', params: { deviceId: 'cloud-device', sessionId: 's1' } });
});

test('applyDeviceSettings() sends device.settings.apply with the settings and device id', async () => {
  const { driver, calls } = driverWithRpc({});

  await driver.applyDeviceSettings({ animations: 'off' });

  expect(calls).toEqual([
    { method: 'device.settings.apply', params: { deviceId: 'cloud-device', animations: 'off' } },
  ]);
});

test.describe('uninstallApp()', () => {
  test('does nothing when the app is not installed', async () => {
    const { driver, calls } = driverWithRpc({ 'device.apps.list': { apps: [{ packageName: 'com.other.app' }] } });

    await driver.uninstallApp('com.example.app');

    expect(calls.map((call) => call.method)).toEqual(['device.apps.list']);
  });

  test('uninstalls an installed app', async () => {
    const { driver, calls } = driverWithRpc({ 'device.apps.list': { apps: [{ packageName: 'com.example.app' }] } });

    await driver.uninstallApp('com.example.app');

    expect(calls.map((call) => call.method)).toEqual(['device.apps.list', 'device.apps.uninstall']);
    expect(calls[1].params.bundleId).toBe('com.example.app');
  });
});
