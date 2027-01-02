import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { createServer, type AddressInfo } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test, expect } from '@playwright/test';
import { startMobilecliServer, ensureMobilecliReachable } from './server.js';

const MISSING_BINARY = '/nonexistent/path/to/mobilecli';

// A free high port nobody listens on, so the readiness poll cannot succeed by accident.
const UNUSED_PORT = 45_321;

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

async function freePort(): Promise<number> {
  const server = createServer();
  await new Promise<void>((resolve) => server.listen(0, 'localhost', resolve));
  const { port } = server.address() as AddressInfo;
  await new Promise((resolve) => server.close(resolve));
  return port;
}

// Stands in for mobilecli: accepts connections `startupMs` after it runs, and
// writes down when that was.
function writeFakeMobilecli(dir: string, startupMs: number): { binaryPath: string; readyAt: () => number } {
  const binaryPath = join(dir, `mobilecli-${startupMs}`);
  const readyFile = join(dir, `ready-${startupMs}`);
  const ws = createRequire(import.meta.url).resolve('ws');
  writeFileSync(binaryPath, `#!${process.execPath}
const { WebSocketServer } = require(${JSON.stringify(ws)});
const [host, port] = process.argv[process.argv.indexOf('--listen') + 1].split(':');
setTimeout(() => {
  const server = new WebSocketServer({ host, port: Number(port) });
  server.on('listening', () => require('node:fs').writeFileSync(${JSON.stringify(readyFile)}, String(Date.now())));
}, ${startupMs});
`, { mode: 0o755 });
  return { binaryPath, readyAt: () => Number(readFileSync(readyFile, 'utf8')) };
}

async function msFromReadyToReturn(dir: string, startupMs: number): Promise<number> {
  const fake = writeFakeMobilecli(dir, startupMs);
  const handle = await startMobilecliServer({ binaryPath: fake.binaryPath, port: await freePort() });
  const returnedAt = Date.now();
  await handle.kill();
  return returnedAt - fake.readyAt();
}

// Servers that take different times to start, so that a slow poll can't pass by
// looking just after one of them is ready.
test('startMobilecliServer returns soon after the server is ready, however long it takes to start', async () => {
  test.skip(process.platform === 'win32', 'fake mobilecli needs a POSIX shebang');
  const dir = mkdtempSync(join(tmpdir(), 'mobilewright-server-'));
  try {
    const waits = await Promise.all([50, 175, 300, 425].map((ms) => msFromReadyToReturn(dir, ms)));

    expect(Math.max(...waits)).toBeLessThan(200);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});
