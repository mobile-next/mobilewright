import { spawn, type ChildProcess } from 'node:child_process';
import { existsSync } from 'node:fs';
import WebSocket from 'ws';
import { resolveMobilecliBinary } from './resolve-binary.js';

const HEALTH_CHECK_TIMEOUT = 5_000;
const SERVER_START_TIMEOUT = 10_000;
const SERVER_POLL_INTERVAL = 500;

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

// ─── URL helpers ───────────────────────────────────────────────

export function isLocalUrl(url: string): boolean {
  try {
    const host = new URL(url).hostname;
    return host === 'localhost' || host === '127.0.0.1' || host === '::1';
  } catch {
    return true;
  }
}

// ─── Server auto-start ────────────────────────────────────────

export interface ServerHandle {
  process: ChildProcess;
  kill: () => Promise<void>;
}

// The Inspector can exit before startup returns a handle or before the
// SIGTERM grace period elapses. Only synchronous cleanup can run at exit.
const ownedServers = new Set<ChildProcess>();
const terminationSignals: NodeJS.Signals[] = process.platform === 'win32' ? [] : ['SIGINT', 'SIGTERM'];

function killServersOnExit(): void {
  for (const proc of ownedServers) {
    proc.kill('SIGKILL');
  }
}

function onTerminationSignal(signal: NodeJS.Signals): void {
  // Let the Inspector, Playwright or the caller handle graceful shutdown.
  if (process.listenerCount(signal) !== 1) {
    return;
  }
  // Default signal termination skips 'exit'. Clean up and restore that signal's exit status.
  process.off(signal, onTerminationSignal);
  killServersOnExit();
  process.kill(process.pid, signal);
}

export async function startMobilecliServer(opts?: {
  binaryPath?: string;
  port?: number;
}): Promise<ServerHandle> {
  const binary = opts?.binaryPath ?? 'mobilecli';
  const port = opts?.port ?? 12000;
  if (opts?.binaryPath && !existsSync(opts.binaryPath)) {
    throw new Error(`mobilecli binary not found at ${opts.binaryPath}`);
  }

  const verbose = !!process.env['DEBUG'];
  const address = `localhost:${port}`;
  const serverArgs = ['server', 'start', '--listen', address];
  if (verbose) {
    serverArgs.push('--verbose');
  }

  const proc = spawn(binary, serverArgs, {
    stdio: 'pipe',
    detached: false,
  });
  if (proc.pid !== undefined) {
    if (ownedServers.size === 0) {
      process.once('exit', killServersOnExit);
      for (const signal of terminationSignals) {
        // Check for other listeners before a once-only handler removes itself.
        process.prependListener(signal, onTerminationSignal);
      }
    }
    ownedServers.add(proc);
    proc.once('exit', () => {
      ownedServers.delete(proc);
      if (ownedServers.size === 0) {
        process.off('exit', killServersOnExit);
        for (const signal of terminationSignals) {
          process.off(signal, onTerminationSignal);
        }
      }
    });
  }

  // Always drain mobilecli's stdio: an unconsumed pipe buffer fills and then
  // blocks the server's next log write (a single large log line would hang it).
  // Forward to our stderr only when debugging (DEBUG set).
  const drain = (chunk: Buffer): void => {
    if (verbose) {
      process.stderr.write(chunk);
    }
  };
  proc.stdout?.on('data', drain);
  proc.stderr?.on('data', drain);
  // spawn() reports a missing or non-executable binary as an asynchronous
  // 'error' event; without a listener Node raises it as an uncaught exception.
  let spawnFailure: Error | null = null;
  proc.on('error', (err) => {
    spawnFailure = new Error(`Failed to start mobilecli (${binary}): ${err.message}`);
  });

  const wsUrl = `ws://${address}/ws`;
  const deadline = Date.now() + SERVER_START_TIMEOUT;
  let portInUse = false;

  while (Date.now() < deadline) {
    if (spawnFailure) {
      throw spawnFailure;
    }
    // Check before probing so a slow child can't be mistaken for another listener.
    const childExited = proc.exitCode !== null || proc.signalCode !== null;
    const status = await checkWebSocket(wsUrl, 1_000);
    if (status === 'ready') {
      return {
        process: proc,
        kill: async () => {
          proc.kill('SIGTERM');
          await new Promise<void>((resolve) => {
            const timer = setTimeout(() => { proc.kill('SIGKILL'); resolve(); }, 3_000);
            proc.on('exit', () => { clearTimeout(timer); resolve(); });
          });
        },
      };
    }
    // A concurrent server can still become ready or stop. Only the last poll counts.
    portInUse = childExited && status === 'listening';
    await sleep(SERVER_POLL_INTERVAL);
  }

  if (spawnFailure) {
    throw spawnFailure;
  }
  if (portInUse) {
    const command = process.platform === 'win32'
      ? `Get-NetTCPConnection -LocalPort ${port} -State Listen`
      : `lsof -nP -iTCP:${port} -sTCP:LISTEN`;
    throw new Error(
      `Cannot start mobilecli at ${address}. Port ${port} is already in use.\n` +
        'The listener did not complete the WebSocket handshake.\n\n' +
        `Identify the process with:\n  ${command}\n` +
        'If a previous mobilecli server is unresponsive, stop it and retry.\n' +
        'If another application needs this port, choose a different port in the driver URL.',
    );
  }
  proc.kill('SIGTERM');
  throw new Error(
    `mobilecli server did not become ready within ${SERVER_START_TIMEOUT / 1000}s at ${address}.\n\n` +
      `Try starting it manually with:\n  ${binary} ${serverArgs.join(' ')}`,
  );
}

