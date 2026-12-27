import createDebug from 'debug';
import { readFile } from 'node:fs/promises';
import { extname } from 'node:path';
import type { MobilewrightDriver, NetworkSession, PausedRequest } from '@mobilewright/protocol';
import { reportSoftFailure } from './expect.js';
import { sleep } from './sleep.js';
import { globToRegExp } from './url-match.js';

const debug = createDebug('mw:network');

// How long a test that is over waits for its route handlers, so that one that is about to throw still fails it
const HANDLER_GRACE_MS = 1_000;

// Playwright's error codes for route.abort()
const ERROR_CODES = new Set([
  'aborted', 'accessdenied', 'addressunreachable', 'blockedbyclient', 'blockedbyresponse', 'connectionaborted',
  'connectionclosed', 'connectionfailed', 'connectionrefused', 'connectionreset', 'internetdisconnected',
  'namenotresolved', 'timedout', 'failed',
]);

// What apps usually fetch; any other file is application/octet-stream
const CONTENT_TYPES: Record<string, string> = {
  '.css': 'text/css; charset=utf-8',
  '.csv': 'text/csv; charset=utf-8',
  '.gif': 'image/gif',
  '.htm': 'text/html; charset=utf-8',
  '.html': 'text/html; charset=utf-8',
  '.jpeg': 'image/jpeg',
  '.jpg': 'image/jpeg',
  '.js': 'text/javascript; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.mp3': 'audio/mpeg',
  '.mp4': 'video/mp4',
  '.pdf': 'application/pdf',
  '.png': 'image/png',
  '.svg': 'image/svg+xml',
  '.txt': 'text/plain; charset=utf-8',
  '.webp': 'image/webp',
  '.xml': 'application/xml',
  '.zip': 'application/zip',
};

/** Which requests a route handles: a glob, a RegExp, or a function that gets the URL. */
export type RouteUrl = string | RegExp | ((url: URL) => boolean);

/** Answers a request, by calling one of the methods of `route`. */
export type RouteHandler = (route: Route, request: Request) => unknown;

export interface RequestOverrides {
  /** Changes the URL without the app noticing. Must have the same protocol as the original. */
  url?: string;
  method?: string;
  /** All headers of the request. The ones the app set can be changed, but not removed. */
  headers?: Record<string, string>;
  /** A string or a Buffer is sent as it is, anything else as JSON. */
  postData?: unknown;
}

export interface FulfillOptions {
  /** Default: 200. */
  status?: number;
  headers?: Record<string, string>;
  /** Sets the `content-type` header. */
  contentType?: string;
  body?: string | Buffer;
  /** Responds with this value as JSON. Can't be combined with `body`. */
  json?: unknown;
  /** Responds with this file. The content type is inferred from its extension. */
  path?: string;
}

function withLowerCaseNames(headers: Record<string, string>): Record<string, string> {
  return Object.fromEntries(
    Object.entries(headers)
      .filter(([, value]) => value !== undefined)
      .map(([name, value]) => [name.toLowerCase(), String(value)]),
  );
}

/** A request the app made. */
export class Request {
  private readonly overrides: { url?: string; method?: string; headers?: Record<string, string>; body?: Buffer } = {};

  /** @internal */
  constructor(private readonly paused: PausedRequest) {}

  url(): string {
    return this.overrides.url ?? this.paused.url;
  }

  method(): string {
    return this.overrides.method ?? this.paused.method;
  }

  /** The request's headers, with lower-case names. */
  headers(): Record<string, string> {
    return withLowerCaseNames(this.overrides.headers ?? this.paused.headers);
  }

  /** The request's body as text, or null when it has none. */
  postData(): string | null {
    return this.postDataBuffer()?.toString('utf-8') ?? null;
  }

  /** The request's body, or null when it has none. */
  postDataBuffer(): Buffer | null {
    if (this.overrides.body) {
      return this.overrides.body;
    }
    if (this.paused.bodyTruncated) {
      throw new Error(`The body of ${this.method()} ${this.url()} is too large to read`);
    }
    return this.paused.body;
  }

