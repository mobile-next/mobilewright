import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { createServer } from 'node:http';
import { createRequire } from 'node:module';
import { createServer as createTcpServer, type AddressInfo, type Socket } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test, expect } from '@playwright/test';
import { WebSocketServer } from 'ws';
import { startMobilecliServer, ensureMobilecliReachable } from './server.js';

const MISSING_BINARY = '/nonexistent/path/to/mobilecli';

// A free high port nobody listens on, so the readiness poll cannot succeed by accident.
const UNUSED_PORT = 45_321;

async function unusedPort(): Promise<number> {
  const server = createServer();
  await once(server.listen(0, 'localhost'), 'listening');
  const { port } = server.address() as AddressInfo;
  await server[Symbol.asyncDispose]();
  return port;
}

for (const phase of ['startup', 'shutdown', 'SIGINT', 'SIGTERM']) {
  const signal = phase === 'SIGINT' || phase === 'SIGTERM' ? phase : null;
  const action = signal ? `sending ${signal} only to the parent` : `exiting during server ${phase}`;
  test(`${action} does not leave a mobilecli child running`, async () => {
    test.skip(process.platform === 'win32' && !!signal, 'Requires POSIX signal delivery');
    const port = await unusedPort();
    // A connection to the test tracks the child even after its parent exits.
    const monitor = createTcpServer();
    await once(monitor.listen(0, '127.0.0.1'), 'listening');
    const monitorPort = (monitor.address() as AddressInfo).port;
    const dir = mkdtempSync(join(tmpdir(), 'mw-server-'));
    const wsPath = createRequire(import.meta.url).resolve('ws');
    writeFileSync(join(dir, 'server'), `
      const monitor = require('node:net').connect(${monitorPort}, '127.0.0.1');
      monitor.on('close', () => process.exit(0));
      process.on('SIGTERM', () => {});
      if (${phase === 'shutdown'}) {
        const { WebSocketServer } = require(${JSON.stringify(wsPath)});
        new WebSocketServer({ host: 'localhost', port: ${port} });
      }
    `);

    // Exercise the Inspector's own shutdown handler where signals are supported.
    const shutdownEvent = phase === 'shutdown' && process.platform !== 'win32' ? 'SIGTERM' : 'message';
    const owner = spawn(process.execPath, ['--input-type=module', '-e', `
      import { startMobilecliServer } from '@mobilewright/driver-mobilecli';
      process.chdir(${JSON.stringify(dir)});
      process.once('${shutdownEvent}', async () => {
        if (${phase === 'shutdown'}) {
          const handle = await startup;
          void handle.kill();
        }
        process.exit(0);
      });
      const startup = startMobilecliServer({ binaryPath: process.execPath, port: ${port} });
    `], { stdio: ['ignore', 'ignore', 'inherit', 'ipc'] });
    let connection: Socket | undefined;
    try {
      const [socket] = await once(monitor, 'connection', { signal: AbortSignal.timeout(5_000) });
      connection = socket;
      const exited = once(owner, 'exit', { signal: AbortSignal.timeout(5_000) });
      if (signal || shutdownEvent === 'SIGTERM') {
        owner.kill(signal ?? 'SIGTERM');
      } else {
        owner.send('shutdown');
      }
      const [code, exitSignal] = await exited;
      expect(exitSignal).toBe(signal);
      expect(code).toBe(signal ? null : 0);
      await expect.poll(() => socket.destroyed, { timeout: 2_000 }).toBe(true);
    } finally {
      connection?.destroy();
      owner.kill('SIGKILL');
      await monitor[Symbol.asyncDispose]();
      rmSync(dir, { recursive: true, force: true });
    }
  });
}

test('a concurrent server can become ready after the launched process exits', async () => {
  let requests = 0;
  let wsServer: WebSocketServer | undefined;
  const server = createServer((_req, res) => {
    res.writeHead(503).end();
    // Reject the initial health check and two startup polls, then accept upgrades.
    if (++requests === 3) {
      wsServer = new WebSocketServer({ server });
    }
  });
  await once(server.listen(0, 'localhost'), 'listening');
  try {
    const { port } = server.address() as AddressInfo;
    const result = await ensureMobilecliReachable(`ws://localhost:${port}/ws`, {
      autoStart: true,
      binaryPath: process.execPath, // A portable executable that exits without starting mobilecli.
    });
    expect(result.serverProcess).toBeDefined();
  } finally {
    wsServer?.close();
    await server[Symbol.asyncDispose]();
  }
});

for (const response of ['HTTP 503', 'no response']) {
  test(`an occupied port reports the listener and recovery steps (${response})`, async () => {
    const now = Date.now;
    let offset = 0;
    const server = createServer((_req, res) => {
      // Allow multiple real connection attempts without waiting the full 10s.
      offset += 4_000;
      if (response === 'HTTP 503') {
        res.writeHead(503).end();
      }
    });
    await once(server.listen(0, 'localhost'), 'listening');
    try {
      const { port } = server.address() as AddressInfo;
      Date.now = () => now() + offset;
      const startup = startMobilecliServer({ binaryPath: process.execPath, port });
      await expect(startup).rejects.toThrow(`Cannot start mobilecli at localhost:${port}. Port ${port} is already in use.`);
      const command = process.platform === 'win32'
        ? `Get-NetTCPConnection -LocalPort ${port} -State Listen`
        : `lsof -nP -iTCP:${port} -sTCP:LISTEN`;
      await expect(startup).rejects.toThrow(command);
      await expect(startup).rejects.toThrow('If a previous mobilecli server is unresponsive, stop it and retry');
    } finally {
      Date.now = now;
      server.closeAllConnections();
      await server[Symbol.asyncDispose]();
    }
  });
}

test('a startup timeout without a listener does not claim a port conflict', async () => {
  const port = await unusedPort();
  const now = Date.now;
  try {
    const startup = startMobilecliServer({ binaryPath: process.execPath, port });
    // Leave time for a poll after the child exits without waiting the full 10s.
    Date.now = () => now() + 9_000;
    await expect(startup).rejects.toThrow(`did not become ready within 10s at localhost:${port}`);
    await expect(startup).rejects.not.toThrow('already in use');
    await expect(startup).rejects.toThrow(`${process.execPath} server start --listen localhost:${port}`);
  } finally {
    Date.now = now;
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
