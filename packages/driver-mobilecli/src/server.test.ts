import { once } from 'node:events';
import { createServer } from 'node:http';
import type { AddressInfo } from 'node:net';
import { test, expect } from '@playwright/test';
import { startMobilecliServer, ensureMobilecliReachable } from './server.js';

const MISSING_BINARY = '/nonexistent/path/to/mobilecli';

// A free high port nobody listens on, so the readiness poll cannot succeed by accident.
const UNUSED_PORT = 45_321;

test('a local startup timeout identifies the port and suggests how to recover', async () => {
  const now = Date.now;
  let offset = 0;
  const server = createServer((_req, res) => {
    res.writeHead(503).end();
    // Let each real handshake fail, but skip the 10s wait for the startup deadline.
    offset += 10_000;
  });
  await once(server.listen(0, 'localhost'), 'listening');
  try {
    const { port } = server.address() as AddressInfo;
    Date.now = () => now() + offset;
    const startup = ensureMobilecliReachable(`ws://localhost:${port}/ws`, {
      autoStart: true,
      binaryPath: process.execPath, // A portable executable that won't start mobilecli.
    });
    await expect(startup).rejects.toThrow(`did not become ready within 10s at localhost:${port}`);
    await expect(startup).rejects.toThrow(`Check whether another process is using port ${port}`);
    await expect(startup).rejects.toThrow('If a previous mobilecli server is unresponsive, stop it and retry');
    await expect(startup).rejects.toThrow(`${process.execPath} server start --listen localhost:${port}`);
  } finally {
    Date.now = now;
    await server[Symbol.asyncDispose]();
  }
});

// `spawn()` of a missing binary emits an asynchronous 'error' event. Without a
// listener Node turns it into an uncaught exception that kills the Playwright
// worker (or the inspector) instead of surfacing "mobilecli not found".
test.describe('starting mobilecli with a binary that does not exist', () => {
  test('startMobilecliServer rejects with the binary path instead of crashing', async () => {
    await expect(startMobilecliServer({ binaryPath: MISSING_BINARY, port: UNUSED_PORT }))
      .rejects.toThrow(MISSING_BINARY);
  });

  test('ensureMobilecliReachable reports the configured path when it cannot be started', async () => {
    await expect(ensureMobilecliReachable(`ws://localhost:${UNUSED_PORT}/ws`, { autoStart: true, binaryPath: MISSING_BINARY }))
      .rejects.toThrow(MISSING_BINARY);
  });
});
