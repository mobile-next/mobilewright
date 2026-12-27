import { test, expect } from '@playwright/test';
import { InterceptionUnavailableError, type NetworkSession, type PausedRequest } from './driver.js';
import { mobilecliNetworkBridge } from './mobilecli-network.js';
import type { MobilecliRpcCall } from './mobilecli-webview.js';

interface RecordedCall {
  method: string;
  params: Record<string, unknown>;
  timeoutMs?: number;
}

function rpcError(data: string, code = -32000): Error {
  return Object.assign(new Error(data), { code });
}

function pausedEvent(requestId: string, extra: Record<string, unknown> = {}) {
  return { type: 'paused', requestId, method: 'GET', url: `https://example.com/${requestId}`, headers: { Accept: '*/*' }, body: null, stack: 'okhttp', ...extra };
}

/** mobilecli's side of a session: events stay until a poll acknowledges them, and at most 4 calls run at once. */
class FakeMobilecli {
  readonly calls: RecordedCall[] = [];
  readonly answers = new Map<string, { method: string; params: Record<string, unknown> }>();
  polls = 0;
  mostPolls = 0;
  mostAnswers = 0;
  /** What the next calls of a method do instead of succeeding. */
  readonly failures: Record<string, Array<'lose the call' | 'lose the reply' | Error>> = {};
  private answering = 0;
  private running = 0;
  private events: ReturnType<typeof pausedEvent>[] = [];
  private acknowledged = 0;
  private sessionError: Error | undefined;
  private wake: () => void = () => {};

  readonly call: MobilecliRpcCall = async <T>(method: string, params: Record<string, unknown> = {}, timeoutMs?: number): Promise<T> => {
    this.calls.push({ method, params, timeoutMs });
    if (this.running >= 4) {
      throw rpcError('too many concurrent requests');
    }
    this.running++;
    try {
      const failure = this.failures[method]?.shift();
      if (failure === 'lose the call') {
        throw new Error(`RPC call "${method}" timed out`);
      }
      if (failure instanceof Error) {
        throw failure;
      }
      const result = await this.handle(method, params);
      if (failure === 'lose the reply') {
        throw new Error(`RPC call "${method}" timed out`);
      }
      return result as T;
    } finally {
      this.running--;
    }
  };

  pause(...events: ReturnType<typeof pausedEvent>[]): void {
    this.events.push(...events);
    this.wake();
  }

  endSession(error: Error): void {
    this.sessionError = error;
    this.wake();
  }

  callsOf(method: string): RecordedCall[] {
    return this.calls.filter((call) => call.method === method);
  }

  private async handle(method: string, params: Record<string, unknown>): Promise<unknown> {
    switch (method) {
      case 'device.network.enable':
        return { sessionId: 's1' };
      case 'device.network.poll':
        return this.poll(params['cursor'] as number | undefined);
      case 'device.network.disable':
        this.endSession(rpcError('network session lost'));
        return { status: 'ok' };
      default:
        return this.answer(method, params);
    }
  }

  private async poll(cursor = 0): Promise<unknown> {
    this.polls++;
    this.mostPolls = Math.max(this.mostPolls, this.polls);
    try {
      this.acknowledged = cursor;
      while (!this.sessionError && this.events.length === this.acknowledged) {
        await new Promise<void>((resolve) => { this.wake = resolve; });
      }
      if (this.sessionError) {
        throw this.sessionError;
      }
      return { events: this.events.slice(this.acknowledged), cursor: this.events.length };
    } finally {
      this.polls--;
    }
  }

  private async answer(method: string, params: Record<string, unknown>): Promise<unknown> {
    this.answering++;
    this.mostAnswers = Math.max(this.mostAnswers, this.answering);
    await new Promise((resolve) => setTimeout(resolve, 1));
    this.answering--;
    const id = params['requestId'] as string;
    const previous = this.answers.get(id);
    if (previous && JSON.stringify(previous) !== JSON.stringify({ method, params })) {
      throw rpcError(`request already has a different answer: ${id}`);
    }
    this.answers.set(id, { method, params });
    return { status: 'ok' };
  }
}

async function attach(mobilecli: FakeMobilecli, onRequestPaused: (request: PausedRequest, session: NetworkSession) => void = () => {}) {
  const requests: PausedRequest[] = [];
  const lost: Error[] = [];
  const session = await mobilecliNetworkBridge(mobilecli.call).attach('com.example.app', {
    onRequestPaused: (request) => {
      requests.push(request);
      onRequestPaused(request, session);
    },
    onSessionLost: (error) => { lost.push(error); },
  });
  return { session, requests, lost };
}

