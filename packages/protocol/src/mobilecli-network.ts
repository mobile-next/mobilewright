import { randomUUID } from 'node:crypto';
import { InterceptionUnavailableError, RequestCanceledError, type NetworkBridge, type NetworkSession, type PausedRequest } from './driver.js';
import type { MobilecliRpcCall, WebViewLogger } from './mobilecli-webview.js';

type Callbacks = Parameters<NetworkBridge['attach']>[1];

/** One paused request as returned by device.network.poll */
interface MobilecliPausedEvent {
  type: 'paused';
  requestId: string;
  method: string;
  url: string;
  headers?: Record<string, string>;
  body?: string | null;
  bodyTruncated?: boolean;
}

/** How a device.network.fetch ended: with a response or an error */
interface MobilecliFetchedEvent {
  type: 'fetched';
  requestId: string;
  fetchId: string;
  url?: string;
  status?: number;
  statusText?: string;
  headers?: Record<string, string>;
  body?: string | null;
  error?: string;
  /** With `error`: the app cancelled the request */
  canceled?: boolean;
}

type FetchedResponse = Awaited<ReturnType<NetworkSession['fetch']>>;

/** A fetch whose event has not come yet */
interface PendingFetch {
  requestId: string;
  /** mobilecli replied that it runs */
  isAccepted: boolean;
  resolve: (response: FetchedResponse) => void;
  reject: (error: Error) => void;
}

interface MobilecliPollResponse {
  events: Array<MobilecliPausedEvent | MobilecliFetchedEvent>;
  cursor: number;
}

// mobilecli may take up to 90 s to load its agent into the app
const ENABLE_TIMEOUT_MS = 95_000;
const POLL_WAIT_MS = 20_000;
const POLL_TIMEOUT_MS = 30_000;
const CALL_TIMEOUT_MS = 20_000;
// mobilecli ends a session that nobody polls for this long, and gives up on a request
// that nobody answers for this long: it lets the request continue, or fails it when it
// was fetched before. Retrying after that is pointless.
const MOBILECLI_PATIENCE_MS = 60_000;
const RETRY_DELAY_MS = 100;
// How long close() waits for answers that are still being sent, and then for the last poll to return
const CLOSE_GRACE_MS = 5_000;
// How long close() keeps trying to turn interception off. mobilecli itself may need 10 s
// when the app does not respond.
const DISABLE_PATIENCE_MS = 25_000;
// Requests to remember, to skip one that is delivered again. mobilecli remembers as many.
const MAX_DELIVERED = 10_000;
// mobilecli refuses more than 4 calls at once on a connection. One is the poll, and one
// has to stay free for taps and screen reads.
const MAX_ANSWERS_IN_FLIGHT = 2;
const MAX_BODY_BYTES = 4 * 1024 * 1024;
// The Android agent refuses longer messages, and mobilecli applies the limit on iOS too
const MAX_MESSAGE_BYTES = 6 * 1024 * 1024;

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

/** Waits for the promise, but no longer than `ms`. The promise must not reject. */
async function waitAtMost(promise: Promise<unknown>, ms: number): Promise<void> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const timeout = new Promise<void>((resolve) => { timer = setTimeout(resolve, ms); });
  await Promise.race([promise, timeout]);
  clearTimeout(timer);
}

function toError(error: unknown): Error {
  return error instanceof Error ? error : new Error(String(error));
}

/** Whether mobilecli replied with an error. Otherwise the call or its reply was lost on the way. */
function isReply(error: Error): boolean {
  return typeof (error as { code?: unknown }).code === 'number';
}

function isSessionOver(error: Error): boolean {
  return isReply(error) && error.message.startsWith('network session ');
}

function isWorthRetrying(error: Error): boolean {
  return !isReply(error) || error.message.includes('too many concurrent requests');
}

/** mobilecli passes on the error of its agent when the app cancels the request while it is being answered. */
function isNotPaused(error: Error): boolean {
  return isReply(error) && /^(agent error -?\d+: )?request is not paused/.test(error.message);
}

/** Not the same as an agent that lacks a method, which was left in the app by an older mobilecli. */
function isMethodNotFound(error: Error): boolean {
  return (error as { code?: unknown }).code === -32601 || error.message.startsWith('method not found: device.network.');
}

function assertFits(action: string, params: Record<string, unknown>, body: Buffer | undefined): void {
  if (body && body.length > MAX_BODY_BYTES) {
    throw new Error(`route.${action}(): the body is ${body.length} bytes, the limit is ${MAX_BODY_BYTES}`);
  }
  // what mobilecli sends to the app
  const message = JSON.stringify({ jsonrpc: '2.0', id: '1', method: `network.${action}`, params });
  const size = Buffer.byteLength(message);
  if (size > MAX_MESSAGE_BYTES) {
    throw new Error(`route.${action}(): the headers and body are ${size} bytes once encoded, the limit is ${MAX_MESSAGE_BYTES}`);
  }
}

