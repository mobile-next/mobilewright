import { test, expect } from '@playwright/test';
import { writeFile } from 'node:fs/promises';
import { brotliCompressSync, deflateRawSync, deflateSync, gzipSync } from 'node:zlib';
import { InterceptionUnavailableError, RequestCanceledError, mobilecliNetworkBridge, type MobilecliRpcCall, type MobilewrightDriver, type NetworkBridge, type NetworkSession, type PausedRequest } from '@mobilewright/protocol';
import { Device } from './device.js';
import { setSoftFailureHandler } from './expect.js';
import type { Route } from './network.js';
import type { APIResponse } from './api-response.js';

const APP = 'com.example.app';
const OTHER_APP = 'com.example.other';

type Fetched = Awaited<ReturnType<NetworkSession['fetch']>>;
type Answer = [action: 'fulfill' | 'continue' | 'abort', details?: unknown];

/** A device whose driver records what it is asked to do. */
class FakeDevice {
  /** Every driver call, in order. */
  readonly log: string[] = [];
  readonly answers: Record<string, Answer> = {};
  /** The overrides of every fetch(). */
  readonly fetches: unknown[] = [];
  readonly signals: Array<AbortSignal | undefined> = [];
  /** How the server responds to the next fetches. */
  server: () => Promise<Partial<Fetched>> = async () => ({});
  foreground = 'home';
  attachError: Error | undefined;
  /** The session is gone before attach() returns. */
  attachLoses: Error | undefined;
  closeError: Error | undefined;
  /** An answer finds the session gone. */
  answerLoses: Error | undefined;
  launchedAppReachesForeground = true;
  readonly driver: MobilewrightDriver;
  readonly device: Device;
  private callbacks: Parameters<NetworkBridge['attach']>[1] | undefined;
  private nextId = 1;

  constructor({ canIntercept = true } = {}) {
    const record = (name: string) => async (arg?: unknown): Promise<void> => {
      this.log.push(typeof arg === 'string' ? `${name} ${arg}` : name);
    };
    this.driver = {
      connect: async () => ({ deviceId: 'device1', platform: 'ios' as const }),
      disconnect: record('disconnect'),
      launchApp: async (bundleId: string) => {
        this.log.push(`launchApp ${bundleId}`);
        this.foreground = bundleId;
      },
      terminateApp: record('terminateApp'),
      clearAppData: record('clearAppData'),
      uninstallApp: record('uninstallApp'),
      installApp: record('installApp'),
      openUrl: record('openUrl'),
      getForegroundApp: async () => ({ bundleId: this.foreground }),
      ...(canIntercept && { networkBridge: this.bridge() }),
    } as unknown as MobilewrightDriver;
    this.device = new Device(this.driver, { appLaunchTimeout: 200 });
  }

  private bridge(): NetworkBridge {
    return {
      attach: async (bundleId, callbacks) => {
        this.log.push(`attach ${bundleId}`);
        if (bundleId !== this.foreground || bundleId === 'home') {
          throw new Error(`cannot attach to ${bundleId}, ${this.foreground} is in front`);
        }
        if (this.attachError) {
          throw this.attachError;
        }
        this.callbacks = callbacks;
        if (this.attachLoses) {
          callbacks.onSessionLost(this.attachLoses);
        }
        const answer = (action: Answer[0]) => async (id: string, details?: unknown): Promise<void> => {
          await Promise.resolve();
          if (this.answerLoses) {
            this.callbacks?.onSessionLost(this.answerLoses);
            this.callbacks = undefined;
            throw this.answerLoses;
          }
          this.answers[id] = details === undefined ? [action] : [action, details];
        };
        return {
          fulfill: answer('fulfill'),
          continue: answer('continue'),
          abort: answer('abort'),
          fetch: async (_id, overrides, options) => {
            this.fetches.push(overrides);
            this.signals.push(options?.signal);
            const response = await this.server();
            return { url: 'https://example.com/final', status: 200, statusText: 'OK', headers: {}, body: Buffer.alloc(0), ...response };
          },
          close: async () => {
            this.log.push(`detach ${bundleId}`);
            this.callbacks = undefined;
            if (this.closeError) {
              throw this.closeError;
            }
          },
        };
      },
    };
  }

  get isIntercepting(): boolean {
    return this.callbacks !== undefined;
  }

  /** The app makes a request. Returns its id. */
  request(url: string, details: Partial<PausedRequest> = {}): string {
    if (!this.callbacks) {
      throw new Error('the app is not intercepted');
    }
    const id = `r${this.nextId++}`;
    this.callbacks.onRequestPaused({ id, url, method: 'GET', headers: {}, body: null, ...details });
    return id;
  }

  /** The app makes a request and gets its answer. */
  async fetch(url: string, details?: Partial<PausedRequest>): Promise<Answer> {
    const id = this.request(url, details);
    await expect.poll(() => this.answers[id], { intervals: [1, 5, 20] }).toBeDefined();
    // let the core finish with the request
    await new Promise((resolve) => setTimeout(resolve, 1));
    return this.answers[id];
  }

  loseInterception(cause: string | Error): void {
    this.callbacks!.onSessionLost(typeof cause === 'string' ? new Error(cause) : cause);
    this.callbacks = undefined;
  }
}

async function launched(): Promise<FakeDevice> {
  const fake = new FakeDevice();
  await fake.device.launchApp(APP);
  return fake;
}

const URL_A = 'https://example.com/api/a.json';
const URL_B = 'https://example.com/api/b.json';

function answerWith(body: string): (route: Route) => Promise<void> {
  return (route) => route.fulfill({ body });
}

function bodyOf(answer: Answer): string {
  expect(answer[0]).toBe('fulfill');
  return (answer[1] as { body: Buffer }).body.toString();
}

/** Stands in for a test runner, and collects the errors it is given. */
function recordFailures(): Error[] {
  const failures: Error[] = [];
  setSoftFailureHandler((error) => { failures.push(error); });
  return failures;
}

test.afterEach(() => {
  setSoftFailureHandler((error) => { throw error; });
});

test.describe('which route handles a request', () => {
  test('a glob, a RegExp or a function that matches; other requests go to the server', async () => {
    const fake = await launched();
    await fake.device.route('**/a.json', answerWith('glob'));
    await fake.device.route(/b\.json$/g, answerWith('regexp'));
    await fake.device.route((url) => url.pathname === '/c', answerWith('function'));

    expect(bodyOf(await fake.fetch(URL_A))).toBe('glob');
    expect(bodyOf(await fake.fetch(URL_B))).toBe('regexp');
    expect(bodyOf(await fake.fetch(URL_B))).toBe('regexp');
    expect(bodyOf(await fake.fetch('https://example.com/c'))).toBe('function');
    expect(await fake.fetch('https://example.com/d')).toEqual(['continue', {}]);
  });

  test('the newest one goes first', async () => {
    const fake = await launched();
    await fake.device.route('**', answerWith('old'));
    await fake.device.route('**', answerWith('new'));

    expect(bodyOf(await fake.fetch(URL_A))).toBe('new');
  });

  test('a route with `times` stops after that many requests, and interception with the last one', async () => {
    const fake = await launched();
    await fake.device.route('**/a.json', answerWith('mock'), { times: 2 });

    expect(bodyOf(await fake.fetch(URL_A))).toBe('mock');
    expect(await fake.fetch(URL_B)).toEqual(['continue', {}]);
    expect(fake.isIntercepting).toBe(true);
    expect(bodyOf(await fake.fetch(URL_A))).toBe('mock');
    await expect.poll(() => fake.isIntercepting).toBe(false);
  });

  /** Matches the pathname, like `new URLPattern({ pathname })`. Not an instance of a global class. */
  function polyfilledPattern(pathname: string) {
    const exec = (url: string) => (new URL(url).pathname === pathname ? {} : null);
    return { protocol: '*', hostname: '*', pathname, exec, test: (url: string) => exec(url) !== null };
  }

  for (const hasGlobal of [true, false]) {
    test(`a URLPattern of a polyfill matches, and unroute() takes it, ${hasGlobal ? 'with' : 'without'} the global class`, async () => {
      const original = Object.getOwnPropertyDescriptor(globalThis, 'URLPattern');
      if (hasGlobal) {
        Object.defineProperty(globalThis, 'URLPattern', { value: class {}, configurable: true });
      } else {
        delete (globalThis as { URLPattern?: unknown }).URLPattern;
      }
      try {
        const fake = await launched();
        const pattern = polyfilledPattern('/api/a.json');
        await fake.device.route('**', answerWith('other'));
        await fake.device.route(pattern, answerWith('pattern'));

        expect(bodyOf(await fake.fetch(URL_A))).toBe('pattern');
        expect(bodyOf(await fake.fetch(URL_B))).toBe('other');
        expect(bodyOf(await fake.fetch('not a url'))).toBe('other');
        await fake.device.unroute(polyfilledPattern('/api/a.json'));
        expect(bodyOf(await fake.fetch(URL_A))).toBe('pattern');
        await fake.device.unroute(pattern);
        expect(bodyOf(await fake.fetch(URL_A))).toBe('other');
      } finally {
        delete (globalThis as { URLPattern?: unknown }).URLPattern;
        if (original) {
          Object.defineProperty(globalThis, 'URLPattern', original);
        }
      }
    });
  }

  test('the URLPattern of Node.js matches', async () => {
    const { URLPattern } = globalThis as { URLPattern?: new (init: { pathname: string }) => ReturnType<typeof polyfilledPattern> };
    test.skip(!URLPattern, 'this Node.js has no URLPattern');
    const fake = await launched();
    await fake.device.route('**', answerWith('other'));
    await fake.device.route(new URLPattern!({ pathname: '/api/:name.json' }), answerWith('pattern'));

    expect(bodyOf(await fake.fetch(URL_A))).toBe('pattern');
    expect(bodyOf(await fake.fetch('https://example.com/a.json'))).toBe('other');
  });

  test('anything else is refused', async () => {
    const fake = await launched();
    for (const url of [new URL(URL_A), null, 5]) {
      await expect(fake.device.route(url as never, answerWith(''))).rejects.toThrow('url parameter should be string, RegExp, URLPattern or function');
    }
  });

  test('a malformed glob is refused', async () => {
    const fake = await launched();
    await expect(fake.device.route('**/{a', answerWith(''))).rejects.toThrow('unmatched \'{\'');
  });

  test('hundreds of requests at once are handled in parallel', async () => {
    const fake = await launched();
    let running = 0;
    let most = 0;
    await fake.device.route('**', async (route) => {
      most = Math.max(most, ++running);
      await new Promise((resolve) => setTimeout(resolve, 20));
      running--;
      await route.fulfill({ body: route.request().url() });
    });

    const urls = Array.from({ length: 300 }, (_, i) => `https://example.com/${i}`);
    const answers = await Promise.all(urls.map((url) => fake.fetch(url)));

    expect(answers.map(bodyOf)).toEqual(urls);
    expect(most).toBe(300);
  });
});

