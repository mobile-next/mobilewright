import { test, expect } from '@playwright/test';
import { setImmediate } from 'node:timers/promises';
import type { DeviceAllocator } from '@mobilewright/protocol';
import { DevicePool } from './device-pool.js';
import { NoDeviceAvailableError } from './ports.js';
import type { AllocatedDevice } from './ports.js';

type NamedDevice = AllocatedDevice & { name: string };

/** Fake driver exposing only allocate()/release() — all DevicePool needs, no cast required. */
function fakeDriver(impl: Pick<DeviceAllocator, 'allocate' | 'release'>): DeviceAllocator {
  return impl;
}

function makeDriver(devices: AllocatedDevice[]): DeviceAllocator {
  let i = 0;
  return fakeDriver({
    async allocate() {
      if (i >= devices.length) {
        throw new Error('no more fake devices');
      }
      return devices[i++];
    },
    async release() { /* no-op */ },
  });
}

test('first allocate spins up a slot and returns a handle', async () => {
  const driver = makeDriver([{ deviceId: 'd1', platform: 'ios' }]);
  const pool = new DevicePool({ driver, maxSlots: 2 });

  const handle = await pool.allocate({ platform: 'ios' });

  expect(handle.deviceId).toBe('d1');
  expect(handle.platform).toBe('ios');
  expect(handle.allocationId).toMatch(/^alloc-/);
});

test('a released slot is reused by a subsequent allocate', async () => {
  const driver = makeDriver([{ deviceId: 'd1', platform: 'ios' }]);
  const pool = new DevicePool({ driver, maxSlots: 2 });

  const first = await pool.allocate({ platform: 'ios' });
  await pool.release(first.allocationId);
  const second = await pool.allocate({ platform: 'ios' });

  expect(second.deviceId).toBe('d1');
  expect(second.allocationId).not.toBe(first.allocationId);
});

test('a second concurrent allocate when no free slot triggers parallel allocation', async () => {
  let calls = 0;
  const driver = fakeDriver({
    async allocate(): Promise<AllocatedDevice> {
      calls++;
      return { deviceId: `d${calls}`, platform: 'ios' };
    },
    async release() {},
  });
  const pool = new DevicePool({ driver, maxSlots: 2 });

  const [a, b] = await Promise.all([
    pool.allocate({ platform: 'ios' }),
    pool.allocate({ platform: 'ios' }),
  ]);

  const ids = [a.deviceId, b.deviceId].sort();
  expect(ids).toEqual(['d1', 'd2']);
  expect(calls).toBe(2);
});

test('one slot can switch from iOS to Android after the iOS device is released', async () => {
  const driver = makeDriver([
    { deviceId: 'iphone', platform: 'ios' },
    { deviceId: 'pixel', platform: 'android' },
  ]);
  const pool = new DevicePool({ driver, maxSlots: 1 });

  const iphone = await pool.allocate({ platform: 'ios' });
  await pool.release(iphone.allocationId);

  try {
    // The fake allocator resolves immediately. Bound the wait if the request never reaches it.
    const deviceId = await Promise.race([
      pool.allocate({ platform: 'android' }).then((handle) => handle.deviceId),
      setImmediate('Android allocation is still queued'),
    ]);
    expect(deviceId).toBe('pixel');
  } finally {
    await pool.shutdown();
  }
});

test('parallel requests receive different devices when two are available', async () => {
  const devices = ['pixel-1', 'pixel-2'];
  const driver = fakeDriver({
    async allocate(_criteria, takenDeviceIds) {
      const deviceId = devices.find((id) => !takenDeviceIds.has(id));
      if (!deviceId) {
        throw new NoDeviceAvailableError('all devices are in use');
      }
      return { deviceId, platform: 'android' };
    },
    async release() {},
  });
  const pool = new DevicePool({ driver, maxSlots: 2 });

  try {
    const [first, second] = await Promise.all([
      pool.allocate({ platform: 'android' }),
      pool.allocate({ platform: 'android' }),
    ]);
    expect([first.deviceId, second.deviceId].sort()).toEqual(['pixel-1', 'pixel-2']);
  } finally {
    await pool.shutdown();
  }
});

test('a released device is only reused when its name matches the request', async () => {
  const devices: NamedDevice[] = [
    { deviceId: 'pixel', name: 'Pixel 9a', platform: 'android' },
    { deviceId: 'galaxy', name: 'Galaxy S25', platform: 'android' },
  ];
  const pool = new DevicePool({ driver: makeDriver(devices), maxSlots: 2 });

  try {
    const pixel = await pool.allocate({ platform: 'android', deviceNamePattern: '^Pixel 9a$' });
    await pool.release(pixel.allocationId);

    const galaxy = await pool.allocate({ platform: 'android', deviceNamePattern: '^Galaxy S25$' });
    expect(galaxy.deviceId).toBe('galaxy');
  } finally {
    await pool.shutdown();
  }
});