function fetchClosedError(): Error {
  return new Error(
    'route.fetch(): network interception was turned off, because the test ended. ' +
    'To ignore the requests that are still running, call `await device.unrouteAll({ behavior: \'ignoreErrors\' })` before that.',
  );
}

class MobilecliNetworkSession implements NetworkSession {
  /** Since when each of the last requests waits for its answer, by id, oldest first. */
  private readonly delivered = new Map<string, { waitingSince: number; wasFetched: boolean }>();
  /** By fetchId. A fetch leaves when its event comes, or when no event is expected anymore. */
  private readonly fetches = new Map<string, PendingFetch>();
  private readonly answers = new Set<Promise<boolean>>();
  private answersInFlight = 0;
  private readonly waitingAnswers: Array<() => void> = [];
  private abandonAnswers!: (error: Error) => void;
  /** Rejects when close() gives up on the answers that are still being sent. */
  private readonly abandoned = new Promise<never>((_, reject) => { this.abandonAnswers = reject; });
  private closing: Promise<void> | undefined;
  private ended = false;
  private lossError: Error | undefined;
  private readonly polling: Promise<void>;

  constructor(
    private readonly call: MobilecliRpcCall,
    private readonly sessionId: string,
    private readonly callbacks: Callbacks,
    private readonly log: WebViewLogger,
  ) {
    this.abandoned.catch(() => {});
    this.polling = this.poll();
  }

  async fulfill(requestId: string, response: { status: number; headers?: Record<string, string>; body?: Buffer }): Promise<void> {
    const { body, ...rest } = response;
    await this.answer('fulfill', requestId, rest, body);
  }

  async continue(requestId: string, overrides: { url?: string; method?: string; headers?: Record<string, string>; body?: Buffer } = {}): Promise<void> {
    const { body, ...rest } = overrides;
    await this.answer('continue', requestId, rest, body);
  }

  async abort(requestId: string, errorCode?: string): Promise<void> {
    await this.answer('abort', requestId, { ...(errorCode !== undefined && { errorCode }) });
  }

  fetch(requestId: string, overrides: Parameters<NetworkSession['fetch']>[1] = {}, { signal }: { signal?: AbortSignal } = {}): Promise<FetchedResponse> {
    const fetchId = randomUUID();
    let onAbort = (): void => {};
    const fetched = new Promise<FetchedResponse>((resolve, reject) => {
      if (signal?.aborted) {
        reject(signal.reason);
        return;
      }
      onAbort = () => reject(signal?.reason);
      signal?.addEventListener('abort', onAbort);
      // before the call, because the event can be here before the reply
      this.fetches.set(fetchId, { requestId, isAccepted: false, resolve, reject });
      this.sendFetch(requestId, fetchId, overrides, signal).catch((error) => {
        this.fetches.delete(fetchId);
        reject(toError(error));
      });
    });
    // also handles the error, because the caller may not be interested anymore
    const removeListener = (): void => signal?.removeEventListener('abort', onAbort);
    fetched.then(removeListener, removeListener);
    return fetched;
  }

  close(): Promise<void> {
    this.closing ??= this.disable();
    return this.closing;
  }

  private async disable(): Promise<void> {
    if (this.fetches.size > 0) {
      this.rejectFetches(fetchClosedError());
      // the handlers may still answer now that they have no response
      await sleep(0);
    }
    // an answer that has not arrived when interception goes off is replaced by the real response
    await waitAtMost(Promise.allSettled(this.answers), CLOSE_GRACE_MS);
    const isLost = this.ended;
    this.ended = true;
    if (this.answers.size > 0) {
      this.abandonAnswers(this.lossError ?? new Error('An answer was not delivered before network interception was turned off, so the app may have got the real response'));
      // the handlers that gave the answers have to fail before close() is done, while their test is still running
      await sleep(0);
    }
    if (isLost) {
      return;
    }
    const firstTry = Date.now();
    while (true) {
      try {
        await this.call('device.network.disable', { sessionId: this.sessionId }, CALL_TIMEOUT_MS);
        break;
      } catch (cause) {
        const error = toError(cause);
        if (!isWorthRetrying(error) || Date.now() - firstTry >= DISABLE_PATIENCE_MS) {
          throw error;
        }
        this.log('network: disable failed, trying again: %s', error.message);
        await sleep(RETRY_DELAY_MS);
      }
    }
    // this also ends the poll that is waiting in mobilecli
    await waitAtMost(this.polling, CLOSE_GRACE_MS);
  }