  /** The request's body parsed as a form or as JSON, or null when it has none. */
  postDataJSON(): any {
    const postData = this.postData();
    if (!postData) {
      return null;
    }
    if (this.headers()['content-type']?.includes('application/x-www-form-urlencoded')) {
      return Object.fromEntries(new URLSearchParams(postData));
    }
    try {
      return JSON.parse(postData);
    } catch {
      throw new Error(`POST data is not a valid JSON object: ${postData}`);
    }
  }

  /** @internal */
  _override({ url, method, headers, postData }: RequestOverrides): void {
    if (url) {
      if (new URL(url).protocol !== new URL(this.paused.url).protocol) {
        throw new Error('New URL must have same protocol as overridden URL');
      }
      this.overrides.url = url;
    }
    if (method) {
      this.overrides.method = method;
    }
    if (headers) {
      this.overrides.headers = headers;
    }
    if (Buffer.isBuffer(postData)) {
      this.overrides.body = postData;
    } else if (typeof postData === 'string') {
      this.overrides.body = Buffer.from(postData, 'utf-8');
    } else if (postData) {
      this.overrides.body = Buffer.from(JSON.stringify(postData), 'utf-8');
    }
  }

  /** What to replace in the app's request. @internal */
  _changes(): Parameters<NetworkSession['continue']>[1] {
    const { url, method, body } = this.overrides;
    const original = withLowerCaseNames(this.paused.headers);
    const wanted = this.headers();
    if (body && original['content-length'] !== undefined) {
      wanted['content-length'] = String(body.length);
    }
    const removed = Object.keys(original).filter((name) => wanted[name] === undefined);
    if (removed.length > 0) {
      throw new Error(
        `Removing request headers is not supported: ${removed.join(', ')}. ` +
        'Start from the request\'s own headers: { ...route.request().headers(), name: value }',
      );
    }
    const changed = Object.entries(wanted).filter(([name, value]) => original[name] !== value);
    return {
      ...(url && { url }),
      ...(method && { method }),
      ...(changed.length > 0 && { headers: Object.fromEntries(changed) }),
      ...(body && { body }),
    };
  }
}

/** A paused request, waiting to be answered with fulfill(), continue(), fallback() or abort(). */
export class Route {
  /** Set while the route can be answered. Called with false for fallback(). */
  private finish: ((handled: boolean) => void) | undefined;
  private isAnswered = false;
  private isHandlerRunning = false;
  private lastAnswer: Promise<void> | undefined;

  /** @internal */
  constructor(
    private readonly session: NetworkSession,
    private readonly id: string,
    private readonly _request: Request,
  ) {}

  request(): Request {
    return this._request;
  }

  /** Answer with the given response. The request does not reach the server. */
  fulfill(options: FulfillOptions = {}): Promise<void> {
    return this.answer(async () => {
      const response = await toResponse(options);
      await this.session.fulfill(this.id, response);
    });
  }

  /** Send the request to the server, optionally with changes. Other handlers do not see it. */
  continue(options: RequestOverrides = {}): Promise<void> {
    return this.answer(async () => {
      this._request._override(options);
      await this.session.continue(this.id, this._request._changes());
    });
  }

  /** Pass the request, optionally with changes, to the next matching handler, or to the server if there is none. */
  async fallback(options: RequestOverrides = {}): Promise<void> {
    const finish = this.takeFinish();
    try {
      this._request._override(options);
    } catch (error) {
      this.finish = finish;
      throw error;
    }
    finish(false);
  }

  /** Fail the request with a network error, such as 'connectionrefused' or 'timedout'. Default: 'failed'. */
  abort(errorCode = 'failed'): Promise<void> {
    return this.answer(async () => {
      if (!ERROR_CODES.has(errorCode)) {
        throw new Error(`Unknown error code: ${errorCode}`);
      }
      await this.session.abort(this.id, errorCode);
    });
  }

  /** Resolves once the handler has returned and the route is answered, with false for fallback(). @internal */
  async _run(handler: RouteHandler): Promise<boolean> {
    const handled = new Promise<boolean>((resolve) => { this.finish = resolve; });
    this.lastAnswer = undefined;
    this.isHandlerRunning = true;
    try {
      await handler(this, this._request);
    } catch (error) {
      await Promise.allSettled([this.lastAnswer]);
      throw error;
    } finally {
      this.isHandlerRunning = false;
    }
    // the handler may not have awaited it
    await this.lastAnswer;
    return handled;
  }