test.describe('mobilecliNetworkBridge.attach()', () => {
  test('enables interception of the app and allows more than the 90 s mobilecli may take', async () => {
    const mobilecli = new FakeMobilecli();
    const { session } = await attach(mobilecli);

    const [enable] = mobilecli.calls;
    expect(enable.method).toBe('device.network.enable');
    expect(enable.params).toEqual({ bundleId: 'com.example.app' });
    expect(enable.timeoutMs).toBeGreaterThan(90_000);
    await session.close();
  });

  for (const error of [rpcError('device.network.enable not found', -32601), rpcError('method not found: device.network.enable')]) {
    test(`says that a newer mobilecli is needed: ${error.message}`, async () => {
      const mobilecli = new FakeMobilecli();
      mobilecli.failures['device.network.enable'] = [error];

      const attached = attach(mobilecli);
      await expect(attached).rejects.toThrow(/needs a newer mobilecli, and is not supported yet on Mobile Next cloud/);
      await expect(attached).rejects.toBeInstanceOf(InterceptionUnavailableError);
    });
  }

  test('says so when another session has the device', async () => {
    const mobilecli = new FakeMobilecli();
    mobilecli.failures['device.network.enable'] = [rpcError('a network listener is already running on device d1')];

    const attached = attach(mobilecli);
    await expect(attached).rejects.toThrow('a network listener is already running on device d1');
    await expect(attached).rejects.toBeInstanceOf(InterceptionUnavailableError);
  });

  for (const reason of ['app a is not in the foreground, b is', 'reset network interception: agent error -32601: method not found: network.disable']) {
    test(`passes on why the app cannot be intercepted: ${reason}`, async () => {
      const mobilecli = new FakeMobilecli();
      mobilecli.failures['device.network.enable'] = [rpcError(reason)];

      await expect(attach(mobilecli)).rejects.toThrow(reason);
    });
  }
});

test.describe('polling', () => {
  test('delivers each request once, with its body decoded, one poll at a time', async () => {
    const mobilecli = new FakeMobilecli();
    const { session, requests } = await attach(mobilecli);

    mobilecli.pause(pausedEvent('r1', { method: 'POST', body: Buffer.from('ünï').toString('base64') }), pausedEvent('r2', { body: '' }));
    await expect.poll(() => requests.length).toBe(2);
    mobilecli.pause(pausedEvent('r3', { bodyTruncated: true, body: 'YQ==' }));
    await expect.poll(() => requests.length).toBe(3);

    expect(requests).toEqual([
      { id: 'r1', method: 'POST', url: 'https://example.com/r1', headers: { Accept: '*/*' }, body: Buffer.from('ünï') },
      { id: 'r2', method: 'GET', url: 'https://example.com/r2', headers: { Accept: '*/*' }, body: Buffer.alloc(0) },
      { id: 'r3', method: 'GET', url: 'https://example.com/r3', headers: { Accept: '*/*' }, body: Buffer.from('a'), bodyTruncated: true },
    ]);
    expect(mobilecli.mostPolls).toBe(1);
    expect(mobilecli.callsOf('device.network.poll').map((call) => call.params['cursor'])).toEqual([undefined, 2, 3]);
    await session.close();
  });

  test('repeats a poll whose reply was lost, with the same cursor', async () => {
    const mobilecli = new FakeMobilecli();
    mobilecli.failures['device.network.poll'] = ['lose the reply', rpcError('too many concurrent requests')];
    const { session, requests, lost } = await attach(mobilecli);

    mobilecli.pause(pausedEvent('r1'));

    await expect.poll(() => requests.length).toBe(1);
    expect(mobilecli.callsOf('device.network.poll').slice(0, 3).map((call) => call.params['cursor'])).toEqual([undefined, undefined, undefined]);
    expect(lost).toEqual([]);
    await session.close();
  });

  test('forgets the oldest of 10,000 requests, and still skips the recent ones', async () => {
    const mobilecli = new FakeMobilecli();
    const { session, requests } = await attach(mobilecli);

    mobilecli.pause(...Array.from({ length: 10_001 }, (_, i) => pausedEvent(`r${i}`)));
    await expect.poll(() => requests.length).toBe(10_001);
    mobilecli.pause(pausedEvent('r10000'), pausedEvent('r1'), pausedEvent('r0'));

    await expect.poll(() => requests.slice(10_001).map((request) => request.id)).toEqual(['r0']);
    await session.close();
  });

  test('skips a request that was delivered before', async () => {
    const mobilecli = new FakeMobilecli();
    const { session, requests } = await attach(mobilecli);

    mobilecli.pause(pausedEvent('r1'));
    await expect.poll(() => requests.length).toBe(1);
    mobilecli.pause(pausedEvent('r1'), pausedEvent('r2'));

    await expect.poll(() => requests.map((request) => request.id)).toEqual(['r1', 'r2']);
    await session.close();
  });

  test('reports a session that ended once, and stops', async () => {
    const mobilecli = new FakeMobilecli();
    const { session, lost } = await attach(mobilecli);

    mobilecli.endSession(rpcError('network session failed: lost contact with the app'));

    await expect.poll(() => lost.map((error) => error.message)).toEqual(['network session failed: lost contact with the app']);
    await expect(session.fulfill('r1', { status: 200 })).rejects.toBe(lost[0]);
    await session.close();
    expect(lost).toHaveLength(1);
    expect(mobilecli.callsOf('device.network.poll')).toHaveLength(1);
    expect(mobilecli.callsOf('device.network.disable')).toHaveLength(0);
  });
});

