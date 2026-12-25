import { once } from 'node:events';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { createServer, type AddressInfo } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test, expect } from '@playwright/test';
import createDebug from 'debug';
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

test.describe('mobilecli server log', () => {
  // The fake mobilecli is a script with a shebang, which Windows cannot execute.
  test.skip(process.platform === 'win32', 'fake mobilecli needs a POSIX shebang');

  const originalDebug = process.env['DEBUG'];
  let tmpDir: string;
  let fakeMobilecli: string;

  test.beforeAll(() => {
    tmpDir = mkdtempSync(join(tmpdir(), 'mw-server-test-'));
    fakeMobilecli = join(tmpDir, 'mobilecli');
    const wsPath = createRequire(import.meta.url).resolve('ws');
    writeFileSync(fakeMobilecli, `#!/usr/bin/env node
const { WebSocketServer } = require(${JSON.stringify(wsPath)});
const [host, port] = process.argv[process.argv.indexOf('--listen') + 1].split(':');
process.stderr.write('fake server log\\n');
new WebSocketServer({ host, port: Number(port) });
`, { mode: 0o755 });
  });

  test.afterEach(() => {
    createDebug.enable(originalDebug ?? '');
  });

  test.afterAll(() => {
    rmSync(tmpDir, { recursive: true });
  });

  async function freePort(): Promise<number> {
    const server = createServer().listen(0, 'localhost');
    await once(server, 'listening');
    const { port } = server.address() as AddressInfo;
    server.close();
    await once(server, 'close');
    return port;
  }

  /** Starts and stops the fake server with DEBUG set to `value`; returns its arguments and what we printed. */
  async function runServer(value: string, port: number): Promise<{ args: string[]; printed: string }> {
    createDebug.enable(value); // also sets process.env.DEBUG
    let printed = '';
    const originalWrite = process.stderr.write;
    process.stderr.write = ((chunk: Uint8Array | string) => {
      printed += chunk.toString();
      return true;
    }) as typeof process.stderr.write;
    try {
      const server = await startMobilecliServer({ binaryPath: fakeMobilecli, port });
      const outputEnded = once(server.process, 'close');
      await server.kill();
      await outputEnded;
      return { args: server.process.spawnargs.slice(1), printed };
    } finally {
      process.stderr.write = originalWrite;
    }
  }

  for (const value of ['', 'pw:api', 'mw:driver-mobilenext', '1']) {
    test(`stays off with DEBUG=${value}`, async () => {
      const port = await freePort();
      const { args, printed } = await runServer(value, port);

      expect(args).toEqual(['server', 'start', '--listen', `localhost:${port}`]);
      expect(printed).toBe('');
    });
  }

  for (const value of ['mw:*', 'mw:driver-mobilecli']) {
    test(`is verbose and printed with DEBUG=${value}`, async () => {
      const port = await freePort();
      const { args, printed } = await runServer(value, port);

      expect(args).toEqual(['server', 'start', '--listen', `localhost:${port}`, '--verbose']);
      expect(printed).toBe('fake server log\n');
    });
  }
});