test.describe('fallback()', () => {
  test('passes the request on with its overrides added up, matching the original URL', async () => {
    const fake = await launched();
    const seen: string[] = [];
    await fake.device.route('**/b.json', () => { seen.push('b'); });
    await fake.device.route('**/a.json', async (route) => {
      seen.push(`${route.request().method()} ${route.request().url()} ${route.request().postData()}`);
      await route.fallback({ headers: { ...route.request().headers(), 'X-Two': '2' } });
    });
    await fake.device.route('**/a.json', (route) => route.fallback({ url: URL_B, method: 'POST', postData: { n: 1 } }));

    const answer = await fake.fetch(URL_A, { headers: { Accept: 'json' } });

    expect(seen).toEqual([`POST ${URL_B} {"n":1}`]);
    expect(answer).toEqual(['continue', { url: URL_B, method: 'POST', headers: { 'x-two': '2' }, body: Buffer.from('{"n":1}') }]);
  });
});

test.describe('fulfill()', () => {
  async function responseTo(options: Parameters<Route['fulfill']>[0]): Promise<unknown> {
    const fake = await launched();
    await fake.device.route('**', (route) => route.fulfill(options));
    const [, response] = await fake.fetch(URL_A);
    return response;
  }

  test('defaults to an empty 200', async () => {
    expect(await responseTo({})).toEqual({ status: 200, headers: {} });
  });

  test('without a body has no length of one', async () => {
    const fake = await launched();
    await fake.device.route('**', (route) => route.fulfill({ status: 201, headers: { 'Content-Length': '100', location: '/a' } }));

    expect(await fake.fetch(URL_A)).toEqual(['fulfill', { status: 201, headers: { location: '/a' } }]);
  });

  test('sends json with its content type and length', async () => {
    expect(await responseTo({ status: 201, json: { a: 'é' }, headers: { 'X-One': '1' } })).toEqual({
      status: 201,
      headers: { 'x-one': '1', 'content-type': 'application/json', 'content-length': '10' },
      body: Buffer.from('{"a":"é"}'),
    });
  });

  test('sends a file with the content type of its extension, unless one is given', async ({}, testInfo) => {
    const path = testInfo.outputPath('menu.JSON');
    await writeFile(path, '[]');
    expect(await responseTo({ path })).toEqual({
      status: 200, headers: { 'content-type': 'application/json; charset=utf-8', 'content-length': '2' }, body: Buffer.from('[]'),
    });
    expect(await responseTo({ path, contentType: 'text/x-menu' })).toMatchObject({ headers: { 'content-type': 'text/x-menu' } });
  });

  test('refuses both body and json, and leaves the route open for another answer', async () => {
    const fake = await launched();
    let message = '';
    await fake.device.route('**', async (route) => {
      await route.fulfill({ body: 'a', json: 'b' }).catch((error: Error) => { message = error.message; });
      await route.fulfill({ body: 'c' });
    });

    expect(bodyOf(await fake.fetch(URL_A))).toBe('c');
    expect(message).toBe('Can specify either body or json parameters');
  });
});