test.describe('answers', () => {
  test('send the exact calls, telling an empty body from none', async () => {
    const mobilecli = new FakeMobilecli();
    const { session } = await attach(mobilecli);

    await session.fulfill('r1', { status: 201, headers: { a: 'b' }, body: Buffer.from('hi') });
    await session.fulfill('r2', { status: 204, body: Buffer.alloc(0) });
    await session.fulfill('r3', { status: 200 });
    await session.continue('r4');
    await session.continue('r5', { url: 'https://example.com/x', method: 'PUT', headers: { a: 'b' }, body: Buffer.alloc(0) });
    await session.abort('r6');
    await session.abort('r7', 'timedout');

    const answers = mobilecli.calls.filter((call) => /fulfill|continue|abort/.test(call.method));
    expect(answers.map(({ method, params }) => [method, params])).toEqual([
      ['device.network.fulfill', { sessionId: 's1', requestId: 'r1', status: 201, headers: { a: 'b' }, body: 'aGk=' }],
      ['device.network.fulfill', { sessionId: 's1', requestId: 'r2', status: 204, body: '' }],
      ['device.network.fulfill', { sessionId: 's1', requestId: 'r3', status: 200 }],
      ['device.network.continue', { sessionId: 's1', requestId: 'r4' }],
      ['device.network.continue', { sessionId: 's1', requestId: 'r5', url: 'https://example.com/x', method: 'PUT', headers: { a: 'b' }, body: '' }],
      ['device.network.abort', { sessionId: 's1', requestId: 'r6' }],
      ['device.network.abort', { sessionId: 's1', requestId: 'r7', errorCode: 'timedout' }],
    ]);
    await session.close();
  });

  test('are repeated unchanged when the call or its reply was lost', async () => {
    const mobilecli = new FakeMobilecli();
    mobilecli.failures['device.network.fulfill'] = ['lose the call', 'lose the reply'];
    const { session } = await attach(mobilecli);

    await session.fulfill('r1', { status: 200, body: Buffer.from('hi') });

    const sent = mobilecli.callsOf('device.network.fulfill').map((call) => call.params);
    expect(sent).toHaveLength(3);
    expect(sent[1]).toEqual(sent[0]);
    expect(sent[2]).toEqual(sent[0]);
    await session.close();
  });

  for (const reply of ['request is not paused: r1', 'agent error -32602: request is not paused: r1']) {
    test(`to a request the app cancelled do nothing: ${reply}`, async () => {
      const mobilecli = new FakeMobilecli();
      mobilecli.failures['device.network.fulfill'] = [rpcError(reply)];
      const { session, lost } = await attach(mobilecli);

      await session.fulfill('r1', { status: 200 });

      expect(lost).toEqual([]);
      await session.close();
    });
  }

  test('that find the session over report the loss at once, and reject', async () => {
    const mobilecli = new FakeMobilecli();
    const reply = rpcError('network session failed: lost contact with the app');
    mobilecli.failures['device.network.fulfill'] = [reply];
    const { session, lost } = await attach(mobilecli);

    await expect(session.fulfill('r1', { status: 200 })).rejects.toBe(reply);

    expect(lost).toEqual([reply]);
    // the poll that is still waiting does not report it again
    mobilecli.endSession(reply);
    await session.close();
    expect(lost).toHaveLength(1);
  });

  test('that mobilecli refuses are rejected', async () => {
    const mobilecli = new FakeMobilecli();
    mobilecli.failures['device.network.fulfill'] = [rpcError('status must be an HTTP status code')];
    const { session } = await attach(mobilecli);

    await expect(session.fulfill('r1', { status: 999 })).rejects.toThrow('status must be an HTTP status code');
    await session.close();
  });

  test('take a body of 512 KB and refuse one byte more, or a message over 1 MB', async () => {
    const mobilecli = new FakeMobilecli();
    const { session } = await attach(mobilecli);
    const limit = 512 * 1024;

    await session.fulfill('r1', { status: 200, body: Buffer.alloc(limit) });
    await expect(session.fulfill('r2', { status: 200, body: Buffer.alloc(limit + 1) })).rejects.toThrow('the body is 524289 bytes, the limit is 524288');
    await expect(session.continue('r3', { body: Buffer.alloc(limit), headers: { big: 'x'.repeat(limit) } })).rejects.toThrow(/bytes once encoded, the limit is 1048576/);

    expect([...mobilecli.answers.keys()]).toEqual(['r1']);
    await session.close();
  });
});