// ─── Health check ──────────────────────────────────────────────

export async function ensureMobilecliReachable(
  url: string,
  opts?: { autoStart?: boolean; binaryPath?: string },
): Promise<{ serverProcess?: ServerHandle }> {
  const status = await checkWebSocket(url, HEALTH_CHECK_TIMEOUT);
  if (status === 'ready') {
    return {};
  }

  if (!isLocalUrl(url)) {
    throw new Error(
      `Cannot reach mobilecli server at ${url}.\n\n` +
        'Ensure the remote server is running and accessible.',
    );
  }

  // An explicitly configured path that does not exist is a configuration
  // error worth reporting as such; only the "no bundled binary" case falls
  // through to the install hint below.
  let binaryPath: string | null;
  if (opts?.binaryPath) {
    binaryPath = resolveMobilecliBinary(opts.binaryPath);
  } else {
    try { binaryPath = resolveMobilecliBinary(); } catch { binaryPath = null; }
  }

  if (opts?.autoStart && binaryPath) {
    let port = 12000;
    try { port = Number(new URL(url).port) || 12000; } catch { /* default */ }
    const handle = await startMobilecliServer({ binaryPath, port });
    return { serverProcess: handle };
  }

  const hint = binaryPath
    ? 'Start it with:\n  mobilecli server start'
    : 'Install mobilecli from:\n  https://github.com/mobile-next/mobilecli\n\n' +
      'Then start the server with:\n  mobilecli server start';

  throw new Error(
    `mobilecli server is not running at ${url}.\n\n${hint}`,
  );
}

// ─── Helpers ───────────────────────────────────────────────────

type WebSocketStatus = 'ready' | 'listening' | 'unreachable';

function checkWebSocket(url: string, timeout: number): Promise<WebSocketStatus> {
  return new Promise((resolve) => {
    let status: WebSocketStatus = 'unreachable';
    const ws = new WebSocket(url, {
      // Observe the existing connection even if the peer never sends a response.
      finishRequest(request) {
        request.once('socket', socket => {
          socket.once('connect', () => { status = 'listening'; });
        });
        request.end();
      },
    });
    const timer = setTimeout(() => { ws.terminate(); resolve(status); }, timeout);
    ws.on('open', () => { clearTimeout(timer); ws.close(); resolve('ready'); });
    ws.on('error', () => { clearTimeout(timer); resolve(status); });
  });
}