test('waiter resolves when an existing allocated slot is released', async () => {
  const driver = makeDriver([{ deviceId: 'd1', platform: 'ios' }]);
  const pool = new DevicePool({ driver, maxSlots: 1 });

  const first = await pool.allocate({ platform: 'ios' });

  let secondHandle: { deviceId: string } | undefined;
  const secondPromise = pool.allocate({ platform: 'ios' }).then((h) => { secondHandle = h; });

  await Promise.resolve();
  expect(secondHandle).toBeUndefined();

  await pool.release(first.allocationId);
  await secondPromise;

  expect(secondHandle?.deviceId).toBe('d1');
});

test('NoDeviceAvailableError re-queues the waiter to be served on next release', async () => {
  // Simulates 3 workers competing for 2 devices.
  // Workers 0 and 1 allocate. Worker 2 gets NoDeviceAvailableError from the
  // driver. It should re-queue and be served when worker 0 releases.
  let counter = 0;
  const devices = ['sim-a', 'sim-b'];
  const driver = fakeDriver({
    async allocate(_c, takenDeviceIds): Promise<AllocatedDevice> {
      const available = devices.filter(id => !takenDeviceIds.has(id));
      if (available.length === 0) {
        throw new NoDeviceAvailableError('no device available');
      }
      const deviceId = available[counter++ % available.length];
      return { deviceId, platform: 'ios' };
    },
    async release() {},
  });
  const pool = new DevicePool({ driver, maxSlots: 3 });

  const w0 = await pool.allocate({ platform: 'ios' });
  await pool.allocate({ platform: 'ios' });

  // w2 should block because both devices are taken.
  let w2Handle: { deviceId: string } | undefined;
  const w2Promise = pool.allocate({ platform: 'ios' }).then(h => { w2Handle = h; });

  await Promise.resolve();
  expect(w2Handle).toBeUndefined();

  // Releasing w0 should unblock w2.
  await pool.release(w0.allocationId);
  await w2Promise;

  expect(w2Handle?.deviceId).toBe('sim-a');
});

test('allocation failure rejects the requesting waiter and drops the slot', async () => {
  let attempts = 0;
  const driver = fakeDriver({
    async allocate() {
      attempts++;
      if (attempts === 1) {
        throw new Error('boom');
      }
      return { deviceId: `d${attempts}`, platform: 'ios' };
    },
    async release() {},
  });
  const pool = new DevicePool({ driver, maxSlots: 2 });

  await expect(pool.allocate({ platform: 'ios' })).rejects.toThrow('boom');

  const handle = await pool.allocate({ platform: 'ios' });
  expect(handle.deviceId).toBe('d2');
});

test('FIFO order across multiple waiters', async () => {
  const driver = makeDriver([{ deviceId: 'd1', platform: 'ios' }]);
  const pool = new DevicePool({ driver, maxSlots: 1 });

  const first = await pool.allocate({ platform: 'ios' });

  const order: string[] = [];
  const w1 = pool.allocate({ platform: 'ios' }).then((h) => order.push(`w1:${h.allocationId}`));
  const w2 = pool.allocate({ platform: 'ios' }).then((h) => order.push(`w2:${h.allocationId}`));

  await pool.release(first.allocationId);
  await w1;
  const firstWaiterAllocId = order[0].split(':')[1];
  await pool.release(firstWaiterAllocId);
  await w2;

  expect(order.length).toBe(2);
  expect(order[0]).toMatch(/^w1:/);
  expect(order[1]).toMatch(/^w2:/);
});

test('isAppInstalled is false until recordAppInstalled is called', async () => {
  const driver = makeDriver([{ deviceId: 'd1', platform: 'ios' }]);
  const pool = new DevicePool({ driver, maxSlots: 1 });
  const handle = await pool.allocate({ platform: 'ios' });

  expect(pool.isAppInstalled(handle.allocationId, 'app.ipa')).toBe(false);
  pool.recordAppInstalled(handle.allocationId, 'app.ipa');
  expect(pool.isAppInstalled(handle.allocationId, 'app.ipa')).toBe(true);
});

test('install tracking persists across releases of the same slot', async () => {
  const driver = makeDriver([{ deviceId: 'd1', platform: 'ios' }]);
  const pool = new DevicePool({ driver, maxSlots: 1 });
  const first = await pool.allocate({ platform: 'ios' });
  pool.recordAppInstalled(first.allocationId, 'app.ipa');

  await pool.release(first.allocationId);
  const second = await pool.allocate({ platform: 'ios' });

  expect(pool.isAppInstalled(second.allocationId, 'app.ipa')).toBe(true);
});