  /** @internal */
  async _continueUnhandled(): Promise<void> {
    await this.session.continue(this.id, this._request._changes());
    this.isAnswered = true;
  }

  /** Let the app go on after an error. @internal */
  async _abortUnlessAnswered(): Promise<void> {
    if (!this.isAnswered) {
      await this.session.abort(this.id, 'failed');
    }
  }

  /** @internal */
  get _isAnswered(): boolean {
    return this.isAnswered;
  }

  private takeFinish(): (handled: boolean) => void {
    const finish = this.finish;
    if (!finish) {
      throw new Error('Route is already handled!');
    }
    this.finish = undefined;
    return finish;
  }

  private answer(send: () => Promise<void>): Promise<void> {
    let finish: (handled: boolean) => void;
    try {
      finish = this.takeFinish();
    } catch (error) {
      return Promise.reject(error);
    }
    const sent = send().then(
      () => {
        this.isAnswered = true;
        finish(true);
      },
      (error) => {
        // not answered, so the handler can still do something else
        this.finish = finish;
        throw error;
      },
    );
    if (this.isHandlerRunning) {
      // _run() reports the error when the handler does not await its answer
      this.lastAnswer = sent;
      sent.catch(() => {});
    }
    return sent;
  }
}

async function toResponse(options: FulfillOptions): Promise<Parameters<NetworkSession['fulfill']>[1]> {
  const { status = 200, contentType, json, path } = options;
  if (json !== undefined && options.body !== undefined) {
    throw new Error('Can specify either body or json parameters');
  }
  const headers = withLowerCaseNames(options.headers ?? {});
  let body = options.body;
  if (path) {
    body = await readFile(path);
    headers['content-type'] = CONTENT_TYPES[extname(path).toLowerCase()] ?? 'application/octet-stream';
  } else if (json !== undefined) {
    body = JSON.stringify(json);
    headers['content-type'] = 'application/json';
  }
  if (contentType) {
    headers['content-type'] = contentType;
  }
  const bytes = typeof body === 'string' ? Buffer.from(body, 'utf-8') : body;
  if (bytes && bytes.length > 0) {
    headers['content-length'] ??= String(bytes.length);
  }
  return { status, headers, ...(bytes && { body: bytes }) };
}

/** One call of device.route(). */
class RegisteredRoute {
  readonly running = new Set<Promise<unknown>>();
  ignoreErrors = false;
  private readonly pattern: RegExp | undefined;
  private handledCount = 0;

  constructor(
    readonly url: RouteUrl,
    readonly handler: RouteHandler,
    private readonly times = Number.MAX_SAFE_INTEGER,
  ) {
    if (typeof url === 'string') {
      this.pattern = globToRegExp(url);
    } else if (url instanceof RegExp) {
      this.pattern = url;
    } else if (typeof url !== 'function') {
      throw new Error('url parameter should be string, RegExp or function');
    }
  }

  matches(requestUrl: string): boolean {
    // Playwright: an empty string matches everything
    if (this.url === '') {
      return true;
    }
    if (typeof this.url === 'function') {
      return URL.canParse(requestUrl) && this.url(new URL(requestUrl));
    }
    // a /g or /y regexp starts where its last match ended
    this.pattern!.lastIndex = 0;
    return this.pattern!.test(requestUrl);
  }

  hasUrl(url: RouteUrl): boolean {
    if (this.url instanceof RegExp && url instanceof RegExp) {
      return this.url.source === url.source && this.url.flags === url.flags;
    }
    return this.url === url;
  }

  willExpire(): boolean {
    return this.handledCount + 1 >= this.times;
  }

  async run(route: Route): Promise<boolean> {
    this.handledCount++;
    const run = route._run(this.handler);
    this.running.add(run);
    try {
      return await run;
    } catch (error) {
      if (this.ignoreErrors) {
        return route._isAnswered;
      }
      throw error;
    } finally {
      this.running.delete(run);
    }
  }
}