test.describe('fetch()', () => {
  const COUPON = { name: 'MARVIN', centsOff: 2000 };

  /** What the app gets from a handler, when the server responds with `server` to its fetches. */
  async function answerOf(server: Partial<Fetched>, handler: (route: Route) => unknown, request?: Partial<PausedRequest>) {
    const fake = await launched();
    fake.server = async () => server;
    await fake.device.route('**', handler);
    const answer = await fake.fetch(URL_A, request);
    return { fake, answer };
  }

  /** The response of the server, as the handler sees it. */
  async function responseFor(server: Partial<Fetched>): Promise<APIResponse> {
    let response!: APIResponse;
    await answerOf(server, async (route) => {
      response = await route.fetch();
      await route.fulfill();
    });
    return response;
  }

  test('returns the real response, which fulfill() can change', async () => {
    const { answer, fake } = await answerOf({
      status: 203, headers: { 'Content-Type': 'application/json; charset=utf-8', 'Content-Length': '35', ETag: '"1"' }, body: Buffer.from(JSON.stringify(COUPON)),
    }, async (route) => {
      const response = await route.fetch();
      const coupon = await response.json();
      await route.fulfill({ response, json: { ...coupon, centsOff: 0 } });
    });

    expect(fake.fetches).toEqual([{}]);
    const body = Buffer.from('{"name":"MARVIN","centsOff":0}');
    expect(answer).toEqual(['fulfill', {
      status: 203, headers: { 'content-type': 'application/json', 'content-length': String(body.length), etag: '"1"' }, body,
    }]);
  });

  test('has overrides like continue(), on top of those of fallback(), which stay out of request()', async () => {
    const fake = await launched();
    let request: unknown;
    await fake.device.route('**', async (route) => {
      await route.fetch({ url: URL_B, headers: { ...route.request().headers(), 'X-Two': '2' }, postData: { n: 1 } });
      request = [route.request().url(), route.request().method(), route.request().headers(), route.request().postData()];
      await route.fetch();
      await route.continue();
    });
    await fake.device.route('**', (route) => route.fallback({ method: 'POST', headers: { ...route.request().headers(), 'X-One': '1' } }));

    const answer = await fake.fetch(URL_A, { headers: { Accept: '*/*' } });

    const ofFallback = { method: 'POST', headers: { 'x-one': '1' } };
    expect(fake.fetches).toEqual([
      { url: URL_B, method: 'POST', headers: { 'content-type': 'application/json', 'x-one': '1', 'x-two': '2' }, body: Buffer.from('{"n":1}') },
      ofFallback,
    ]);
    expect(request).toEqual([URL_A, 'POST', { accept: '*/*', 'x-one': '1' }, null]);
    expect(answer).toEqual(['continue', ofFallback]);
  });

  test('sends every postData but undefined, with a content type', async () => {
    const json = { 'content-type': 'application/json' };
    const binary = { 'content-type': 'application/octet-stream' };
    const cases: Array<[postData: unknown, headers: Record<string, string>, sent: object]> = [
      [undefined, {}, {}],
      [false, {}, { headers: json, body: Buffer.from('false') }],
      [0, {}, { headers: json, body: Buffer.from('0') }],
      [null, {}, { headers: json, body: Buffer.from('null') }],
      [{ a: 1 }, {}, { headers: json, body: Buffer.from('{"a":1}') }],
      [{ a: 1 }, { 'Content-Type': 'application/x-other' }, { body: Buffer.from('{"a":1}') }],
      ['', {}, { headers: binary, body: Buffer.alloc(0) }],
      [Buffer.from('b'), {}, { headers: binary, body: Buffer.from('b') }],
      ['text', { 'Content-Type': 'application/json; charset=utf-8' }, { body: Buffer.from('"text"') }],
      ['[1]', { 'Content-Type': 'application/json' }, { body: Buffer.from('[1]') }],
    ];
    for (const [postData, headers, sent] of cases) {
      const { fake } = await answerOf({}, async (route) => {
        await route.fetch({ postData });
        await route.fulfill();
      }, { method: 'POST', headers });
      expect(fake.fetches, `postData ${JSON.stringify(postData)}`).toEqual([sent]);
    }
  });

  test('refuses a postData that has no JSON form, before it sends anything', async () => {
    for (const postData of [() => 1, Symbol('s'), { toJSON: () => undefined }]) {
      let message = '';
      const { fake } = await answerOf({}, async (route) => {
        await route.fetch({ postData }).catch((error: Error) => { message = error.message; });
        await route.fulfill();
      }, { method: 'POST', body: Buffer.from('original') });
      expect(message).toBe('route.fetch(): postData can be a string, a Buffer or a value with a JSON form');
      expect(fake.fetches).toEqual([]);
    }
  });

  test('without a header the request had is refused', async () => {
    let message = '';
    const { fake } = await answerOf({}, async (route) => {
      await route.fetch({ headers: {} }).catch((error: Error) => { message = error.message; });
      await route.fulfill();
    }, { headers: { Accept: '*/*' } });

    expect(message).toContain('Removing request headers is not supported: accept');
    expect(fake.fetches).toEqual([]);
  });

  test('rejects after its timeout, and the handler can still answer', async () => {
    const fake = await launched();
    let respond!: (response: Partial<Fetched>) => void;
    fake.server = () => new Promise((resolve) => { respond = resolve; });
    let message = '';
    await fake.device.route('**', async (route) => {
      await route.fetch({ timeout: 20 }).catch((error: Error) => { message = error.message; });
      respond({ body: Buffer.from('late') });
      await route.fulfill({ body: 'instead' });
    });

    expect(bodyOf(await fake.fetch(URL_A))).toBe('instead');
    expect(message).toBe(`route.fetch(): Timeout 20ms exceeded while waiting for the response to GET ${URL_A}`);
    // so that the driver does not send it anymore
    expect(fake.signals[0]?.aborted).toBe(true);
  });

  for (const timeout of [0, Infinity]) {
    test(`waits without a limit with timeout ${timeout}`, async () => {
      const fake = await launched();
      fake.server = async () => {
        await new Promise((resolve) => setTimeout(resolve, 30));
        return { body: Buffer.from('slow') };
      };
      await fake.device.route('**', async (route) => {
        const response = await route.fetch({ timeout });
        await route.fulfill({ response });
      });

      expect(bodyOf(await fake.fetch(URL_A))).toBe('slow');
    });
  }

  test('an error the handler does not catch fails the test and the request', async () => {
    const failures = recordFailures();
    const fake = await launched();
    fake.server = async () => { throw new Error('connection refused'); };
    await fake.device.route('**', async (route) => { await route.fetch(); });

    expect(await fake.fetch(URL_A)).toEqual(['abort', 'failed']);
    expect(failures.map((error) => error.message)).toEqual(['connection refused']);
  });

  test('a lost session is reported once', async () => {
    const failures = recordFailures();
    const fake = await launched();
    const loss = new Error('network session failed');
    let lose!: (error: Error) => void;
    fake.server = () => new Promise((_, reject) => { lose = reject; });
    await fake.device.route('**', async (route) => { await route.fetch(); });
    fake.request(URL_A);
    await expect.poll(() => fake.fetches.length).toBe(1);

    fake.loseInterception(loss);
    lose(loss);
    await fake.device.disconnect();

    expect(failures.map((error) => error.message)).toEqual([expect.stringMatching(/was lost.*network session failed/)]);
  });

  test.describe('of a request the app cancels', () => {
    async function failuresOf(handler: (route: Route) => unknown): Promise<string[]> {
      const failures = recordFailures();
      const fake = await launched();
      fake.server = async () => { throw new RequestCanceledError('cancelled'); };
      await fake.device.route('**', handler);
      await fake.fetch(URL_A);
      await fake.device.disconnect();
      return failures.map((error) => error.message);
    }

    test('does not fail the test', async () => {
      expect(await failuresOf(async (route) => { await route.fetch(); })).toEqual([]);
      expect(await failuresOf(async (route) => {
        await route.fetch().catch(() => {});
        await route.fetch();
      })).toEqual([]);
      expect(await failuresOf(async (route) => { await Promise.all([route.fetch(), route.fetch()]); })).toEqual([]);
    });

    test('rejects in the handler, whose other errors still fail the test', async () => {
      expect(await failuresOf(async (route) => {
        await route.fetch().catch((error: Error) => { throw new Error(`boom: ${error.message}`, { cause: error }); });
      })).toEqual(['boom: cancelled']);
      expect(await failuresOf(async (route) => {
        await route.fetch().catch(() => {});
        throw new Error('later');
      })).toEqual(['later']);
      expect(await failuresOf(() => { throw new RequestCanceledError('not from fetch()'); })).toEqual(['not from fetch()']);
    });

    const stops: Record<string, (device: Device) => Promise<void>> = {
      'launchApp()': (device) => device.launchApp(APP),
      'terminateApp()': (device) => device.terminateApp(APP),
      'clearAppData()': (device) => device.clearAppData(APP),
      'uninstallApp()': (device) => device.uninstallApp(APP),
    };
    for (const [name, stop] of Object.entries(stops)) {
      test(`by ${name} does not fail the test, also when it is fetched after that`, async () => {
        const failures = recordFailures();
        const fake = await launched();
        fake.server = () => new Promise(() => {});
        const errors: unknown[] = [];
        let goOn!: () => void;
        await fake.device.route('**/a.json', async (route) => {
          await route.fetch({ timeout: 0 }).catch((error) => { errors.push(error); throw error; });
        });
        await fake.device.route('**/b.json', async (route) => {
          await new Promise<void>((resolve) => { goOn = resolve; });
          await route.fetch().catch((error) => { errors.push(error); throw error; });
        });
        fake.request(URL_A);
        fake.request(URL_B);
        await expect.poll(() => fake.fetches.length).toBe(1);

        await stop(fake.device);
        goOn();
        await expect.poll(() => errors.length).toBe(2);
        await fake.device.disconnect();

        expect(errors).toEqual([expect.any(RequestCanceledError), expect.any(RequestCanceledError)]);
        expect(fake.fetches).toHaveLength(1);
        expect(failures).toEqual([]);
      });
    }
  });

  test('that the handler does not wait for causes no unhandled rejection', async () => {
    const unhandled: unknown[] = [];
    const record = (error: unknown): void => { unhandled.push(error); };
    process.on('unhandledRejection', record);
    try {
      const fake = await launched();
      fake.server = async () => { throw new Error('connection refused'); };
      await fake.device.route('**', async (route) => {
        void route.fetch();
        await route.fulfill({ body: 'mock' });
      });
      expect(bodyOf(await fake.fetch(URL_A))).toBe('mock');
      await new Promise((resolve) => setTimeout(resolve, 5));
      expect(unhandled).toEqual([]);
    } finally {
      process.off('unhandledRejection', record);
    }
  });

  for (const behavior of ['default', 'ignoreErrors'] as const) {
    test(`that is still running when the test ends aborts the request, and ${behavior === 'default' ? 'fails the test' : 'can be ignored'}`, async () => {
      const failures = recordFailures();
      const calls: string[] = [];
      let endPoll!: (error: Error) => void;
      const events = [{ type: 'paused', requestId: 'r1', url: URL_A, method: 'POST' }];
      const call: MobilecliRpcCall = async <T>(method: string): Promise<T> => {
        calls.push(method);
        if (method === 'device.network.enable') {
          return { sessionId: 's1' } as T;
        }
        if (method === 'device.network.disable') {
          endPoll(new Error('ended'));
        }
        if (method !== 'device.network.poll') {
          return { status: 'ok' } as T;
        }
        if (events.length === 0) {
          await new Promise((_, reject) => { endPoll = reject; });
        }
        return { events: events.splice(0), cursor: 1 } as T;
      };
      const fake = new FakeDevice();
      fake.driver.networkBridge = mobilecliNetworkBridge(call);
      await fake.device.launchApp(APP);
      await fake.device.route('**', async (route) => { await route.fetch({ timeout: 0 }); });
      await expect.poll(() => calls).toContain('device.network.fetch');

      await fake.device.unrouteAll({ behavior });
      await fake.device.disconnect();

      expect(calls.slice(-2)).toEqual(['device.network.abort', 'device.network.disable']);
      const messages = failures.map((error) => error.message);
      expect(messages).toEqual(behavior === 'default' ? [expect.stringMatching(/test ended.*unrouteAll\({ behavior: 'ignoreErrors' }\)/)] : []);
    });
  }

  test('after the answer throws', async () => {
    let message = '';
    const { fake } = await answerOf({}, async (route) => {
      await route.fulfill();
      await route.fetch().catch((error: Error) => { message = error.message; });
    });

    await expect.poll(() => message).toContain('Route is already handled!');
    expect(fake.fetches).toEqual([]);
  });

  test('a request that was fetched is not sent again when errors are ignored', async () => {
    const failures = recordFailures();
    const fake = await launched();
    await fake.device.route('**', async (route) => {
      await route.fetch();
      await new Promise((resolve) => setTimeout(resolve, 20));
      throw new Error('boom');
    });
    const id = fake.request(URL_A);
    await expect.poll(() => fake.fetches.length).toBe(1);

    await fake.device.unrouteAll({ behavior: 'ignoreErrors' });

    await expect.poll(() => fake.answers[id]).toEqual(['abort', 'failed']);
    expect(failures).toEqual([]);
  });

  test.describe('APIResponse', () => {
    test('has the url, status, headers and body', async () => {
      const response = await responseFor({ status: 404, statusText: 'Not Found', headers: { 'X-One': '1', 'Set-Cookie': 'a=1; Expires=Wed, 01 Jan\nb=2' }, body: Buffer.from('nö') });

      expect([response.url(), response.status(), response.statusText(), response.ok()]).toEqual(['https://example.com/final', 404, 'Not Found', false]);
      expect(response.headers()).toEqual({ 'x-one': '1', 'set-cookie': 'a=1; Expires=Wed, 01 Jan\nb=2' });
      expect(await response.text()).toBe('nö');
      const body = await response.body();
      body.fill(0);
      expect(await response.text()).toBe('nö');
    });

    test('ok() is true for 200 to 299', async () => {
      const oks: boolean[] = [];
      for (const status of [199, 200, 299, 300]) {
        const response = await responseFor({ status });
        oks.push(response.ok());
      }
      expect(oks).toEqual([false, true, true, false]);
    });

    const compressions: Record<string, (body: Buffer) => Buffer> = {
      gzip: gzipSync,
      'X-GZIP': gzipSync,
      br: brotliCompressSync,
      deflate: deflateSync,
      'deflate, gzip': (body) => gzipSync(deflateRawSync(body)),
    };
    for (const [encoding, compress] of Object.entries(compressions)) {
      test(`decompresses ${encoding}, and passes it on without its encoding`, async () => {
        const body = compress(Buffer.from(JSON.stringify(COUPON)));
        let seen: unknown;
        const { answer } = await answerOf({ headers: { 'Content-Encoding': encoding, 'Content-Length': String(body.length), a: 'b' }, body }, async (route) => {
          const response = await route.fetch();
          seen = [await response.json(), response.headers()];
          await route.fulfill({ response, headers: { ...response.headers(), 'content-encoding': encoding } });
        });

        expect(seen).toEqual([COUPON, { a: 'b' }]);
        const text = JSON.stringify(COUPON);
        expect(answer).toEqual(['fulfill', { status: 200, headers: { a: 'b', 'content-length': String(text.length) }, body: Buffer.from(text) }]);
      });
    }

    // valid raw deflate: a stored block and an empty last one. The first passes for a zlib header
    for (const [start, length] of [['081d00e2ff', 29], ['881c00e3ff', 28]] as const) {
      test(`decompresses deflate without a zlib header that starts with ${start}`, async () => {
        const text = 'x'.repeat(length);
        const body = Buffer.concat([Buffer.from(start, 'hex'), Buffer.from(text), Buffer.from('010000ffff', 'hex')]);
        const response = await responseFor({ headers: { 'content-encoding': 'deflate' }, body });

        expect(await response.text()).toBe(text);
      });
    }

    test('decompresses deflate without a zlib header that starts like one, up to the same limit', async () => {
      // a stored block with a padding bit set, and an empty last one
      const block = (text: string) => Buffer.concat([Buffer.from([0x08, text.length, 0, ~text.length & 0xff, 0xff]), Buffer.from(text)]);
      const lastBlock = Buffer.from([1, 0, 0, 0xff, 0xff]);
      const fits = await responseFor({ headers: { 'content-encoding': 'deflate' }, body: Buffer.concat([block('hello'), lastBlock]) });
      const tooLarge = await responseFor({
        headers: { 'content-encoding': 'deflate' }, body: Buffer.concat([block('hello'), deflateRawSync(Buffer.alloc(4 * 1024 * 1024))]),
      });

      expect(await fits.text()).toBe('hello');
      await expect(tooLarge.body()).rejects.toThrow('it is larger than 4194304 bytes');
    });

    test('refuses a body over 4 MB once decompressed, only when it is read', async () => {
      const limit = 4 * 1024 * 1024;
      const fits = await responseFor({ headers: { 'content-encoding': 'gzip' }, body: gzipSync(Buffer.alloc(limit)) });
      const tooLarge = await responseFor({ headers: { 'content-encoding': 'gzip' }, body: gzipSync(Buffer.alloc(limit + 1)) });

      expect((await fits.body()).length).toBe(limit);
      expect(tooLarge.status()).toBe(200);
      await expect(tooLarge.body()).rejects.toThrow('The gzip body of https://example.com/final could not be decompressed: it is larger than 4194304 bytes');
    });

    test('says why a body could not be decompressed, and takes an empty one', async () => {
      const broken = await responseFor({ headers: { 'content-encoding': 'gzip' }, body: Buffer.from('plain') });
      await expect(broken.text()).rejects.toThrow('could not be decompressed: incorrect header check');
      const empty = await responseFor({ headers: { 'content-encoding': 'gzip' } });
      expect(await empty.text()).toBe('');
    });

    test('json() shows what is not JSON', async () => {
      const page = await responseFor({ status: 502, body: Buffer.from(`<html>${'x'.repeat(200)}`) });
      await expect(page.json()).rejects.toThrow(`The response of https://example.com/final with status 502 is not JSON: <html>${'x'.repeat(94)}…`);
      const empty = await responseFor({ status: 204 });
      await expect(empty.json()).rejects.toThrow('with status 204 is not JSON: its body is empty');
    });
  });

  test.describe('fulfill({ response })', () => {
    const SERVER = { status: 201, headers: { 'Content-Type': 'text/plain', 'Content-Length': '99', 'Set-Cookie': 'a=1\nb=2' }, body: Buffer.from('real') };
    const headers = { 'content-type': 'text/plain', 'content-length': '4', 'set-cookie': 'a=1\nb=2' };

    async function answerWithResponse(options: Parameters<Route['fulfill']>[0], server: Partial<Fetched> = SERVER): Promise<unknown> {
      const { answer } = await answerOf(server, async (route) => {
        const response = await route.fetch();
        await route.fulfill({ response, ...options });
      });
      return answer[1];
    }

    test('passes the response on, with the right length', async () => {
      expect(await answerWithResponse({})).toEqual({ status: 201, headers, body: Buffer.from('real') });
    });

    test('has options that replace one thing each', async ({}, testInfo) => {
      const path = testInfo.outputPath('a.css');
      await writeFile(path, 'file');

      expect(await answerWithResponse({ status: 500 })).toEqual({ status: 500, headers, body: Buffer.from('real') });
      expect(await answerWithResponse({ body: 'mocked' })).toEqual({ status: 201, headers: { ...headers, 'content-length': '6' }, body: Buffer.from('mocked') });
      expect(await answerWithResponse({ json: null })).toEqual({ status: 201, headers: { ...headers, 'content-type': 'application/json' }, body: Buffer.from('null') });
      expect(await answerWithResponse({ path })).toEqual({ status: 201, headers: { ...headers, 'content-type': 'text/css; charset=utf-8' }, body: Buffer.from('file') });
      expect(await answerWithResponse({ contentType: 'a/b' })).toEqual({ status: 201, headers: { ...headers, 'content-type': 'a/b' }, body: Buffer.from('real') });
      expect(await answerWithResponse({ headers: { 'X-One': '1' } })).toEqual({ status: 201, headers: { 'x-one': '1', 'content-length': '4' }, body: Buffer.from('real') });
      expect(await answerWithResponse({ body: '' })).toEqual({ status: 201, headers: { 'content-type': 'text/plain', 'set-cookie': 'a=1\nb=2' }, body: Buffer.alloc(0) });
    });

    test('keeps an encoding it cannot decompress with the body it belongs to, and with no other', async () => {
      const server = { headers: { 'Content-Encoding': 'zstd' }, body: Buffer.from('zzz') };
      expect(await answerWithResponse({ headers: {} }, server)).toEqual({ status: 200, headers: { 'content-encoding': 'zstd', 'content-length': '3' }, body: Buffer.from('zzz') });
      expect(await answerWithResponse({ body: 'plain' }, server)).toEqual({ status: 200, headers: { 'content-length': '5' }, body: Buffer.from('plain') });
      expect(await answerWithResponse({ json: 1, headers: { 'content-encoding': 'zstd' } }, server))
        .toEqual({ status: 200, headers: { 'content-length': '1', 'content-type': 'application/json' }, body: Buffer.from('1') });
    });

    test('has no transfer-encoding, because the body is sent in one piece', async () => {
      const server = { headers: { 'Transfer-Encoding': 'chunked' }, body: Buffer.from('real') };
      expect(await answerWithResponse({}, server)).toEqual({ status: 200, headers: { 'content-length': '4' }, body: Buffer.from('real') });
      expect(await answerWithResponse({ headers: { 'Transfer-Encoding': 'chunked' }, json: 1 }, server))
        .toEqual({ status: 200, headers: { 'content-length': '1', 'content-type': 'application/json' }, body: Buffer.from('1') });
    });

    test('has no body for HEAD, 204 and 304, and keeps the length for HEAD and 304', async () => {
      const empty = { headers: { 'Content-Length': '99', 'Content-Encoding': 'gzip' }, body: Buffer.alloc(0) };
      const { answer } = await answerOf(empty, async (route) => {
        const response = await route.fetch();
        await route.fulfill({ response });
      }, { method: 'HEAD' });

      expect(answer[1]).toEqual({ status: 200, headers: { 'content-length': '99', 'content-encoding': 'gzip' } });
      expect(await answerWithResponse({}, { ...empty, status: 304 })).toEqual({ status: 304, headers: { 'content-length': '99', 'content-encoding': 'gzip' } });
      expect(await answerWithResponse({ status: 304 })).toEqual({ status: 304, headers });
      expect(await answerWithResponse({ status: 204 })).toEqual({ status: 204, headers: { 'content-type': 'text/plain', 'set-cookie': 'a=1\nb=2' } });
      // an empty body that the test gives is really empty
      expect(await answerWithResponse({ status: 304, body: '' })).toEqual({ status: 304, headers: { ...headers, 'content-length': '0' } });
      const mocked = await answerOf({}, (route) => route.fulfill({ json: [1] }), { method: 'HEAD' });
      expect(mocked.answer[1]).toEqual({ status: 200, headers: { 'content-type': 'application/json', 'content-length': '3' } });
    });

    test('an empty body for GET has no length and encoding of another one', async () => {
      const server = { headers: { 'Content-Length': '99', 'Content-Encoding': 'gzip' }, body: Buffer.alloc(0) };
      expect(await answerWithResponse({}, server)).toEqual({ status: 200, headers: {}, body: Buffer.alloc(0) });
      expect(await answerWithResponse({ headers: { 'content-encoding': 'gzip' }, body: 'text' }, server)).toEqual({ status: 200, headers: { 'content-length': '4' }, body: Buffer.from('text') });
    });

    test('takes the response of another request, also after its app was stopped', async () => {
      const fake = await launched();
      fake.server = async () => SERVER;
      let response: APIResponse | undefined;
      await fake.device.route('**', async (route) => {
        response ??= await route.fetch();
        await route.fulfill({ response });
      });
      const first = await fake.fetch(URL_A);
      await fake.device.launchApp(APP);

      expect(await fake.fetch(URL_B)).toEqual(first);
      expect(fake.fetches).toHaveLength(1);
    });
  });

  test('fulfill() without a response corrects a wrong length, and keeps the encoding of a compressed body', async () => {
    const body = gzipSync('hello');
    const { answer } = await answerOf({}, (route) => route.fulfill({ body, headers: { 'content-length': '5', 'content-encoding': 'gzip' } }));
    expect(answer).toEqual(['fulfill', { status: 200, headers: { 'content-length': String(body.length), 'content-encoding': 'gzip' }, body }]);
  });
});

