import { test, expect } from '@playwright/test';
import createDebug from 'debug';
import { format } from 'node:util';
import { WebSocketServer, type WebSocket as ServerSocket } from 'ws';
import { RpcClient } from './rpc-client.js';

// A server that completes the handshake and then stops reading, like a peer behind a dead network:
// the client's close frame is never answered, so no clean close handshake can ever finish.
async function startServerThatNeverAnswersClose(): Promise<{ url: string; stop: () => void }> {
  const server = new WebSocketServer({ port: 0, host: '127.0.0.1' });
  server.on('connection', (socket: ServerSocket) => {
    (socket as unknown as { _socket: { pause: () => void } })._socket.pause();
  });
  await new Promise<void>((resolve) => server.on('listening', resolve));
  const { port } = server.address() as { port: number };
  return { url: `ws://127.0.0.1:${port}`, stop: () => server.close() };
}

test('disconnect returns within the grace period even when the peer never answers the close frame', async () => {
  const server = await startServerThatNeverAnswersClose();
  const client = new RpcClient(server.url, 1_000, 200);
  try {
    await client.connect();
    const started = Date.now();
    await client.disconnect();
    expect(Date.now() - started).toBeLessThan(1_000);
    expect(client.isConnected).toBe(false);
  } finally {
    server.stop();
  }
});

test('the debug log leaves out the headers and bodies of intercepted requests, and nothing else', async () => {
  const server = new WebSocketServer({ port: 0, host: '127.0.0.1' });
  server.on('connection', (socket) => {
    // replies with the params of the call
    socket.on('message', (data) => {
      const { id, params } = JSON.parse(data.toString());
      socket.send(JSON.stringify({ jsonrpc: '2.0', id, result: params }));
    });
  });
  await new Promise<void>((resolve) => server.on('listening', resolve));
  const { port } = server.address() as { port: number };
  const client = new RpcClient(`ws://127.0.0.1:${port}`, 1_000, 200);
  const lines: string[] = [];
  const originalLog = createDebug.log;
  const enabled = createDebug.disable();
  createDebug.log = (...args: unknown[]) => { lines.push(format(...args)); };
  createDebug.enable('mw:driver-mobilenext');
  try {
    await client.call('device.network.poll', { events: [{ headers: { authorization: 'secret' } }] });
    await client.call('device.io.text', { text: 'visible' });
    await client.disconnect();
  } finally {
    createDebug.log = originalLog;
    createDebug.enable(enabled);
    server.close();
  }

  const log = lines.join('\n');
  expect(log).toContain('device.network.poll');
  expect(log).not.toContain('secret');
  expect(log.match(/visible/g)).toHaveLength(2);
});