/**
 * The routes of one device, and the interception of the app they apply to.
 *
 * Every request of the app is paused while there is a route. Without routes nothing
 * here calls the driver.
 */
export class Network {
  /** Newest first. */
  private routes: RegisteredRoute[] = [];
  private session: NetworkSession | undefined;
  /** The app to intercept. null: it is not running. undefined: this device launched none, so nobody knows. */
  private bundleId: string | null | undefined;
  private readonly requests = new Set<Promise<void>>();
  /** Turning interception on and off happens in turns. */
  private queue: Promise<unknown> = Promise.resolve();
  /** Why the app in front could not be intercepted, while routes wait for a launch. */
  private attachError: Error | undefined;
  /** An error no test runner took, for the next call that can throw it. */
  private unreportedError: Error | undefined;
  private isInstalling = false;
  /** Counts connections, because a handler may outlive the test it belongs to. */
  private connection = 0;

  constructor(private readonly driver: MobilewrightDriver) {}

  get hasRoutes(): boolean {
    return this.routes.length > 0;
  }

  async route(url: RouteUrl, handler: RouteHandler, times?: number): Promise<void> {
    this.throwUnreportedError();
    if (!this.driver.networkBridge) {
      throw new Error('device.route(): network interception is not supported by this driver');
    }
    const route = new RegisteredRoute(url, handler, times);
    this.routes.unshift(route);
    try {
      await this.inTurn(() => this.turnOn());
    } catch (error) {
      this.routes = this.routes.filter((other) => other !== route);
      throw error;
    }
  }

  async unroute(url: RouteUrl, handler?: RouteHandler): Promise<void> {
    this.throwUnreportedError();
    this.routes = this.routes.filter((route) => !(route.hasUrl(url) && (!handler || route.handler === handler)));
    await this.turnOffIfUnused();
  }

  async unrouteAll(behavior: 'wait' | 'ignoreErrors' | 'default' = 'default'): Promise<void> {
    this.throwUnreportedError();
    const removed = this.routes;
    this.routes = [];
    if (behavior === 'ignoreErrors') {
      for (const route of removed) {
        route.ignoreErrors = true;
      }
    } else if (behavior === 'wait') {
      await Promise.allSettled(removed.flatMap((route) => [...route.running]));
    }
    await this.turnOffIfUnused();
  }

  /** The app is about to be launched, or replaced by another one. */
  async release(): Promise<void> {
    await this.inTurn(() => this.turnOff());
    this.bundleId = null;
  }

  async appLaunched(bundleId: string): Promise<void> {
    this.bundleId = bundleId;
    await this.inTurn(() => this.turnOn());
  }

  /** Runs an action that stops the app, which would otherwise count as losing it. */
  async whileStopping(bundleId: string, action: () => Promise<void>): Promise<void> {
    if (bundleId !== this.bundleId) {
      return action();
    }
    await this.release();
    try {
      await action();
    } catch (error) {
      // the app may still be running, such as when the device does not support the action
      await this.appLaunched(bundleId).catch((attachError) => {
        debug('%s is gone: %s', bundleId, attachError);
        this.bundleId = null;
      });
      throw error;
    }
  }

  /** Installing over the running app stops it, and the path does not tell which app it is. */
  async whileInstalling(action: () => Promise<void>): Promise<void> {
    if (!this.session) {
      return action();
    }
    this.isInstalling = true;
    try {
      await action();
    } finally {
      const front = await this.driver.getForegroundApp().catch(() => undefined);
      if (!this.session || front?.bundleId !== this.bundleId) {
        await this.release();
      }
      this.isInstalling = false;
    }
  }

  /** An app started by a URL is not attached to, so its requests would reach the real server unnoticed. */
  async assertNotWaitingForLaunch(): Promise<void> {
    await this.queue;
    // when the session was lost the test has failed already
    const hasNoApp = this.bundleId === null || this.bundleId === undefined;
    if (this.hasRoutes && !this.session && hasNoApp) {
      throw new Error(`device.openUrl(): ${this.notInterceptedMessage()}`);
    }
  }