test.describe('continue() and abort()', () => {
  test('continue() sends only the headers that changed', async () => {
    const fake = await launched();
    await fake.device.route('**', (route) => route.continue({ headers: { ...route.request().headers(), 'X-New': '1', accept: 'text/html' } }));

    expect(await fake.fetch(URL_A, { headers: { Accept: '*/*', 'User-Agent': 'app' } }))
      .toEqual(['continue', { headers: { accept: 'text/html', 'x-new': '1' } }]);
  });

  test('continue() with another body corrects its length', async () => {
    const fake = await launched();
    await fake.device.route('**', (route) => route.continue({ postData: 'hello' }));

    expect(await fake.fetch(URL_A, { method: 'POST', headers: { 'Content-Length': '2' }, body: Buffer.from('hi') }))
      .toEqual(['continue', { headers: { 'content-length': '5' }, body: Buffer.from('hello') }]);
  });

  test('continue() ignores falsy postData and sets no content type, as in Playwright', async () => {
    const fake = await launched();
    await fake.device.route('**', (route) => route.continue({ postData: { a: 1 } }));
    await fake.device.route('**', (route) => route.fallback({ postData: false }));
    expect(await fake.fetch(URL_A, { method: 'POST' })).toEqual(['continue', { body: Buffer.from('{"a":1}') }]);
    await fake.device.unrouteAll();
    await fake.device.route('**', (route) => route.continue({ postData: null }));
    expect(await fake.fetch(URL_A, { method: 'POST' })).toEqual(['continue', {}]);
  });

  test('continue() without a header the request had fails the test and the request', async () => {
    const failures = recordFailures();
    const fake = await launched();
    await fake.device.route('**', (route) => route.continue({ headers: { accept: '*/*' } }));

    expect(await fake.fetch(URL_A, { headers: { Accept: '*/*', Authorization: 'secret' } })).toEqual(['abort', 'failed']);
    expect(failures.map((error) => error.message)).toEqual([expect.stringContaining('Removing request headers is not supported: authorization')]);
  });

  test('abort() passes on the error code and refuses an unknown one', async () => {
    const failures = recordFailures();
    const fake = await launched();
    await fake.device.route('**/a.json', (route) => route.abort('timedout'));
    await fake.device.route('**/b.json', (route) => route.abort('oops'));

    expect(await fake.fetch(URL_A)).toEqual(['abort', 'timedout']);
    expect(await fake.fetch(URL_B)).toEqual(['abort', 'failed']);
    expect(failures.map((error) => error.message)).toEqual(['Unknown error code: oops']);
  });

  test('answering twice throws', async () => {
    const fake = await launched();
    let second: unknown;
    await fake.device.route('**', async (route) => {
      await route.fulfill({ body: 'first' });
      second = await route.continue().catch((error: Error) => error.message);
    });

    expect(bodyOf(await fake.fetch(URL_A))).toBe('first');
    expect(second).toBe('Route is already handled!');
  });
});

