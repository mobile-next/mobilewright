import createDebug from 'debug';
import { readFile } from 'node:fs/promises';
import { extname } from 'node:path';
import { InterceptionUnavailableError, RequestCanceledError, type MobilewrightDriver, type NetworkSession, type PausedRequest } from '@mobilewright/protocol';
import { APIResponse, withLowerCaseNames } from './api-response.js';
import { reportSoftFailure } from './expect.js';
import { sleep } from './sleep.js';
import { globToRegExp, isURLPattern, type UrlPatternLike } from './url-match.js';

const debug = createDebug('mw:network');

// How long a test that is over waits for its route handlers, so that one that is about to throw still fails it
const HANDLER_GRACE_MS = 1_000;
// How long after device.installApp() a replaced app may take to be noticed as lost
const INSTALL_EFFECT_MS = 5_000;
// Playwright's default for route.fetch()
const FETCH_TIMEOUT_MS = 30_000;
// setTimeout() fires at once when it gets more
const MAX_TIMEOUT_MS = 2 ** 31 - 1;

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

/** Which requests a route handles: a glob, a RegExp, a URLPattern, or a function that gets the URL. */
export type RouteUrl = string | RegExp | UrlPatternLike | ((url: URL) => boolean);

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

export interface FetchOptions extends RequestOverrides {
  /** In milliseconds. Default: 30000. 0 waits without a limit. */
  timeout?: number;
  /**
   * A string or a Buffer is sent as it is, but a string that is not JSON becomes one when the content type is JSON.
   * Anything else but undefined is sent as JSON. Sets a missing `content-type`.
   */
  postData?: unknown;
}

export interface FulfillOptions {
  /** A response of `route.fetch()`, to answer with everything of it that the other options do not replace. */
  response?: APIResponse;
  /** Default: the status of `response`, or 200. */
  status?: number;
  /** Replaces all headers of `response`. The `content-length` is always calculated from the body. */
  headers?: Record<string, string>;
  /** Sets the `content-type` header. */
  contentType?: string;
  body?: string | Buffer;
  /** Responds with this value as JSON. Can't be combined with `body`. */
  json?: unknown;
  /** Responds with this file. The content type is inferred from its extension. */
  path?: string;
}

function isParsable(json: string): boolean {
  try {
    JSON.parse(json);
    return true;
  } catch {
    return false;
  }
}

/** A request the app made. */
export class Request {
  private overrides: { url?: string; method?: string; headers?: Record<string, string>; body?: Buffer } = {};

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
      throw new Error(`The body of ${this.method()} ${this.url()} is too large to read, or a stream of unknown length`);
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

  /** What the app asked for, whatever the handlers changed. @internal */
  get _originalMethod(): string {
    return this.paused.method;
  }

  /** The request with the changes of fetch(), which it does not get itself. @internal */
  _forFetch({ postData, ...overrides }: RequestOverrides): Request {
    const changed = new Request(this.paused);
    Object.assign(changed.overrides, this.overrides);
    changed._override(overrides);
    if (postData !== undefined) {
      changed.setFetchBody(postData);
    }
    return changed;
  }

  /** Playwright's route.fetch() treats `postData` unlike continue(), which ignores falsy values and sets no content type. */
  private setFetchBody(postData: unknown): void {
    const headers = this.headers();
    const contentType = headers['content-type'];
    const isText = typeof postData === 'string';
    const isJsonExpected = contentType?.split(';')[0].trim().toLowerCase() === 'application/json';
    const isJson = !Buffer.isBuffer(postData) && (!isText || (isJsonExpected && !isParsable(postData)));
    const body = isJson ? JSON.stringify(postData) : postData;
    // such as a function
    if (body === undefined) {
      throw new Error('route.fetch(): postData can be a string, a Buffer or a value with a JSON form');
    }
    this._override({ postData: body });
    if (contentType === undefined) {
      this.overrides.headers = { ...headers, 'content-type': isJson ? 'application/json' : 'application/octet-stream' };
    }
  }