  /** Interception was lost: nobody asked for it to end. */
  private lose(error: Error): void {
    if (this.ended) {
      return;
    }
    this.ended = true;
    this.lossError = error;
    this.log('network: session lost: %s', error.message);
    this.callbacks.onSessionLost(error);
    this.rejectFetches(error);
  }

  /** Rejects the fetches of one request, or all of them. */
  private rejectFetches(error: Error, requestId?: string): void {
    for (const [fetchId, fetch] of this.fetches) {
      if (requestId === undefined || fetch.requestId === requestId) {
        this.fetches.delete(fetchId);
        fetch.reject(error);
      }
    }
  }

  private otherFetches(requestId: string, fetchId?: string): PendingFetch[] {
    return [...this.fetches].filter(([id, fetch]) => fetch.requestId === requestId && id !== fetchId).map(([, fetch]) => fetch);
  }

  private async poll(): Promise<void> {
    let cursor: number | undefined;
    let lastReply = Date.now();
    while (!this.ended) {
      try {
        const page = await this.call<MobilecliPollResponse>('device.network.poll', {
          sessionId: this.sessionId,
          timeout: POLL_WAIT_MS,
          ...(cursor !== undefined && { cursor }),
        }, POLL_TIMEOUT_MS);
        lastReply = Date.now();
        cursor = page.cursor;
        this.deliver(page.events);
      } catch (cause) {
        const error = toError(cause);
        const givenUp = Date.now() - lastReply > MOBILECLI_PATIENCE_MS;
        if (isSessionOver(error) || !isWorthRetrying(error) || givenUp) {
          this.lose(error);
          return;
        }
        // the reply may be lost with events in it, and the same cursor returns them again
        this.log('network: poll failed, trying again: %s', error.message);
        await sleep(RETRY_DELAY_MS);
      }
    }
  }

  private deliver(events: MobilecliPollResponse['events']): void {
    for (const event of events) {
      if (event.type === 'fetched') {
        this.deliverFetched(event);
        continue;
      }
      if (this.closing || event.type !== 'paused' || this.delivered.has(event.requestId)) {
        continue;
      }
      this.delivered.set(event.requestId, { waitingSince: Date.now(), wasFetched: false });
      if (this.delivered.size > MAX_DELIVERED) {
        const [oldest] = this.delivered.keys();
        this.delivered.delete(oldest);
      }
      const request: PausedRequest = {
        id: event.requestId,
        url: event.url,
        method: event.method,
        headers: event.headers ?? {},
        body: typeof event.body === 'string' ? Buffer.from(event.body, 'base64') : null,
        ...(event.bodyTruncated && { bodyTruncated: true }),
      };
      this.callbacks.onRequestPaused(request);
    }
  }

  private deliverFetched(event: MobilecliFetchedEvent): void {
    if (this.delivered.has(event.requestId)) {
      this.delivered.set(event.requestId, { waitingSince: Date.now(), wasFetched: true });
    }
    const fetch = this.fetches.get(event.fetchId);
    this.fetches.delete(event.fetchId);
    if (event.error !== undefined) {
      const message = `route.fetch(): ${event.error}`;
      fetch?.reject(event.canceled ? new RequestCanceledError(message) : new Error(message));
      return;
    }
    fetch?.resolve({
      url: event.url ?? '',
      status: event.status ?? 0,
      statusText: event.statusText ?? '',
      headers: event.headers ?? {},
      body: Buffer.from(event.body ?? '', 'base64'),
    });
  }

  private async sendFetch(
    requestId: string,
    fetchId: string,
    overrides: NonNullable<Parameters<NetworkSession['fetch']>[1]>,
    signal: AbortSignal | undefined,
  ): Promise<void> {
    const { body, ...rest } = overrides;
    const params = { requestId, fetchId, ...rest, ...(body && { body: body.toString('base64') }) };
    assertFits('fetch', params, body);
    if (this.closing || this.ended) {
      throw this.lossError ?? fetchClosedError();
    }
    try {
      const isNeeded = (): boolean => this.fetches.has(fetchId) && !signal?.aborted;
      const isAccepted = await this.send('fetch', requestId, { sessionId: this.sessionId, ...params }, isNeeded);
      const fetch = this.fetches.get(fetchId);
      if (isAccepted && fetch) {
        fetch.isAccepted = true;
      } else {
        // no event will come, or it is here already
        this.fetches.delete(fetchId);
      }
    } catch (cause) {
      const error = toError(cause);
      if (isMethodNotFound(error)) {
        throw new Error('route.fetch() needs a newer mobilecli', { cause });
      }
      if (isReply(error) && error !== this.lossError && this.otherFetches(requestId, fetchId).length > 0) {
        throw new Error(`route.fetch(): another fetch of this request has not ended yet, also when it timed out here. Wait for it, or answer the request: ${error.message}`, { cause });
      }
      throw error;
    }
  }