test.describe('Request', () => {
  async function requestSeen(details: Partial<PausedRequest>) {
    const fake = await launched();
    let request!: ReturnType<Route['request']>;
    await fake.device.route('**', (route) => {
      request = route.request();
      return route.continue();
    });
    await fake.fetch(URL_A, details);
    return request;
  }

  test('has the url, method, lower-case headers and body', async () => {
    const request = await requestSeen({ method: 'POST', headers: { 'Content-Type': 'application/json' }, body: Buffer.from('{"a":1}') });

    expect(request.url()).toBe(URL_A);
    expect(request.method()).toBe('POST');
    expect(request.headers()).toEqual({ 'content-type': 'application/json' });
    expect(request.postData()).toBe('{"a":1}');
    expect(request.postDataBuffer()).toEqual(Buffer.from('{"a":1}'));
    expect(request.postDataJSON()).toEqual({ a: 1 });
  });

  test('postDataJSON() reads a form', async () => {
    const request = await requestSeen({ headers: { 'content-type': 'application/x-www-form-urlencoded' }, body: Buffer.from('a=1&b=x+y') });
    expect(request.postDataJSON()).toEqual({ a: '1', b: 'x y' });
  });

  test('without a body all three are null', async () => {
    const request = await requestSeen({});
    expect([request.postData(), request.postDataBuffer(), request.postDataJSON()]).toEqual([null, null, null]);
  });

  test('a body that was cut short cannot be read', async () => {
    const request = await requestSeen({ bodyTruncated: true, body: Buffer.from('par') });
    expect(() => request.postData()).toThrow('too large to read');
  });
});