  /** Returns a function that takes the changes back. @internal */
  _override({ url, method, headers, postData }: RequestOverrides): () => void {
    const before = this.overrides;
    // all of the changes or, when one of them throws, none
    const next = { ...before };
    if (url) {
      if (new URL(url).protocol !== new URL(this.paused.url).protocol) {
        throw new Error('New URL must have same protocol as overridden URL');
      }
      next.url = url;
    }
    if (method) {
      next.method = method;
    }
    if (headers) {
      next.headers = headers;
    }
    if (Buffer.isBuffer(postData)) {
      next.body = postData;
    } else if (typeof postData === 'string') {
      next.body = Buffer.from(postData, 'utf-8');
    } else if (postData) {
      next.body = Buffer.from(JSON.stringify(postData), 'utf-8');
    }
    this.overrides = next;
    return () => {
      this.overrides = before;
    };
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
  /** @internal */
  _isAnswered = false;
  private wasFetched = false;
  private readonly fetches = new Set<AbortController>();
  /** Set once the app has cancelled the request. Every later fetch() rejects with this very error. @internal */
  _cancellation: RequestCanceledError | undefined;
  private isHandlerRunning = false;
  private lastAnswer: Promise<void> | undefined;
  /** The route whose handler has the request, or had it last. @internal */
  _registered: RegisteredRoute | undefined;
  /** False while a handler, or an answer it left for later, is working on the request. @internal */
  _isIdle = true;
  /** Resolves the next time the route is idle. @internal */
  _idle!: Promise<void>;
  /** @internal */
  _setIdle!: () => void;

  /** @internal */
  constructor(
    /** @internal */
    readonly _session: NetworkSession,
    private readonly id: string,
    private readonly _request: Request,
  ) {
    this.setBusy();
  }

  private setBusy(): void {
    if (!this._isIdle) {
      return;
    }
    this._isIdle = false;
    this._idle = new Promise((resolve) => {
      this._setIdle = () => {
        this._isIdle = true;
        resolve();
      };
    });
  }

  request(): Request {
    return this._request;
  }

  /**
   * Let the app send the request to the server, optionally with changes, and return the response without
   * giving it to the app. The request still has to be answered, usually with `fulfill({ response })`.
   */
  fetch<T = any>(options: FetchOptions = {}): Promise<APIResponse<T>> {
    const response = this.fetchResponse<T>(options);
    // the handler may answer without waiting for it
    response.catch(() => {});
    return response;
  }

  private async fetchResponse<T>({ timeout = FETCH_TIMEOUT_MS, ...overrides }: FetchOptions): Promise<APIResponse<T>> {
    if (!this.finish) {
      throw new Error('Route is already handled! route.fetch() has to come before the answer, because the app sends the request');
    }
    const request = this._request._forFetch(overrides);
    const changes = request._changes();
    if (this._cancellation) {
      throw this._cancellation;
    }
    this.wasFetched = true;
    const controller = new AbortController();
    const { signal } = controller;
    const aborted = new Promise<never>((_, reject) => {
      signal.addEventListener('abort', () => reject(signal.reason), { once: true });
    });
    const isLimited = timeout > 0 && timeout <= MAX_TIMEOUT_MS;
    const timer = isLimited
      ? setTimeout(() => {
        controller.abort(new Error(`route.fetch(): Timeout ${timeout}ms exceeded while waiting for the response to ${request.method()} ${request.url()}`));
      }, timeout)
      : undefined;
    this.fetches.add(controller);
    try {
      const response = await Promise.race([this._session.fetch(this.id, changes, { signal }), aborted]);
      return new APIResponse<T>(response);
    } catch (error) {
      if (error instanceof RequestCanceledError) {
        this._cancellation ??= error;
        throw this._cancellation;
      }
      throw error;
    } finally {
      clearTimeout(timer);
      this.fetches.delete(controller);
    }
  }

  /** The app is about to be stopped, which ends its requests. @internal */
  _cancel(): void {
    this._cancellation ??= new RequestCanceledError('route.fetch(): the app was stopped or launched again, which cancelled the request');
    for (const controller of this.fetches) {
      controller.abort(this._cancellation);
    }
  }

  /** Answer with the given response. Unless it comes from `fetch()`, the request does not reach the server. */
  fulfill(options: FulfillOptions = {}): Promise<void> {
    return this.answer(async () => {
      const response = await toResponse(options, this._request._originalMethod);
      await this._session.fulfill(this.id, response);
    });
  }

  /** Send the request to the server, optionally with changes. Other handlers do not see it. */
  continue(options: RequestOverrides = {}): Promise<void> {
    return this.answer(async () => {
      const undo = this._request._override(options);
      try {
        await this._session.continue(this.id, this._request._changes());
      } catch (error) {
        // the next handler, or another answer, starts from what was there before
        undo();
        throw error;
      }
    });
  }

  /** Pass the request, optionally with changes, to the next matching handler, or to the server if there is none. */
  async fallback(options: RequestOverrides = {}): Promise<void> {
    const wasIdle = this._isIdle;
    const finish = this.takeFinish();
    try {
      this._request._override(options);
    } catch (error) {
      this.giveBack(finish, wasIdle);
      throw error;
    }
    // an answer that failed before this is replaced by it
    this.lastAnswer = undefined;
    finish(false);
  }

  /** Fail the request with a network error, such as 'connectionrefused' or 'timedout'. Default: 'failed'. */
  abort(errorCode = 'failed'): Promise<void> {
    return this.answer(async () => {
      if (!ERROR_CODES.has(errorCode)) {
        throw new Error(`Unknown error code: ${errorCode}`);
      }
      await this._session.abort(this.id, errorCode);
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
    if (this.finish) {
      this._setIdle();
    }
    return handled;
  }

  /**
   * After an error that is ignored: whether the request is done with. One that was fetched may have reached the
   * server, so it fails instead of being sent again.
   * @internal
   */
  async _failIfFetched(): Promise<boolean> {
    if (this.wasFetched) {
      await this._abortUnlessAnswered();
      return true;
    }
    return this._isAnswered;
  }

  /** @internal */
  async _continueUnhandled(): Promise<void> {
    await this._session.continue(this.id, this._request._changes());
    this._isAnswered = true;
  }

  /** Let the app go on after an error. @internal */
  async _abortUnlessAnswered(): Promise<void> {
    if (!this._isAnswered) {
      await this._session.abort(this.id, 'failed');
    }
  }

  private takeFinish(): (handled: boolean) => void {
    const finish = this.finish;
    if (!finish) {
      throw new Error('Route is already handled!');
    }
    this.finish = undefined;
    this.setBusy();
    return finish;
  }

  /** Not answered after all, so the test can still do something else. */
  private giveBack(finish: (handled: boolean) => void, wasIdle: boolean): void {
    this.finish = finish;
    if (wasIdle) {
      this._setIdle();
    }
  }

  private answer(send: () => Promise<void>): Promise<void> {
    const wasIdle = this._isIdle;
    let finish: (handled: boolean) => void;
    try {
      finish = this.takeFinish();
    } catch (error) {
      return Promise.reject(error);
    }
    const sent = send().then(
      () => {
        this._isAnswered = true;
        finish(true);
      },
      (error) => {
        this.giveBack(finish, wasIdle);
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

async function toResponse(options: FulfillOptions, requestMethod: string): Promise<Parameters<NetworkSession['fulfill']>[1]> {
  const { response, contentType, json, path } = options;
  if (json !== undefined && options.body !== undefined) {
    throw new Error('Can specify either body or json parameters');
  }
  const status = options.status ?? response?.status() ?? 200;
  const fetchedHeaders = response?.headers() ?? {};
  const headers = withLowerCaseNames(options.headers ?? fetchedHeaders);
  // the fetched body may still be compressed, and so may a Buffer or file the test gives, but no text
  const isText = json !== undefined || typeof options.body === 'string';
  let encoding = options.headers && !isText ? headers['content-encoding'] : undefined;
  const isFetchedBody = !path && json === undefined && options.body === undefined;
  let body = options.body;
  if (path) {
    body = await readFile(path);
    headers['content-type'] = CONTENT_TYPES[extname(path).toLowerCase()] ?? 'application/octet-stream';
  } else if (json !== undefined) {
    body = JSON.stringify(json);
    headers['content-type'] = 'application/json';
  } else if (isFetchedBody && response) {
    body = await response.body();
    encoding = fetchedHeaders['content-encoding'];
  }
  delete headers['content-encoding'];
  if (encoding !== undefined) {
    headers['content-encoding'] = encoding;
  }
  if (contentType) {
    headers['content-type'] = contentType;
  }
  const bytes = typeof body === 'string' ? Buffer.from(body, 'utf-8') : body;
  // the body is sent in one piece
  delete headers['transfer-encoding'];
  const isHead = requestMethod.toUpperCase() === 'HEAD';
  if (isHead || status === 204 || status === 304) {
    // there is no body, but except for 204 the length may tell how long it would be
    if (status === 204) {
      delete headers['content-length'];
    } else if (bytes && (bytes.length > 0 || !isFetchedBody)) {
      headers['content-length'] = String(bytes.length);
    }
    return { status, headers };
  }
  if (bytes && bytes.length > 0) {
    headers['content-length'] = String(bytes.length);
  } else {
    delete headers['content-length'];
    delete headers['content-encoding'];
  }
  return { status, headers, ...(bytes && { body: bytes }) };
}

/** One call of device.route(). */
class RegisteredRoute {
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
    } else if (typeof url !== 'function' && !isURLPattern(url)) {
      throw new Error('url parameter should be string, RegExp, URLPattern or function');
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
    if (isURLPattern(this.url)) {
      return URL.canParse(requestUrl) && this.url.test(new URL(requestUrl).href);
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
    route._registered = this;
    try {
      return await route._run(this.handler);
    } catch (error) {
      if (this.ignoreErrors) {
        return route._failIfFetched();
      }
      throw error;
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
  /** Requests without an answer yet, also those of an app that was stopped since: their handlers may still run. */
  private readonly pending = new Set<Route>();
  /** Turning interception on and off happens in turns. */
  private queue: Promise<unknown> = Promise.resolve();
  /** Why routes have no app to apply to and wait for a launch. Fails the test if there is none. */
  private waitReason: string | undefined;
  /** The app that could not be stopped, and the `waitReason` that came from it. */
  private failedStop: { bundleId: string; reason: string } | undefined;
  /** An error no test runner took, for the next call that can throw it. */
  private unreportedError: Error | undefined;
  /** Errors of sessions that were lost, which their unanswered requests fail with too. */
  private readonly losses = new WeakSet<Error>();
  /** Until when a loss of interception is taken for the result of device.installApp(). */
  private installEffectUntil = 0;
  /** Counts connections, because a handler may outlive the test it belongs to. */
  connection = 0;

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
      // a route that expired, or was removed before, may still have a running handler
      const running = this.runningRequests().map((request) => request._registered!);
      for (const route of [...removed, ...running]) {
        route.ignoreErrors = true;
      }
    } else if (behavior === 'wait') {
      await this.waitForHandlers();
    }
    await this.turnOffIfUnused();
  }

  /** The app is about to be launched, or replaced by another one. */
  async release(): Promise<void> {
    await this.inTurn(() => {
      for (const request of this.pending) {
        if (request._session === this.session) {
          request._cancel();
        }
      }
      return this.turnOff();
    });
    this.bundleId = null;
  }

  async appLaunched(bundleId: string): Promise<void> {
    this.bundleId = bundleId;
    // this is the launch the routes were waiting for
    this.waitReason = undefined;
    this.installEffectUntil = 0;
    await this.inTurn(() => this.turnOn());
  }

  /**
   * The app may be running all the same, or come to the front later. Its requests would reach the real server
   * unnoticed, so the routes wait for a launch that works. `connection` is the one the launch began in.
   */
  launchFailed(bundleId: string, error: unknown, connection: number): void {
    // a launch that outlived its test, or was overtaken by another one
    if (connection !== this.connection || this.bundleId !== null) {
      return;
    }
    if (this.hasRoutes) {
      this.waitReason = `Launching ${bundleId} failed: ${toError(error).message}`;
    } else {
      // a later route() takes the app in front
      this.bundleId = undefined;
    }
  }

  /** Runs an action that stops the app, which would otherwise count as losing it. */
  async whileStopping(bundleId: string, action: () => Promise<void>): Promise<void> {
    if (bundleId !== this.bundleId) {
      const { failedStop } = this;
      await action();
      // stopping it failed before, and now it is stopped after all
      if (failedStop && failedStop === this.failedStop && failedStop.bundleId === bundleId && failedStop.reason === this.waitReason) {
        this.waitReason = undefined;
      }
      return;
    }
    await this.release();
    try {
      await action();
    } catch (error) {
      // the app may still be running, such as when the device does not support the action
      await this.appLaunched(bundleId).catch((attachError) => {
        debug('%s is gone: %s', bundleId, attachError);
        this.bundleId = null;
        this.waitReason = `${bundleId} could not be intercepted again after stopping it failed: ${toError(attachError).message}`;
        this.failedStop = { bundleId, reason: this.waitReason };
      });
      throw error;
    }
  }

  /**
   * Installing over the running app stops it, and the path does not tell which app it is. So interception
   * stays on, and when it is lost, the routes wait for the next launch.
   */
  async whileInstalling(action: () => Promise<void>): Promise<void> {
    this.installEffectUntil = Infinity;
    try {
      await action();
    } finally {
      this.installEffectUntil = Date.now() + INSTALL_EFFECT_MS;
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
    if (this.runningRequests().length > 0) {
      await Promise.race([this.waitForHandlers(), sleep(HANDLER_GRACE_MS)]);
    }
    this.routes = [];
    await this.inTurn(() => this.turnOff());
    if (this.waitReason) {
      this.report(new Error(`device.route(): ${this.notInterceptedMessage()}`), this.connection);
    }
    this.bundleId = undefined;
    this.waitReason = undefined;
    this.pending.clear();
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
    const reason = this.waitReason ? ` ${this.waitReason}` : '';
    return `routes need a running app to apply to. Launch it with device.launchApp().${reason}`;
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
      // not when it was lost again already
      if (this.session) {
        this.bundleId = front.bundleId;
      }
    } catch (error) {
      if (error instanceof InterceptionUnavailableError) {
        throw error;
      }
      // often the home screen, before the test launches its app
      debug('the app in front cannot be intercepted, waiting for a launch: %s', error);
      this.waitReason = `The app in front could not be intercepted: ${toError(error).message}`;
      this.bundleId = null;
    }
  }

  private async attach(bundleId: string): Promise<void> {
    let session: NetworkSession | undefined;
    let isLost = false;
    const attached = this.driver.networkBridge!.attach(bundleId, {
      onRequestPaused: (paused) => {
        if (session) {
          // right away, so that close() knows about it
          void this.handle(paused, session);
        } else {
          void attached.then((current) => this.handle(paused, current));
        }
      },
      onSessionLost: (cause) => {
        isLost = true;
        this.losses.add(cause);
        if (session && this.session === session) {
          this.session = undefined;
        }
        if (Date.now() < this.installEffectUntil) {
          this.bundleId = null;
          this.waitReason = `device.installApp() ended the interception of ${bundleId}, probably because it replaced the app: ${cause.message}`;
          return;
        }
        const error = new Error(`Network interception of ${bundleId} was lost, so its requests reach the real server: ${cause.message}`, { cause });
        this.report(error, this.connection);
      },
    });
    session = await attached;
    if (isLost) {
      return;
    }
    this.session = session;
    this.waitReason = undefined;
  }

  private async turnOff(): Promise<void> {
    const session = this.session;
    this.session = undefined;
    try {
      await session?.close();
    } catch (error) {
      // the app stays intercepted for a while, and no other session can start on the device
      this.report(new Error(`Network interception could not be turned off: ${toError(error).message}`, { cause: error }), this.connection);
    }
  }

  /** A request that is still being handled keeps interception on, or it would get the real response. */
  private async turnOffIfUnused(): Promise<void> {
    await this.inTurn(async () => {
      const isUsed = this.hasRoutes || [...this.pending].some((request) => request._session === this.session);
      if (!isUsed) {
        await this.turnOff();
      }
    });
  }

  private runningRequests(): Route[] {
    return [...this.pending].filter((request) => request._registered && !request._isIdle);
  }

  private async waitForHandlers(): Promise<void> {
    for (let running = this.runningRequests(); running.length > 0; running = this.runningRequests()) {
      await Promise.all(running.map((request) => request._idle));
    }
  }

  /** Never rejects. */
  private async handle(paused: PausedRequest, session: NetworkSession): Promise<void> {
    const connection = this.connection;
    const route = new Route(session, paused.id, new Request(paused));
    this.pending.add(route);
    try {
      await this.passToHandlers(route, paused.url);
    } catch (error) {
      if (error !== undefined && error === route._cancellation) {
        debug('the app cancelled %s: %s', paused.url, error);
      } else {
        this.report(toError(error), connection);
      }
      await route._abortUnlessAnswered().catch((abortError) => debug('abort after an error failed: %s', abortError));
    }
    this.pending.delete(route);
    route._setIdle();
    if (!this.hasRoutes && this.session) {
      void this.turnOffIfUnused();
    }
  }

  private async passToHandlers(route: Route, url: string): Promise<void> {
    for (const registered of [...this.routes]) {
      if (!registered.matches(url) || !this.routes.includes(registered)) {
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
  }

  private report(error: Error, connection: number): void {
    if (this.losses.has(error)) {
      // reported when the session was lost
      return;
    }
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
