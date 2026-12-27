import { test, expect } from '@playwright/test';
import { writeFile } from 'node:fs/promises';
import { InterceptionUnavailableError, type MobilewrightDriver, type NetworkBridge, type PausedRequest } from '@mobilewright/protocol';
import { Device } from './device.js';
import { setSoftFailureHandler } from './expect.js';
import type { Route } from './network.js';

const APP = 'com.example.app';
const OTHER_APP = 'com.example.other';

type Answer = [action: 'fulfill' | 'continue' | 'abort', details?: unknown];

/** A device whose driver records what it is asked to do. */
class FakeDevice {
  /** Every driver call, in order. */
  readonly log: string[] = [];
  readonly answers: Record<string, Answer> = {};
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

  loseInterception(message: string): void {
    this.callbacks!.onSessionLost(new Error(message));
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