test.describe('removing routes', () => {
  test('unroute() takes the url and optionally the handler', async () => {
    const fake = await launched();
    const first = answerWith('first');
    await fake.device.route(/a/, first);
    await fake.device.route(/a/, answerWith('second'));
    await fake.device.route('**/b.json', answerWith('b'));

    await fake.device.unroute(/a/, first);
    expect(bodyOf(await fake.fetch(URL_A))).toBe('second');
    await fake.device.unroute(/a/);
    expect(await fake.fetch(URL_A)).toEqual(['continue', {}]);
    expect(fake.isIntercepting).toBe(true);
    await fake.device.unroute('**/b.json');
    expect(fake.isIntercepting).toBe(false);
  });

  test('a request that is being handled keeps interception on until it is answered', async () => {
    const fake = await launched();
    let route!: Route;
    await fake.device.route('**', (paused) => { route = paused; });
    const id = fake.request(URL_A);
    await expect.poll(() => route).toBeDefined();

    await fake.device.unrouteAll();
    expect(fake.isIntercepting).toBe(true);
    await route.fulfill({ body: 'late' });

    expect(bodyOf(fake.answers[id])).toBe('late');
    await expect.poll(() => fake.isIntercepting).toBe(false);
  });

  test('unrouteAll({ behavior: \'wait\' }) waits for running handlers', async () => {
    const fake = await launched();
    await fake.device.route('**', async (route) => {
      await new Promise((resolve) => setTimeout(resolve, 50));
      await route.fulfill({ body: 'slow' });
    });
    const id = fake.request(URL_A);
    await new Promise((resolve) => setTimeout(resolve, 5));

    await fake.device.unrouteAll({ behavior: 'wait' });

    expect(bodyOf(fake.answers[id])).toBe('slow');
  });

  test('unrouteAll({ behavior: \'ignoreErrors\' }) lets the request of a failing handler continue', async () => {
    const failures = recordFailures();
    const fake = await launched();
    await fake.device.route('**', async () => {
      await new Promise((resolve) => setTimeout(resolve, 20));
      throw new Error('boom');
    });
    const id = fake.request(URL_A);
    await new Promise((resolve) => setTimeout(resolve, 5));

    await fake.device.unrouteAll({ behavior: 'ignoreErrors' });

    await expect.poll(() => fake.answers[id]).toEqual(['continue', {}]);
    expect(failures).toEqual([]);
  });
});

test.describe('unrouteAll() and routes that expired while their handler runs', () => {
  async function withRunningExpiredRoute(end: () => void) {
    const fake = await launched();
    await fake.device.route('**', async (route) => {
      await new Promise((resolve) => setTimeout(resolve, 50));
      end();
      await route.fulfill({ body: 'slow' });
    }, { times: 1 });
    const id = fake.request(URL_A);
    await new Promise((resolve) => setTimeout(resolve, 5));
    return { fake, id };
  }

  test('\'wait\' waits for the handler', async () => {
    const { fake, id } = await withRunningExpiredRoute(() => {});
    await fake.device.unrouteAll({ behavior: 'wait' });
    expect(bodyOf(fake.answers[id])).toBe('slow');
  });

  test('\'ignoreErrors\' ignores what the handler throws', async () => {
    const failures = recordFailures();
    const { fake, id } = await withRunningExpiredRoute(() => { throw new Error('boom'); });
    await fake.device.unrouteAll({ behavior: 'ignoreErrors' });
    await expect.poll(() => fake.answers[id]).toEqual(['continue', {}]);
    expect(failures).toEqual([]);
  });

  test('\'wait\' does not wait for a request that was left unanswered', async () => {
    const fake = await launched();
    await fake.device.route('**', () => {});
    fake.request(URL_A);
    await new Promise((resolve) => setTimeout(resolve, 5));
    await fake.device.unrouteAll({ behavior: 'wait' });
    expect(fake.isIntercepting).toBe(true);
    await fake.device.disconnect();
  });
});

test.describe('fallback() after the handler has returned', () => {
  /** The newest route keeps the request, and the older one throws a while after it gets it. */
  async function withDelayedFallback() {
    const fake = await launched();
    await fake.device.route('**', async () => {
      await new Promise((resolve) => setTimeout(resolve, 50));
      throw new Error('boom');
    });
    let saved!: Route;
    await fake.device.route('**', (route) => { saved = route; });
    fake.request(URL_A);
    await new Promise((resolve) => setTimeout(resolve, 5));
    return { fake, saved };
  }

  test('the end of the test waits for the next handler', async () => {
    const failures = recordFailures();
    const { fake, saved } = await withDelayedFallback();
    await saved.fallback();
    await fake.device.disconnect();
    expect(failures.map((error) => error.message)).toEqual(['boom']);
  });

  test('unrouteAll({ behavior: \'wait\' }) waits for the next handler', async () => {
    const failures = recordFailures();
    const { fake, saved } = await withDelayedFallback();
    await saved.fallback();
    await new Promise((resolve) => setTimeout(resolve, 5));
    await fake.device.unrouteAll({ behavior: 'wait' });
    expect(failures.map((error) => error.message)).toEqual(['boom']);
  });

  test('a late answer that fails leaves the request unanswered, and is not waited for', async () => {
    const failures = recordFailures();
    const { fake, saved } = await withDelayedFallback();
    await expect(saved.abort('oops')).rejects.toThrow('Unknown error code: oops');
    await fake.device.unrouteAll({ behavior: 'wait' });
    await fake.device.disconnect();
    expect(failures).toEqual([]);
  });
});