test.describe('close()', () => {
  test('sends the answers that are waiting, ends the poll, and does not count as a loss', async () => {
    const mobilecli = new FakeMobilecli();
    const { session, lost } = await attach(mobilecli);
    const answers = ['r1', 'r2', 'r3', 'r4', 'r5'].map((id) => session.fulfill(id, { status: 200 }));

    await session.close();
    await Promise.all(answers);

    expect(mobilecli.answers.size).toBe(5);
    expect(mobilecli.polls).toBe(0);
    expect(mobilecli.calls.at(-1)?.method).toBe('device.network.disable');
    expect(lost).toEqual([]);
  });

  test('tries again when the call or its reply is lost, or mobilecli is busy', async () => {
    const mobilecli = new FakeMobilecli();
    mobilecli.failures['device.network.disable'] = ['lose the call', rpcError('too many concurrent requests'), 'lose the reply'];
    const { session, lost } = await attach(mobilecli);

    await session.close();

    expect(mobilecli.callsOf('device.network.disable')).toHaveLength(4);
    expect(mobilecli.polls).toBe(0);
    expect(lost).toEqual([]);
  });

  test('rejects the answers it gives up on, and not a later one', async () => {
    const mobilecli = new FakeMobilecli();
    const hanging: Array<() => void> = [];
    const call: MobilecliRpcCall = async <T>(method: string, params?: Record<string, unknown>, timeoutMs?: number): Promise<T> => {
      if (method === 'device.network.fulfill') {
        await new Promise<void>((resolve) => hanging.push(resolve));
      }
      return mobilecli.call<T>(method, params, timeoutMs);
    };
    const session = await mobilecliNetworkBridge(call).attach('com.example.app', { onRequestPaused: () => {}, onSessionLost: () => {} });
    const outcomes: string[] = [];
    // the third one waits for the first two
    for (const id of ['r1', 'r2', 'r3']) {
      session.fulfill(id, { status: 200 }).catch((error: Error) => { outcomes.push(error.message); });
    }

    await session.close();

    expect(outcomes).toHaveLength(3);
    expect(outcomes[2]).toContain('was not delivered before network interception was turned off');
    await session.fulfill('r4', { status: 200 });
    hanging.forEach((resolve) => resolve());
  });

  test('rejects when interception may still be on', async () => {
    const mobilecli = new FakeMobilecli();
    mobilecli.failures['device.network.disable'] = [rpcError('panic: oops')];
    const { session, lost } = await attach(mobilecli);

    await expect(session.close()).rejects.toThrow('panic: oops');

    expect(lost).toEqual([]);
    mobilecli.endSession(rpcError('network session expired'));
  });
});

test('300 requests at once are all answered, leaving room for a tap at any time', async () => {
  const mobilecli = new FakeMobilecli();
  const answered: Promise<void>[] = [];
  const { session, requests, lost } = await attach(mobilecli, (request, current) => {
    answered.push(current.continue(request.id));
  });
  // yields once so that `session` is set before the first request
  await Promise.resolve();

  mobilecli.pause(...Array.from({ length: 300 }, (_, i) => pausedEvent(`r${i}`)));
  for (let i = 0; i < 50; i++) {
    await mobilecli.call('device.io.tap', { requestId: `tap${i}` });
  }

  await expect.poll(() => answered.length).toBe(300);
  await Promise.all(answered);
  expect(requests).toHaveLength(300);
  expect([...mobilecli.answers.values()].filter((answer) => answer.method === 'device.network.continue')).toHaveLength(300);
  // two answers and the tap
  expect(mobilecli.mostAnswers).toBe(3);
  expect(lost).toEqual([]);
  await session.close();
});