  /** Turns interception off and forgets the routes. Never rejects: see throwUnreportedError(). */
  async close(): Promise<void> {
    if (this.requests.size > 0) {
      await Promise.race([Promise.allSettled(this.requests), sleep(HANDLER_GRACE_MS)]);
    }
    if (this.hasRoutes && this.attachError) {
      this.report(new Error(`device.route(): ${this.notInterceptedMessage()}`), this.connection);
    }
    this.routes = [];
    await this.inTurn(() => this.turnOff());
    this.bundleId = undefined;
    this.attachError = undefined;
    this.connection++;
  }

  throwUnreportedError(): void {
    const error = this.unreportedError;
    this.unreportedError = undefined;
    if (error) {
      throw error;
    }
  }

  private notInterceptedMessage(): string {
    const reason = this.attachError ? ` The app in front could not be intercepted: ${this.attachError.message}` : '';
    return `there are routes, but no running app they apply to. Launch it with device.launchApp().${reason}`;
  }

  private inTurn(action: () => Promise<void>): Promise<void> {
    const turn = this.queue.then(action);
    this.queue = turn.catch(() => {});
    return turn;
  }

  private async turnOn(): Promise<void> {
    if (!this.hasRoutes || this.session || this.bundleId === null) {
      return;
    }
    if (this.bundleId !== undefined) {
      await this.attach(this.bundleId);
      return;
    }
    try {
      const front = await this.driver.getForegroundApp();
      await this.attach(front.bundleId);
      this.bundleId = front.bundleId;
    } catch (error) {
      // often the home screen, before the test launches its app
      debug('the app in front cannot be intercepted, waiting for a launch: %s', error);
      this.attachError = toError(error);
      this.bundleId = null;
    }
  }

  private async attach(bundleId: string): Promise<void> {
    let session: NetworkSession | undefined;
    let isLost = false;
    const attached = this.driver.networkBridge!.attach(bundleId, {
      onRequestPaused: (paused) => this.track(attached.then((current) => this.handle(paused, current))),
      onClose: (error) => {
        isLost = true;
        if (session && this.session === session) {
          this.session = undefined;
        }
        if (this.isInstalling) {
          return;
        }
        this.report(
          new Error(`Network interception of ${bundleId} was lost, so its requests reach the real server: ${error.message}`, { cause: error }),
          this.connection,
        );
      },
    });
    session = await attached;
    if (!isLost) {
      this.session = session;
    }
    this.attachError = undefined;
  }

  private async turnOff(): Promise<void> {
    const session = this.session;
    this.session = undefined;
    this.requests.clear();
    await session?.close();
  }

  /** A request that is still being handled keeps interception on, or it would get the real response. */
  private async turnOffIfUnused(): Promise<void> {
    await this.inTurn(async () => {
      if (!this.hasRoutes && this.requests.size === 0) {
        await this.turnOff();
      }
    });
  }

  private track(handling: Promise<void>): void {
    this.requests.add(handling);
    void handling.then(() => {
      this.requests.delete(handling);
      if (!this.hasRoutes && this.session) {
        void this.turnOffIfUnused();
      }
    });
  }

  /** Never rejects. */
  private async handle(paused: PausedRequest, session: NetworkSession): Promise<void> {
    const connection = this.connection;
    const route = new Route(session, paused.id, new Request(paused));
    try {
      for (const registered of [...this.routes]) {
        if (!registered.matches(paused.url) || !this.routes.includes(registered)) {
          continue;
        }
        if (registered.willExpire()) {
          this.routes = this.routes.filter((other) => other !== registered);
        }
        const isHandled = await registered.run(route);
        if (isHandled) {
          return;
        }
      }
      await route._continueUnhandled();
    } catch (error) {
      this.report(toError(error), connection);
      await route._abortUnlessAnswered().catch((abortError) => debug('abort after an error failed: %s', abortError));
    }
  }

  private report(error: Error, connection: number): void {
    if (connection !== this.connection) {
      debug('an error after the end of the test: %s', error);
      return;
    }
    if (!reportSoftFailure(error)) {
      this.unreportedError ??= error;
    }
  }
}

function toError(error: unknown): Error {
  return error instanceof Error ? error : new Error(String(error));
}