test.describe('errors', () => {
  test('an answer that finds the session gone fails the test once, also for the last route', async () => {
    const failures = recordFailures();
    const fake = await launched();
    await fake.device.route('**', (route) => route.fulfill(), { times: 1 });
    fake.answerLoses = new Error('network session failed');

    fake.request(URL_A);
    await expect.poll(() => failures.length).toBe(1);
    await fake.device.disconnect();

    expect(failures.map((error) => error.message)).toEqual([expect.stringMatching(/was lost.*network session failed/)]);
  });

  test('interception that cannot be turned off fails the test, and the device is still disconnected', async () => {
    const failures = recordFailures();
    const fake = await launched();
    await fake.device.route('**', answerWith(''));
    fake.closeError = new Error('timed out');

    await fake.device.disconnect();

    expect(failures.map((error) => error.message)).toEqual(['Network interception could not be turned off: timed out']);
    expect(fake.log.at(-1)).toBe('disconnect');
  });

  test('a request left unanswered does not fail the test or hold it up', async () => {
    const failures = recordFailures();
    const fake = await launched();
    await fake.device.route('**', () => {});
    fake.request(URL_A);
    await new Promise((resolve) => setTimeout(resolve, 5));

    const start = Date.now();
    await fake.device.disconnect();

    expect(Date.now() - start).toBeLessThan(500);
    expect(failures).toEqual([]);
  });

  const stops: Record<string, (device: Device) => Promise<void>> = {
    'launchApp()': (device) => device.launchApp(APP),
    'terminateApp()': (device) => device.terminateApp(APP),
    'clearAppData()': (device) => device.clearAppData(APP),
    'uninstallApp()': (device) => device.uninstallApp(APP),
  };
  for (const [name, stop] of Object.entries(stops)) {
    test(`a handler that is still running after ${name} can fail the test at its end`, async () => {
      const failures = recordFailures();
      const fake = await launched();
      await fake.device.route('**', async () => {
        await new Promise((resolve) => setTimeout(resolve, 100));
        throw new Error('boom');
      });
      fake.request(URL_A);
      await new Promise((resolve) => setTimeout(resolve, 5));

      await stop(fake.device);
      await fake.device.disconnect();

      expect(failures.map((error) => error.message)).toEqual(['boom']);
    });
  }

  test('a handler that throws fails the test and the request', async () => {
    const failures = recordFailures();
    const fake = await launched();
    await fake.device.route('**', () => { throw new Error('boom'); });

    expect(await fake.fetch(URL_A)).toEqual(['abort', 'failed']);
    expect(failures.map((error) => error.message)).toEqual(['boom']);
    await fake.device.disconnect();
  });

  test('an answer the handler did not await is reported when it fails', async () => {
    const failures = recordFailures();
    const fake = await launched();
    await fake.device.route('**', (route) => { void route.fulfill({ path: '/no/such/file.json' }); });

    expect(await fake.fetch(URL_A)).toEqual(['abort', 'failed']);
    expect(failures.map((error) => error.message)).toEqual([expect.stringContaining('ENOENT')]);
  });

  test('fallback() after an answer that failed passes the request on', async () => {
    const failures = recordFailures();
    const fake = await launched();
    await fake.device.route('**', answerWith('next handler'));
    await fake.device.route('**', async (route) => {
      await route.fulfill({ path: '/no/such/file.json' }).catch(() => route.fallback());
    });

    expect(bodyOf(await fake.fetch(URL_A))).toBe('next handler');
    expect(failures).toEqual([]);
  });

  test('a continue() with a body that has no JSON form changes nothing', async () => {
    const failures = recordFailures();
    const fake = await launched();
    const circular: Record<string, unknown> = {};
    circular['self'] = circular;
    await fake.device.route('**', async (route) => {
      await route.continue({ method: 'PUT', postData: circular }).catch(() => route.fallback());
    });

    expect(await fake.fetch(URL_A)).toEqual(['continue', {}]);
    expect(failures).toEqual([]);
  });

  test('fallback() after a continue() that failed has none of its changes', async () => {
    const failures = recordFailures();
    const fake = await launched();
    await fake.device.route('**', async (route) => {
      await route.continue({ method: 'PUT', headers: {} }).catch(() => route.fallback());
    });

    expect(await fake.fetch(URL_A, { headers: { accept: '*/*' } })).toEqual(['continue', {}]);
    expect(failures).toEqual([]);
  });

  test('a handler that throws after it answered fails only the test', async () => {
    const failures = recordFailures();
    const fake = await launched();
    await fake.device.route('**', async (route) => {
      await route.fulfill({ body: 'ok' });
      throw new Error('boom');
    });

    expect(bodyOf(await fake.fetch(URL_A))).toBe('ok');
    expect(failures.map((error) => error.message)).toEqual(['boom']);
  });

  test('losing interception fails the test', async () => {
    const failures = recordFailures();
    const fake = await launched();
    await fake.device.route('**', answerWith(''));

    fake.loseInterception('network session failed');

    expect(failures.map((error) => error.message)).toEqual([
      `Network interception of ${APP} was lost, so its requests reach the real server: network session failed`,
    ]);
  });

  test('without a test runner the next route call throws the error', async () => {
    const fake = await launched();
    await fake.device.route('**', () => { throw new Error('boom'); });
    await fake.fetch(URL_A);

    await expect(fake.device.unrouteAll()).rejects.toThrow('boom');
    await fake.device.unrouteAll();
    await fake.device.disconnect();
  });

  test('without a test runner close() throws the error once everything is cleaned up', async () => {
    const fake = await launched();
    let cleanedUp = false;
    fake.device.onClose(async () => { cleanedUp = true; });
    await fake.device.route('**', () => { throw new Error('boom'); });
    await fake.fetch(URL_A);

    await expect(fake.device.close()).rejects.toThrow('boom');
    expect(fake.log.slice(-2)).toEqual([`detach ${APP}`, 'disconnect']);
    expect(cleanedUp).toBe(true);
  });

  test('a handler that throws while the test ends still fails it, a later one fails no other test', async () => {
    const failures = recordFailures();
    const fake = await launched();
    await fake.device.route('**/a.json', async () => {
      await new Promise((resolve) => setTimeout(resolve, 50));
      throw new Error('in time');
    });
    let failLate!: (error: Error) => void;
    await fake.device.route('**/b.json', () => new Promise((_, reject) => { failLate = reject; }));
    fake.request(URL_A);
    fake.request(URL_B);
    await new Promise((resolve) => setTimeout(resolve, 5));

    await fake.device.disconnect();
    expect(failures.map((error) => error.message)).toEqual(['in time']);

    failLate(new Error('too late'));
    await new Promise((resolve) => setTimeout(resolve, 5));
    expect(failures).toHaveLength(1);
  });
});

