import { test, expect } from '@playwright/test';
import { WebSocketServer } from 'ws';
import type { AddressInfo } from 'node:net';
import { MobileNextDriver } from '@mobilewright/driver-mobilenext';
import type { ConnectionConfig, MobilewrightDriver } from '@mobilewright/protocol';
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

/** A device server that takes `delayMs` to answer each request. */
async function startSlowServer(delayMs: number) {
  const server = new WebSocketServer({ port: 0, host: '127.0.0.1' });
  await new Promise((resolve) => server.once('listening', resolve));
  server.on('connection', (socket) => {
    socket.on('message', (data) => {
      const { id } = JSON.parse(data.toString());
      setTimeout(() => socket.send(JSON.stringify({ jsonrpc: '2.0', id, result: {} })), delayMs);
    });
  });
  const { port } = server.address() as AddressInfo;
  return { url: `ws://127.0.0.1:${port}`, close: () => server.close() };
}

/** Connects with a driver that only records the connection timeout it was given. */
async function connectionTimeoutFor(params: { timeout?: number; installTimeout?: number }) {
  let config: ConnectionConfig | undefined;
  const driver = {
    connect: async (received: ConnectionConfig) => {
      config = received;
      return { deviceId: 'device-1', platform: received.platform };
    },
  } as unknown as MobilewrightDriver;
  await connectDevice({ platform: 'android', deviceId: 'device-1', driver, ...params });
  return config?.timeout;
}

test.describe('connectDevice connection timeout', () => {
  test('a short test timeout does not cut off an app launch', async () => {
    const server = await startSlowServer(500);
    class LocalDriver extends MobileNextDriver {
      override connect(config: ConnectionConfig) {
        return super.connect({ ...config, url: server.url });
      }
    }
    const device = await connectDevice({
      platform: 'android',
      deviceId: 'device-1',
      driver: new LocalDriver({ apiKey: '', testResult: { uploadReport: 'off' } }),
      timeout: 100,
      appLaunchTimeout: 5_000,
    });
    try {
      await expect(device.launchApp('com.example', { noWaitAfter: true })).resolves.toBeUndefined();
    } finally {
      await device.disconnect();
      server.close();
    }
  });

  test('a short test timeout does not cut off an app install', async () => {
    const timeout = await connectionTimeoutFor({ timeout: 1_000, installTimeout: 120_000 });
    expect(timeout).toBe(120_000);
  });

  test('keeps a test timeout longer than the launch and install timeouts', async () => {
    const timeout = await connectionTimeoutFor({ timeout: 300_000, installTimeout: 60_000 });
    expect(timeout).toBe(300_000);
  });
});
