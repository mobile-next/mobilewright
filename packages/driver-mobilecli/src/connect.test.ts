import { test, expect } from '@playwright/test';
import { chmodSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import type { AddressInfo } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { WebSocketServer } from 'ws';
import type { DeviceInfo } from '@mobilewright/protocol';
import { MobilecliDriver } from './driver.js';

// The fake mobilecli is a script with a shebang, which Windows cannot execute.
test.skip(process.platform === 'win32', 'fake mobilecli needs a POSIX shebang');

const SIMULATOR: DeviceInfo = { id: 'sim-1', name: 'iPhone 15', platform: 'ios', type: 'simulator', state: 'online' };

let tmpDir: string;
let mobilecliPath: string;
let server: WebSocketServer;
let url: string;

test.beforeAll(async () => {
  tmpDir = mkdtempSync(join(tmpdir(), 'mw-connect-test-'));
  mobilecliPath = join(tmpDir, 'mobilecli');
  // Answers `agent status`, the only command connect() runs when the agent is on the device.
  writeFileSync(mobilecliPath, `#!/usr/bin/env node
process.stdout.write(JSON.stringify({ status: 'ok' }));
`);
  chmodSync(mobilecliPath, 0o755);

  server = new WebSocketServer({ host: '127.0.0.1', port: 0 });
  await new Promise<void>((resolve) => server.once('listening', resolve));
  url = `ws://127.0.0.1:${(server.address() as AddressInfo).port}/ws`;
});

test.afterAll(async () => {
  await new Promise<void>((resolve) => server.close(() => resolve()));
  rmSync(tmpDir, { recursive: true });
});

test('connect() with a known device does not list devices, and messages still name the device', async () => {
  const driver = new MobilecliDriver({ url, mobilecliPath, autoStart: false });
  let listings = 0;
  driver.listDevices = async () => {
    listings++;
    return [SIMULATOR];
  };

  await driver.connect({
    platform: 'ios',
    deviceId: SIMULATOR.id,
    deviceType: SIMULATOR.type,
    deviceName: SIMULATOR.name,
  });
  try {
    expect(listings).toBe(0);
    await expect(driver.installApp('/path/to/MyApp.ipa')).rejects.toThrow('iOS simulator "iPhone 15" requires a .zip');
  } finally {
    await driver.disconnect();
  }
});