test.describe('app lifecycle', () => {
  test('without routes no driver call is added', async () => {
    const fake = await launched();
    await fake.device.openUrl('app://x');
    await fake.device.installApp('app.apk');
    await fake.device.clearAppData(APP);
    await fake.device.terminateApp(APP);
    await fake.device.uninstallApp(APP);
    await fake.device.close();

    expect(fake.log).toEqual([
      `launchApp ${APP}`, 'openUrl app://x', 'installApp app.apk', `clearAppData ${APP}`, `terminateApp ${APP}`, `uninstallApp ${APP}`, 'disconnect',
    ]);
  });

  test('route() attaches to the launched app once, and disconnect() lets it go first', async () => {
    const fake = await launched();
    await Promise.all([fake.device.route('**/a', answerWith('')), fake.device.route('**/b', answerWith(''))]);
    await fake.device.openUrl('app://x');
    await fake.device.disconnect();

    expect(fake.log).toEqual([`launchApp ${APP}`, `attach ${APP}`, 'openUrl app://x', `detach ${APP}`, 'disconnect']);
  });

  test('route() that cannot attach to the launched app throws and is forgotten', async () => {
    const fake = await launched();
    fake.attachError = new Error('not debuggable');

    await expect(fake.device.route('**', answerWith(''))).rejects.toThrow('not debuggable');
    fake.attachError = undefined;
    await fake.device.launchApp(APP);

    expect(fake.isIntercepting).toBe(false);
  });

  test('without a launched app, route() takes the app in front', async () => {
    const fake = new FakeDevice();
    fake.foreground = APP;
    await fake.device.route('**', answerWith('mock'));

    expect(bodyOf(await fake.fetch(URL_A))).toBe('mock');
  });

  test('routes set before the launch are on once launchApp() returns, also with noWaitAfter', async () => {
    const fake = new FakeDevice();
    await fake.device.route('**', answerWith('mock'));
    await fake.device.route('**/b', answerWith('mock'));
    expect(fake.isIntercepting).toBe(false);

    await fake.device.launchApp(APP, { noWaitAfter: true });

    expect(bodyOf(await fake.fetch(URL_A))).toBe('mock');
    expect(fake.log).toEqual(['attach home', `launchApp ${APP}`, `attach ${APP}`]);
  });

  test('openUrl() refuses to start an app whose requests would be missed', async () => {
    const fake = new FakeDevice();
    await fake.device.route('**', answerWith('mock'));

    await expect(fake.device.openUrl('app://x')).rejects.toThrow(/routes need a running app to apply to.*launchApp\(\)/);
    await fake.device.unrouteAll();
    await fake.device.openUrl('app://x');
  });

  test('routes that never applied to an app fail the test', async () => {
    const failures = recordFailures();
    const fake = new FakeDevice();
    await fake.device.route('**', answerWith('mock'));

    await fake.device.disconnect();

    expect(failures.map((error) => error.message)).toEqual([expect.stringContaining('The app in front could not be intercepted: cannot attach to home')]);
  });

  test('removing the routes does not hide that they never applied', async () => {
    const failures = recordFailures();
    const fake = new FakeDevice();
    await fake.device.route('**', answerWith('mock'));
    await fake.device.unrouteAll();

    await fake.device.disconnect();

    expect(failures.map((error) => error.message)).toEqual([expect.stringContaining('cannot attach to home')]);
  });

  test('a launch settles it, also when the routes were removed before', async () => {
    const failures = recordFailures();
    const fake = new FakeDevice();
    await fake.device.route('**', answerWith('mock'));
    await fake.device.unrouteAll();
    await fake.device.launchApp(APP);

    await fake.device.disconnect();

    expect(failures).toEqual([]);
  });

  test('without a launched app, route() throws when no app could be intercepted', async () => {
    const fake = new FakeDevice();
    fake.foreground = APP;
    fake.attachError = new InterceptionUnavailableError('already running');

    await expect(fake.device.route('**', answerWith('mock'))).rejects.toThrow('already running');
    await fake.device.disconnect();
  });

  test('routes carry over to the next launch, also of another app', async () => {
    const fake = await launched();
    await fake.device.route('**', answerWith('mock'));
    fake.log.length = 0;

    await fake.device.terminateApp(APP);
    await fake.device.launchApp(APP);
    await fake.device.launchApp(OTHER_APP);

    expect(fake.log).toEqual([
      `detach ${APP}`, `terminateApp ${APP}`,
      `launchApp ${APP}`, `attach ${APP}`,
      `detach ${APP}`, `launchApp ${OTHER_APP}`, `attach ${OTHER_APP}`,
    ]);
    expect(bodyOf(await fake.fetch(URL_A))).toBe('mock');
  });

  test('every way to stop the app lets it go first, and other apps do not matter', async () => {
    const actions: Array<(device: Device, bundleId: string) => Promise<void>> = [
      (device, bundleId) => device.terminateApp(bundleId),
      (device, bundleId) => device.clearAppData(bundleId),
      (device, bundleId) => device.app(bundleId).clearData(),
      (device, bundleId) => device.uninstallApp(bundleId),
    ];
    for (const action of actions) {
      const fake = await launched();
      await fake.device.route('**', answerWith('mock'));
      await action(fake.device, OTHER_APP);
      expect(fake.isIntercepting).toBe(true);
      fake.log.length = 0;
      await action(fake.device, APP);
      expect(fake.log[0]).toBe(`detach ${APP}`);
      expect(fake.isIntercepting).toBe(false);
    }
  });

  test('interception comes back when stopping the app failed', async () => {
    const fake = await launched();
    await fake.device.route('**', answerWith('mock'));
    fake.driver.clearAppData = async () => { throw new Error('not supported'); };

    await expect(fake.device.clearAppData(APP)).rejects.toThrow('not supported');

    expect(bodyOf(await fake.fetch(URL_A))).toBe('mock');
  });

  test('interception that does not come back after stopping the app failed fails the test', async () => {
    const failures = recordFailures();
    const fake = await launched();
    await fake.device.route('**', answerWith('mock'));
    fake.driver.clearAppData = async () => { throw new Error('not supported'); };
    fake.attachError = new Error('cannot attach');

    await expect(fake.device.clearAppData(APP)).rejects.toThrow('not supported');
    await fake.device.disconnect();

    expect(failures.map((error) => error.message)).toEqual([expect.stringContaining('after stopping it failed: cannot attach')]);
  });

  test('stopping the app at the second try settles it', async () => {
    const failures = recordFailures();
    const fake = await launched();
    await fake.device.route('**', answerWith('mock'));
    const terminateApp = fake.driver.terminateApp;
    fake.driver.terminateApp = async () => { throw new Error('busy'); };
    fake.attachError = new Error('cannot attach');

    await expect(fake.device.terminateApp(APP)).rejects.toThrow('busy');
    fake.driver.terminateApp = terminateApp;
    await fake.device.terminateApp(APP);
    await fake.device.disconnect();

    expect(failures).toEqual([]);
  });

  test.describe('a launch that fails', () => {
    /** The next launch fails, with `front` in front afterwards. Returns a function that repairs it. */
    function breakLaunch(fake: FakeDevice, front: string): () => void {
      const launchApp = fake.driver.launchApp;
      fake.driver.launchApp = async () => {
        fake.foreground = front;
        throw new Error('launch timed out');
      };
      return () => { fake.driver.launchApp = launchApp; };
    }

    for (const front of [APP, OTHER_APP, 'home']) {
      test(`fails the test when no other launch follows, with ${front} in front`, async () => {
        const failures = recordFailures();
        const fake = await launched();
        await fake.device.route('**', answerWith('mock'));
        breakLaunch(fake, front);

        await expect(fake.device.launchApp(APP)).rejects.toThrow('launch timed out');
        expect(fake.isIntercepting).toBe(false);
        await expect(fake.device.openUrl('app://x')).rejects.toThrow('routes need a running app');
        await fake.device.disconnect();

        expect(failures.map((error) => error.message)).toEqual([expect.stringContaining(`Launching ${APP} failed: launch timed out`)]);
      });
    }

    test('does not attach to the app that was there before when it comes to the front too late', async () => {
      const failures = recordFailures();
      const fake = await launched();
      await fake.device.route('**', answerWith('mock'));
      fake.log.length = 0;
      fake.driver.launchApp = async () => { /* the app is slow, and APP stays in front */ };

      await expect(fake.device.launchApp(OTHER_APP)).rejects.toThrow('timed out waiting');
      await fake.device.disconnect();

      expect(fake.log).toEqual([`detach ${APP}`, 'disconnect']);
      expect(failures.map((error) => error.message)).toEqual([expect.stringContaining(`Launching ${OTHER_APP} failed`)]);
    });

    test('does not matter when the next one works', async () => {
      const failures = recordFailures();
      const fake = await launched();
      await fake.device.route('**', answerWith('mock'));
      const repair = breakLaunch(fake, 'home');
      await expect(fake.device.launchApp(APP)).rejects.toThrow('launch timed out');
      repair();

      await fake.device.launchApp(APP);

      expect(bodyOf(await fake.fetch(URL_A))).toBe('mock');
      await fake.device.disconnect();
      expect(failures).toEqual([]);
    });

    test('does not matter without routes, and a later route() takes the app in front', async () => {
      const failures = recordFailures();
      const fake = await launched();
      breakLaunch(fake, APP);
      await expect(fake.device.launchApp(APP)).rejects.toThrow('launch timed out');

      await fake.device.route('**', answerWith('mock'));

      expect(bodyOf(await fake.fetch(URL_A))).toBe('mock');
      await fake.device.disconnect();
      expect(failures).toEqual([]);
    });

    test('after its test has ended does not touch the next one', async () => {
      const failures = recordFailures();
      const fake = await launched();
      await fake.device.route('**', answerWith('mock'));
      const launchApp = fake.driver.launchApp;
      let fail!: (error: Error) => void;
      fake.driver.launchApp = () => new Promise((_, reject) => { fail = reject; });
      const late = fake.device.launchApp(APP);
      await expect.poll(() => fail).toBeDefined();
      await fake.device.disconnect();
      failures.length = 0;

      fake.driver.launchApp = launchApp;
      await fake.device.launchApp(APP);
      await fake.device.route('**', answerWith('mock'));
      fail(new Error('too late'));
      await expect(late).rejects.toThrow('too late');
      fake.log.length = 0;
      await fake.device.terminateApp(APP);
      await fake.device.disconnect();

      expect(fake.log).toEqual([`detach ${APP}`, `terminateApp ${APP}`, 'disconnect']);
      expect(failures).toEqual([]);
    });
  });

  test('installing another app keeps interception on, without a gap', async () => {
    const fake = await launched();
    await fake.device.route('**', answerWith('mock'));
    fake.log.length = 0;
    await fake.device.installApp('other.apk');

    expect(fake.log).toEqual(['installApp other.apk']);
    expect(bodyOf(await fake.fetch(URL_A))).toBe('mock');
  });

  test('another app or the system in front after an install does not turn interception off', async () => {
    const fake = await launched();
    await fake.device.route('**', answerWith('mock'));
    fake.driver.installApp = async () => { fake.foreground = 'home'; };
    await fake.device.installApp('other.apk');

    expect(bodyOf(await fake.fetch(URL_A))).toBe('mock');
  });

  for (const when of ['during', 'just after']) {
    test(`replacing the app, noticed ${when} the install, waits for the next launch`, async () => {
      const failures = recordFailures();
      const fake = await launched();
      await fake.device.route('**', answerWith('mock'));
      if (when === 'during') {
        fake.driver.installApp = async () => { fake.loseInterception('network session failed'); };
      }
      await fake.device.installApp('app.apk');
      if (when === 'just after') {
        fake.loseInterception('network session failed');
      }
      await expect(fake.device.openUrl('app://x')).rejects.toThrow('launchApp()');
      await fake.device.launchApp(APP);

      expect(bodyOf(await fake.fetch(URL_A))).toBe('mock');
      await fake.device.disconnect();
      expect(failures).toEqual([]);
    });
  }

  for (const launches of [true, false]) {
    test(`interception lost to an install before route() returns still fails the test, with ${launches ? 'a launched app' : 'the app in front'}`, async () => {
      const failures = recordFailures();
      const fake = launches ? await launched() : new FakeDevice();
      fake.foreground = APP;
      await fake.device.installApp('app.apk');
      fake.attachLoses = new Error('network session failed');
      await fake.device.route('**', answerWith('mock'));

      await fake.device.disconnect();

      expect(failures.map((error) => error.message)).toEqual([expect.stringMatching(/installApp\(\) ended the interception.*network session failed/)]);
    });
  }

  test('losing the app right after an install and a launch fails the test', async () => {
    const failures = recordFailures();
    const fake = await launched();
    await fake.device.route('**', answerWith('mock'));
    await fake.device.installApp('app.apk');
    await fake.device.launchApp(APP);

    fake.loseInterception('network session failed');

    expect(failures.map((error) => error.message)).toEqual([expect.stringContaining('was lost')]);
  });

  test('interception lost to an install fails the test at its end when no launch follows', async () => {
    const failures = recordFailures();
    const fake = await launched();
    await fake.device.route('**', answerWith('mock'));
    fake.driver.installApp = async () => { fake.loseInterception('network session failed'); };
    await fake.device.installApp('app.apk');
    expect(failures).toEqual([]);

    await fake.device.disconnect();

    expect(failures.map((error) => error.message)).toEqual([expect.stringMatching(/installApp\(\) ended the interception.*network session failed/)]);
  });

  test('a driver without a networkBridge says so', async () => {
    const { device } = new FakeDevice({ canIntercept: false });
    await expect(device.route('**', answerWith(''))).rejects.toThrow('network interception is not supported by this driver');
  });
});