test('switching app builds from A to B and back to A reinstalls A', async () => {
  const buildA = 'build-a/Playground.apk';
  const buildB = 'build-b/Playground.apk';
  const driver = makeDriver([{ deviceId: 'pixel', platform: 'android' }]);
  const pool = new DevicePool({ driver, maxSlots: 1 });
  let runningBuild: string | undefined;

  async function runProjectUsingBuild(appPath: string): Promise<string | undefined> {
    const handle = await pool.allocate({ platform: 'android', installApps: [appPath] });
    try {
      if (!pool.isAppInstalled(handle.allocationId, appPath)) {
        // Both archives replace the same app on this device.
        runningBuild = appPath;
        pool.recordAppInstalled(handle.allocationId, appPath);
      }
      return runningBuild;
    } finally {
      await pool.release(handle.allocationId);
    }
  }

  try {
    expect(await runProjectUsingBuild(buildA)).toBe(buildA);
    expect(await runProjectUsingBuild(buildB)).toBe(buildB);
    expect(await runProjectUsingBuild(buildA)).toBe(buildA);
  } finally {
    await pool.shutdown();
  }
});

test('shutdown calls driver.release for every available slot', async () => {
  const released: string[] = [];
  let counter = 0;
  const driver = fakeDriver({
    async allocate(): Promise<AllocatedDevice> {
      counter++;
      return { deviceId: `d${counter}`, platform: 'ios' };
    },
    async release(deviceId: string) { released.push(deviceId); },
  });
  const pool = new DevicePool({ driver, maxSlots: 2 });

  const a = await pool.allocate({ platform: 'ios' });
  const b = await pool.allocate({ platform: 'ios' });
  await pool.release(a.allocationId);

  await pool.shutdown();

  expect(released.sort()).toEqual([a.deviceId, b.deviceId].sort());
});

test('shutdown rejects in-flight waiters', async () => {
  const driver = fakeDriver({
    async allocate() {
      return new Promise<AllocatedDevice>(() => {});
    },
    async release() {},
  });
  const pool = new DevicePool({ driver, maxSlots: 1 });

  const promise = pool.allocate({ platform: 'ios' });
  await Promise.resolve();
  await pool.shutdown();

  await expect(promise).rejects.toThrow(/shutdown/i);
});

test('allocation that exceeds allocationTimeoutMs rejects with timeout error', async () => {
  const driver = fakeDriver({
    async allocate(_c, _t, signal) {
      return new Promise<AllocatedDevice>((_, reject) => {
        signal?.addEventListener('abort', () => reject(new Error('aborted')));
      });
    },
    async release() {},
  });
  const pool = new DevicePool({ driver, maxSlots: 1, allocationTimeoutMs: 50 });

  await expect(pool.allocate({ platform: 'ios' })).rejects.toThrow(/timed out/i);
});

test('a released simulator slot is not reused for a waiter demanding a real device', async () => {
  const driver = makeDriver([
    { deviceId: 'sim-1', platform: 'ios', type: 'simulator' },
    { deviceId: 'real-1', platform: 'ios', type: 'real' },
  ]);
  const pool = new DevicePool({ driver, maxSlots: 2 });

  const first = await pool.allocate({ platform: 'ios', deviceType: 'simulator' });
  await pool.release(first.allocationId);
  const second = await pool.allocate({ platform: 'ios', deviceType: 'real' });

  expect(second.deviceId).toBe('real-1');
});

test('a released slot is not reused for a waiter whose osVersion the device does not satisfy', async () => {
  const driver = makeDriver([
    { deviceId: 'ios16', platform: 'ios', osVersion: '16.4' },
    { deviceId: 'ios17', platform: 'ios', osVersion: '17.5' },
  ]);
  const pool = new DevicePool({ driver, maxSlots: 2 });

  const first = await pool.allocate({ platform: 'ios' });
  await pool.release(first.allocationId);
  const second = await pool.allocate({ platform: 'ios', osVersion: '17' });

  expect(second.deviceId).toBe('ios17');
});

test('a released slot is reused when it satisfies the deviceType and osVersion criteria', async () => {
  const driver = makeDriver([
    { deviceId: 'sim-17', platform: 'ios', type: 'simulator', osVersion: '17.5' },
  ]);
  const pool = new DevicePool({ driver, maxSlots: 2 });

  const first = await pool.allocate({ platform: 'ios' });
  await pool.release(first.allocationId);
  const second = await pool.allocate({ platform: 'ios', deviceType: 'simulator', osVersion: '>=17' });

  expect(second.deviceId).toBe('sim-17');
});

test('apps the driver installed while allocating are recorded as installed on the device', async () => {
  const driver = makeDriver([{ deviceId: 'd1', platform: 'ios', installedApps: ['app.ipa'] }]);
  const pool = new DevicePool({ driver, maxSlots: 1 });

  const handle = await pool.allocate({ platform: 'ios', installApps: ['app.ipa'] });

  expect(pool.isAppInstalled(handle.allocationId, 'app.ipa')).toBe(true);
  expect(pool.isAppInstalled(handle.allocationId, 'other.ipa')).toBe(false);
});