  private async answer(action: string, requestId: string, fields: Record<string, unknown>, body?: Buffer): Promise<void> {
    const params = { requestId, ...fields, ...(body && { body: body.toString('base64') }) };
    assertFits(action, params, body);
    if (this.ended && !this.lossError) {
      // close() let the request continue before there was an answer
      return;
    }
    const sent = this.send(action, requestId, { sessionId: this.sessionId, ...params });
    this.answers.add(sent);
    try {
      await Promise.race([sent, this.abandoned]);
      // mobilecli drops their results
      this.rejectFetches(new Error(`route.fetch(): the request was answered with route.${action}() before the response came`), requestId);
    } finally {
      this.answers.delete(sent);
    }
  }

  /** Repeats the call until there is a reply, or `isNeeded` returns false. Returns whether mobilecli accepted it. */
  private async send(action: string, requestId: string, params: Record<string, unknown>, isNeeded = (): boolean => true): Promise<boolean> {
    await this.acquireSlot();
    try {
      const firstTry = Date.now();
      while (!this.ended && isNeeded()) {
        try {
          await this.call(`device.network.${action}`, params, CALL_TIMEOUT_MS);
          return true;
        } catch (cause) {
          const error = toError(cause);
          if (isSessionOver(error)) {
            // nothing to report when it was close() that ended the session
            this.lose(error);
            break;
          }
          if (isNotPaused(error)) {
            const fetchId = params['fetchId'] as string | undefined;
            if (!this.otherFetches(requestId, fetchId).some((fetch) => fetch.isAccepted)) {
              this.assertNotLate(action, requestId);
            }
            // the app cancelled the request
            if (fetchId) {
              throw new RequestCanceledError('route.fetch(): the app cancelled the request');
            }
            return false;
          }
          if (!isWorthRetrying(error) || Date.now() - firstTry > MOBILECLI_PATIENCE_MS) {
            throw error;
          }
          // mobilecli may have applied it. repeating the same answer is safe
          this.log('network: %s failed, trying again: %s', action, error.message);
          await sleep(RETRY_DELAY_MS);
        }
      }
      if (this.lossError) {
        throw this.lossError;
      }
      return false;
    } finally {
      this.releaseSlot();
    }
  }

  /** Only while no fetch is running, because mobilecli does not count that time. */
  private assertNotLate(action: string, requestId: string): void {
    const request = this.delivered.get(requestId);
    const waited = Date.now() - (request?.waitingSince ?? Date.now());
    if (request && waited >= MOBILECLI_PATIENCE_MS) {
      const start = request.wasFetched ? 'the last route.fetch() of the request' : 'the request';
      const outcome = request.wasFetched ? 'failed with a network error' : 'went to the real server';
      throw new Error(`route.${action}() came ${Math.round(waited / 1000)} s after ${start}, which ${outcome} after ${MOBILECLI_PATIENCE_MS / 1000} s`);
    }
  }

  private async acquireSlot(): Promise<void> {
    if (this.answersInFlight < MAX_ANSWERS_IN_FLIGHT) {
      this.answersInFlight++;
      return;
    }
    await new Promise<void>((resolve) => this.waitingAnswers.push(resolve));
  }

  private releaseSlot(): void {
    const next = this.waitingAnswers.shift();
    if (next) {
      next();
    } else {
      this.answersInFlight--;
    }
  }
}

/**
 * A NetworkBridge over mobilecli's device.network.* RPCs. Shared by every driver that
 * talks to a mobilecli agent, locally or on a cloud device. mobilecli has no way to push
 * events over these RPCs, so a session polls for them.
 */
export function mobilecliNetworkBridge(call: MobilecliRpcCall, log: WebViewLogger = () => {}): NetworkBridge {
  return {
    attach: async (bundleId, callbacks): Promise<NetworkSession> => {
      try {
        const { sessionId } = await call<{ sessionId: string }>('device.network.enable', { bundleId }, ENABLE_TIMEOUT_MS);
        log('network: intercepting %s', bundleId);
        return new MobilecliNetworkSession(call, sessionId, callbacks, log);
      } catch (cause) {
        const error = toError(cause);
        if (isMethodNotFound(error)) {
          throw new InterceptionUnavailableError('Network interception needs a newer mobilecli, and is not supported yet on Mobile Next cloud devices', { cause: error });
        }
        if (error.message.startsWith('a network listener is already running')) {
          throw new InterceptionUnavailableError(error.message, { cause: error });
        }
        throw error;
      }
    },
  };
}
