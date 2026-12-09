import type { ElementState, Locator, StepFn } from './locator.js';
import { LocatorError } from './locator.js';
import { Page } from './page.js';
import { Screen } from './screen.js';
import { WebLocator } from './web-locator.js';
import { retryUntil } from './poll.js';
import { sleep } from './sleep.js';
import { filterStack, runStep } from './stackTrace.js';
import { textValue, type FrameExpectParams } from './web-expect-matcher.js';
import { encodePng, type RgbaImage } from './png.js';
import {
  assertSnapshotName,
  captureStableFrame,
  compareWithSnapshot,
  maskedPixels,
  resolveMasks,
  type ScreenshotComparisonOptions,
  type ScreenshotMask,
} from './screenshot-snapshot.js';

const DEFAULT_TIMEOUT = 5_000;
// Playwright's expect.poll default backoff; the last interval repeats.
const DEFAULT_POLL_INTERVALS = [100, 250, 500, 1000];

export interface ExpectOptions {
  timeout?: number;
}

/** Options for the text matchers (toHaveText / toContainText). */
export interface ExpectTextOptions extends ExpectOptions {
  /** Compare case-insensitively (Playwright's `ignoreCase`). */
  ignoreCase?: boolean;
}

/** Options for toHaveScreenshot(). `timeout` is how long the screen may take to stop changing. */
export interface ToHaveScreenshotOptions extends ExpectOptions, ScreenshotComparisonOptions {}

/** Options for expect(screen).toHaveScreenshot(). */
export interface ScreenToHaveScreenshotOptions extends ToHaveScreenshotOptions {
  /** Locators and rectangles (in screen coordinates) to cover before comparing, such as the status bar. */
  mask?: ScreenshotMask[];
}

// Playwright's whitespace normalization for text matchers: trim, drop
// zero-width spaces, collapse any whitespace run into a single space.
function normalizeWhiteSpace(text: string): string {
  return text.trim().replace(/\u200b/g, '').replace(/\s+/g, ' ');
}

// Build the "does the received text match?" predicate for toHaveText /
// toContainText with Playwright's semantics: whitespace-normalized on both
// sides, RegExp or string, optional ignoreCase, substring for toContainText.
function textMatcher(
  expected: string | RegExp,
  opts: { ignoreCase?: boolean; substring: boolean },
): (received: string) => boolean {
  if (expected instanceof RegExp) {
    const flags = opts.ignoreCase && !expected.flags.includes('i') ? `${expected.flags}i` : expected.flags;
    const pattern = new RegExp(expected.source, flags);
    return (received) => {
      pattern.lastIndex = 0;
      return pattern.test(normalizeWhiteSpace(received));
    };
  }
  const fold = (text: string): string => (opts.ignoreCase ? text.toLowerCase() : text);
  const wanted = fold(normalizeWhiteSpace(expected));
  return (received) => {
    const got = fold(normalizeWhiteSpace(received));
    return opts.substring ? got.includes(wanted) : got === wanted;
  };
}

// Playwright accepts either a bare string or `{ message }` as expect()'s second
// argument. Its object form also carries `timeout`, which we do not support yet.
export type ExpectMessage = string | { message?: string };

// Carries the custom message and soft flag from the expect() Proxies down to
// wrapAssertion, so both show up in the reporter step title (as Playwright does).
interface StepCarrier {
  _message?: string;
  _soft?: boolean;
}

// Called with the ExpectError of a failed expect.soft() assertion. The test runner
// installs a handler that records the failure and lets the test continue; without
// a runner, soft failures throw like hard ones.
export type SoftFailureHandler = (error: ExpectError) => void;

// module-level hook, only one runner per process
let softFailureHandler: SoftFailureHandler = (error) => { throw error; };

export function setSoftFailureHandler(handler: SoftFailureHandler): void {
  softFailureHandler = handler;
}

// ValueAssertions (plain values, e.g. expect(42).toBe(42)) has no locator/page to
// source a _stepFn from, unlike LocatorAssertions/PageAssertions/WebLocatorAssertions.
// Mirrors softFailureHandler: the test runner installs this once per worker so plain
// value matchers report a reporter step too, same as Playwright's own expect() does.
let defaultStepFn: StepFn | null = null;

export function setDefaultStepFn(fn: StepFn | null): void {
  defaultStepFn = fn;
}

/**
 * Playwright-style expect for mobile locators, web locators, pages, and plain values.
 *
 * Usage:
 *   expect(locator).toBeVisible()
 *   expect(page).toHaveURL(/dashboard/)
 *   expect(screen).toHaveScreenshot('order.png')
 *   expect(webLocator).toHaveText('Hello')
 *   expect(42).toBe(42)
 *   expect(locator, 'checkout button should appear').toBeVisible()
 *   expect.soft(locator).toBeVisible()   // records the failure, test keeps running
 *   await expect(promise).rejects.toThrow('timed out')
 *   await expect.poll(() => device.getOrientation()).toBe('landscape')
 */
export function expect(actual: Page, message?: ExpectMessage): PageAssertions;
export function expect(actual: Screen, message?: ExpectMessage): ScreenAssertions;
export function expect(actual: WebLocator, message?: ExpectMessage): WebLocatorAssertions;
export function expect(actual: Locator, message?: ExpectMessage): LocatorAssertions;
export function expect<T>(actual: T, message?: ExpectMessage): ValueAssertions<T>;
export function expect(actual: unknown, message?: ExpectMessage): any {
  const assertions = createAssertions(actual);
  const resolved = typeof message === 'string' ? message : message?.message;
  if (resolved === undefined) {
    return assertions;
  }
  return withMessage(assertions, resolved);
}

function soft(actual: Page, message?: ExpectMessage): PageAssertions;
function soft(actual: Screen, message?: ExpectMessage): ScreenAssertions;
function soft(actual: WebLocator, message?: ExpectMessage): WebLocatorAssertions;
function soft(actual: Locator, message?: ExpectMessage): LocatorAssertions;
function soft<T>(actual: T, message?: ExpectMessage): ValueAssertions<T>;
function soft(actual: unknown, message?: ExpectMessage): any {
  return withSoft(expect(actual as Page, message));
}

function withSoft<T extends object>(assertions: T): T {
  (assertions as StepCarrier)._soft = true;
  return interceptErrors(assertions, swallowSoftFailure, withSoft);
}

function swallowSoftFailure(error: unknown): unknown {
  if (error instanceof ExpectError) {
    softFailureHandler(error);
    return undefined;
  }
  return error;
}


export interface PollOptions {
  /** How long to keep polling, in ms; 0 polls with no time limit. Default: 5000. */
  timeout?: number;
  /** Wait between attempts, in ms; the last value repeats. Default: [100, 250, 500, 1000]. */
  intervals?: number[];
  /** Custom message, used as the step title and as a prefix of the failure. */
  message?: string;
}

/**
 * Call `fn` until the matcher passes, like Playwright's expect.poll().
 *   await expect.poll(async () => (await device.getForegroundApp()).bundleId).not.toBe(bundleId)
 */
function poll<T>(fn: () => T | Promise<T>, messageOrOptions?: string | PollOptions): AsyncValueAssertions<Awaited<T>> {
  return pollAssertions(fn, pollOptions(messageOrOptions), false, false) as AsyncValueAssertions<Awaited<T>>;
}

function softPoll<T>(fn: () => T | Promise<T>, messageOrOptions?: string | PollOptions): AsyncValueAssertions<Awaited<T>> {
  return withSoft(pollAssertions(fn, pollOptions(messageOrOptions), false, true)) as AsyncValueAssertions<Awaited<T>>;
}

function pollOptions(messageOrOptions: string | PollOptions | undefined): PollOptions {
  return typeof messageOrOptions === 'string' ? { message: messageOrOptions } : messageOrOptions ?? {};
}

expect.poll = poll;
// Object.assign, not soft.poll = ..., so expect.soft's type doesn't name the private soft (TS4033).
expect.soft = Object.assign(soft, { poll: softPoll });

// Value matchers, each turned async: what .rejects, .resolves and expect.poll() return.
type ValueMatchers<T> = Omit<ValueAssertions<T>, 'not' | 'rejects' | 'resolves' | '_message' | '_soft'>;
// Promise.reject() is Promise<never>; never would make every matcher argument never.
type Settled<T> = [T] extends [never] ? unknown : T;
export type AsyncValueAssertions<T> = {
  [K in keyof ValueMatchers<Settled<T>>]: ValueMatchers<Settled<T>>[K] extends (...args: infer A) => unknown ? (...args: A) => Promise<void> : never;
} & { readonly not: AsyncValueAssertions<T> };

type MatcherCall = (matcher: string, args: unknown[], negated: boolean) => Promise<void>;

// A stand-in for ValueAssertions whose every matcher (and .not) is routed to `call`.
function asyncAssertions(call: MatcherCall, negated: boolean): object {
  return new Proxy({}, {
    get(_target, prop): unknown {
      if (prop === 'not') {
        return asyncAssertions(call, !negated);
      }
      // only real matchers: no `then` (an accidental `await expect.poll(fn)`) and no `toJSON` (serializers),
      // or touching one would start a poll that fails later with "Unknown matcher"
      if (typeof prop !== 'string' || !isValueMatcher(prop)) {
        return undefined;
      }
      return (...args: unknown[]) => call(prop, args, negated);
    },
  });
}

function isValueMatcher(name: string): boolean {
  const descriptor = Object.getOwnPropertyDescriptor(ValueAssertions.prototype, name);
  return name !== 'constructor' && typeof descriptor?.value === 'function';
}

// Run one value matcher without reporting a step of its own; the caller reports one step for the whole call.
function runMatcherQuietly(actual: unknown, negated: boolean, matcher: string, args: unknown[]): void {
  const assertions = new ValueAssertions(actual, negated) as unknown as Record<string, unknown>;
  const method = assertions[matcher];
  if (typeof method !== 'function') {
    throw new Error(`Unknown matcher: ${matcher}`);
  }
  const saved = defaultStepFn;
  defaultStepFn = null;
  try {
    method.apply(assertions, args);
  } finally {
    defaultStepFn = saved;
  }
}

function pollAssertions(fn: () => unknown, opts: PollOptions, negated: boolean, isSoft: boolean): object {
  return asyncAssertions((matcher, args, isNegated) => {
    const prefix = ['expect', isSoft && 'soft', 'poll', isNegated && 'not'].filter(Boolean).join('.');
    const title = opts.message ?? `${prefix}.${matcher}()`;
    return runStep(defaultStepFn, title, () => pollUntilMatch(fn, opts, isNegated, matcher, args));
  }, negated);
}

async function pollUntilMatch(fn: () => unknown, opts: PollOptions, negated: boolean, matcher: string, args: unknown[]): Promise<void> {
  const timeout = opts.timeout ?? DEFAULT_TIMEOUT;
  const intervals = opts.intervals ?? DEFAULT_POLL_INTERVALS;
  const deadline = timeout === 0 ? Infinity : Date.now() + timeout;
  for (let attempt = 0; ; attempt++) {
    let lastError: unknown;
    try {
      runMatcherQuietly(await fn(), negated, matcher, args);
      return;
    } catch (e) {
      lastError = e;
    }
    const remaining = deadline - Date.now();
    if (remaining <= 0) {
      const lastMessage = lastError instanceof Error ? lastError.message : String(lastError);
      const prefix = opts.message ? `${opts.message}\n\n` : '';
      throw new ExpectError(`${prefix}Timeout ${timeout}ms exceeded while waiting on the predicate\n\n${lastMessage}`);
    }
    // the last wait is cut short so one more attempt lands right before the deadline
    await sleep(Math.min(intervals[Math.min(attempt, intervals.length - 1)], remaining));
  }
}

type Settlement = { kind: 'resolves' | 'rejects'; value: unknown };

async function settle(promise: unknown): Promise<Settlement> {
  if (!(promise instanceof Promise)) {
    throw new ExpectError(`Expected a promise, but received ${fmt(promise)}`);
  }
  try {
    return { kind: 'resolves', value: await promise };
  } catch (e) {
    return { kind: 'rejects', value: e };
  }
}

// .rejects / .resolves: wait for the promise, then run the matcher on the rejection reason or the value.
function settledAssertions(promise: unknown, expected: Settlement['kind'], negated: boolean, carrier: StepCarrier): object {
  return asyncAssertions((matcher, args, isNegated) => {
    return wrapAssertion(defaultStepFn, isNegated, `${expected}.${matcher}`, async () => {
      const settled = await settle(promise);
      if (settled.kind !== expected) {
        const verb = expected === 'rejects' ? 'reject' : 'resolve';
        const actual = settled.kind === 'rejects' ? 'rejected' : 'resolved';
        throw new ExpectError(`Expected promise to ${verb}, but it ${actual} with ${fmt(settled.value)}`);
      }
      // toThrow on a rejection checks the error itself, as in Jest and Playwright
      const subject = expected === 'rejects' && matcher === 'toThrow'
        ? () => { throw settled.value; }
        : settled.value;
      runMatcherQuietly(subject, isNegated, matcher, args);
    }, carrier);
  }, negated);
}

function createAssertions(actual: unknown): object {
  if (actual instanceof Page) { return new PageAssertions(actual, false); }
  if (actual instanceof Screen) { return new ScreenAssertions(actual, false); }
  if (actual instanceof WebLocator) { return new WebLocatorAssertions(actual, false); }
  if (actual && typeof actual === 'object' && 'tap' in actual && 'getText' in actual) {
    return new LocatorAssertions(actual as Locator, false);
  }
  return new ValueAssertions(actual, false);
}

function withMessage<T extends object>(assertions: T, message: string): T {
  // Fresh instance per expect() call (and per `.not`), so tagging it is safe and
  // lets wrapAssertion use the message as the step title.
  (assertions as StepCarrier)._message = message;
  return interceptErrors(assertions, (e) => prefixMessage(e, message), (child) => withMessage(child, message));
}

// Every failure funnels through ExpectError, so a single Proxy over the assertions
// object can post-process failures without touching any individual matcher.
// `onError` returns the error to throw, or undefined to swallow it (soft mode).
// Matchers are a mix of sync (ValueAssertions) and async (everything else), hence
// both the try/catch and the promise catch.
function interceptErrors<T extends object>(
  assertions: T,
  onError: (error: unknown) => unknown,
  wrapChild: (child: object) => object = (child) => interceptErrors(child, onError),
): T {
  const rethrow = (e: unknown): void => {
    const error = onError(e);
    if (error !== undefined) {
      throw error;
    }
  };

  return new Proxy(assertions, {
    get(target, prop, receiver): unknown {
      const value = Reflect.get(target, prop, receiver);

      // `.not` returns another assertions object — re-wrap so the interception survives chaining.
      if (value !== null && typeof value === 'object') {
        return wrapChild(value);
      }

      if (typeof value !== 'function') {
        return value;
      }

      return (...args: unknown[]): unknown => {
        try {
          const result = Reflect.apply(value, target, args);
          if (result instanceof Promise) {
            return result.catch(rethrow);
          }
          return result;
        } catch (e) {
          rethrow(e);
          return undefined;
        }
      };
    },
  });
}

function prefixMessage(error: unknown, message: string): unknown {
  if (error instanceof ExpectError) {
    return new ExpectError(`${message}\n\n${error.message}`);
  }
  return error;
}

// Minimal interface satisfied by both Locator and WebLocator (after getText/getValue aliases).
interface LocatorLike {
  isVisible(opts?: { timeout?: number }): Promise<boolean>;
  isEnabled(opts?: { timeout?: number }): Promise<boolean>;
  isChecked(opts?: { timeout?: number }): Promise<boolean>;
  isSelected?(opts?: { timeout?: number }): Promise<boolean>;
  isFocused?(opts?: { timeout?: number }): Promise<boolean>;
  /** One state read, or null when the element does not exist. Lets state matchers fail on a missing element like Playwright. */
  _resolveState(state: ElementState): Promise<boolean | null>;
  getText(opts?: { timeout?: number }): Promise<string>;
  getValue(opts?: { timeout?: number }): Promise<string>;
  count(): Promise<number>;
  screenshot(opts?: { timeout?: number }): Promise<Buffer>;
  expectTimeout?: number;
  _stepFn?: StepFn | null;
}

// Wrap an assertion body as a reporter step titled after the matcher, shared by
// all assertion classes so the title/negation convention lives in one place.
function wrapAssertion<T>(
  stepFn: StepFn | null | undefined,
  negated: boolean,
  method: string,
  fn: () => Promise<T>,
  carrier: StepCarrier,
): Promise<T> {
  const prefix = ['expect', carrier._soft && 'soft', negated && 'not'].filter(Boolean).join('.');
  return runStep(stepFn, carrier._message ?? `${prefix}.${method}()`, fn);
}

// Poll until `predicate` holds (or the timeout elapses), re-raising any failure
// as an ExpectError. The predicate must already account for negation.
async function retryAssertion<T>(
  poll: () => Promise<T>,
  predicate: (value: T) => boolean,
  timeout: number,
  failMessage: string | (() => string),
): Promise<void> {
  try {
    await retryUntil(poll, predicate, timeout, failMessage);
  } catch (e) {
    throw new ExpectError(e instanceof Error ? e.message : String(e));
  }
}

// Shared by expect(screen) and expect(locator): hand the settled screenshot to the runner's
// snapshot comparison.
async function assertScreenshot(
  name: string,
  settle: () => Promise<Buffer>,
  negated: boolean,
  opts: ToHaveScreenshotOptions | undefined,
): Promise<void> {
  assertSnapshotName(name);
  try {
    const image = await settle();
    compareWithSnapshot({
      image,
      name,
      negated,
      options: {
        maxDiffPixels: opts?.maxDiffPixels,
        maxDiffPixelRatio: opts?.maxDiffPixelRatio,
        threshold: opts?.threshold,
      },
    });
  } catch (e) {
    throw new ExpectError(e instanceof Error ? e.message : String(e));
  }
}

function sameBytes(previous: Buffer, current: Buffer): boolean {
  return previous.equals(current);
}

function samePixels(previous: RgbaImage, current: RgbaImage): boolean {
  return previous.width === current.width && previous.data.equals(current.data);
}

class LocatorAssertions {
  constructor(
    protected readonly locator: LocatorLike,
    protected readonly negated: boolean,
  ) {}

  // Set by withMessage() / withSoft() on the expect() Proxy.
  _message?: string;
  _soft?: boolean;

  get not(): LocatorAssertions {
    return new LocatorAssertions(this.locator, !this.negated);
  }

  private assertionTimeout(opts?: ExpectOptions): number {
    return opts?.timeout ?? this.locator.expectTimeout ?? DEFAULT_TIMEOUT;
  }

  protected _wrapAssertion<T>(method: string, fn: () => Promise<T>): Promise<T> {
    return wrapAssertion(this.locator._stepFn, this.negated, method, fn, this);
  }

  async toBeVisible(opts?: ExpectOptions): Promise<void> {
    return this._wrapAssertion('toBeVisible', async () => {
      await this.assertBoolean('visible', () => this.locator.isVisible({ timeout: 0 }), opts);
    });
  }

  async toBeHidden(opts?: ExpectOptions): Promise<void> {
    return this._wrapAssertion('toBeHidden', async () => {
      await this.assertBoolean('hidden', async () => {
        const visible = await this.locator.isVisible({ timeout: 0 });
        return !visible;
      }, opts);
    });
  }

  async toBeEnabled(opts?: ExpectOptions): Promise<void> {
    return this._wrapAssertion('toBeEnabled', async () => {
      await this.assertElementState('enabled', 'enabled', true, opts);
    });
  }

  async toBeDisabled(opts?: ExpectOptions): Promise<void> {
    return this._wrapAssertion('toBeDisabled', async () => {
      await this.assertElementState('enabled', 'disabled', false, opts);
    });
  }

  async toBeSelected(opts?: ExpectOptions): Promise<void> {
    return this._wrapAssertion('toBeSelected', async () => {
      await this.assertElementState('selected', 'selected', true, opts);
    });
  }

  async toBeFocused(opts?: ExpectOptions): Promise<void> {
    return this._wrapAssertion('toBeFocused', async () => {
      await this.assertElementState('focused', 'focused', true, opts);
    });
  }

  async toBeChecked(opts?: ExpectOptions): Promise<void> {
    return this._wrapAssertion('toBeChecked', async () => {
      await this.assertElementState('checked', 'checked', true, opts);
    });
  }

  // Playwright semantics for enabled/disabled/checked/focused/selected: the
  // element must exist, even for a negated assertion — only the visibility
  // matchers treat a missing element as satisfied. `expected` is the value of
  // `state` the positive assertion wants (toBeDisabled wants enabled === false).
  protected async assertElementState(
    state: ElementState,
    label: string,
    expected: boolean,
    opts?: ExpectOptions,
  ): Promise<void> {
    let last: boolean | null = null;
    await this.retryAssertion(
      async () => { last = await this.locator._resolveState(state); return last; },
      (value) => {
        if (value === null) {
          return false;
        }
        const matches = value === expected;
        return this.negated ? !matches : matches;
      },
      this.assertionTimeout(opts),
      () => {
        if (last === null) {
          return `Expected element to be ${label}, but no matching element was found`;
        }
        return this.negated
          ? `Expected element to NOT be ${label}, but it was`
          : `Expected element to be ${label}, but it was not`;
      },
    );
  }

  async toHaveText(expected: string | RegExp, opts?: ExpectTextOptions): Promise<void> {
    return this._wrapAssertion('toHaveText', async () => {
      await this.assertText(
        textMatcher(expected, { ignoreCase: opts?.ignoreCase, substring: false }),
        expected, opts,
      );
    });
  }

  async toContainText(expected: string | RegExp, opts?: ExpectTextOptions): Promise<void> {
    return this._wrapAssertion('toContainText', async () => {
      await this.assertText(
        textMatcher(expected, { ignoreCase: opts?.ignoreCase, substring: true }),
        expected, opts,
      );
    });
  }

  async toHaveCount(expected: number, opts?: ExpectOptions): Promise<void> {
    return this._wrapAssertion('toHaveCount', async () => {
      let lastCount = 0;
      await this.retryAssertion(
        async () => { lastCount = await this.locator.count(); return lastCount; },
        (count) => {
          const matches = count === expected;
          return this.negated ? !matches : matches;
        },
        this.assertionTimeout(opts),
        () => this.negated
          ? `Expected element count NOT to be ${expected}, but got ${lastCount}`
          : `Expected element count to be ${expected}, but got ${lastCount}`,
      );
    });
  }

  async toBeEmpty(opts?: ExpectOptions): Promise<void> {
    return this._wrapAssertion('toBeEmpty', () =>
      this.assertStringMatch(
        () => this.locator.getValue({ timeout: 0 }),
        (value) => value === '',
        'Expected element to be empty, but no matching element was found',
        (value) => this.negated
          ? 'Expected element NOT to be empty, but it was'
          : `Expected element to be empty, but got "${value}"`,
        opts,
      ),
    );
  }

  async toHaveValue(expected: string | RegExp, opts?: ExpectOptions): Promise<void> {
    return this._wrapAssertion('toHaveValue', () =>
      this.assertStringMatch(
        () => this.locator.getValue({ timeout: 0 }),
        (value) => expected instanceof RegExp ? expected.test(value) : value === expected,
        `Expected element to have value "${expected}", but no matching element was found`,
        (value) => this.negated
          ? `Expected element NOT to have value "${expected}", but got "${value}"`
          : `Expected element to have value "${expected}", but got "${value}"`,
        opts,
      ),
    );
  }

  /** Compare a screenshot of the element with the stored snapshot, like Playwright's toHaveScreenshot(). */
  async toHaveScreenshot(name: string, opts?: ToHaveScreenshotOptions): Promise<void> {
    return this._wrapAssertion('toHaveScreenshot', () => {
      const timeout = this.assertionTimeout(opts);
      const settle = (): Promise<Buffer> => captureStableFrame(() => this.locator.screenshot({ timeout }), sameBytes, timeout);
      return assertScreenshot(name, settle, this.negated, opts);
    });
  }

  protected async assertBoolean(
    name: string,
    poll: () => Promise<boolean>,
    opts?: ExpectOptions,
  ): Promise<void> {
    await this.retryAssertion(
      poll,
      (result) => (this.negated ? !result : result),
      this.assertionTimeout(opts),
      this.negated
        ? `Expected element to NOT be ${name}, but it was`
        : `Expected element to be ${name}, but it was not`,
    );
  }

  protected async assertText(
    predicate: (text: string) => boolean,
    expected: string | RegExp,
    opts?: ExpectOptions,
  ): Promise<void> {
    await this.assertStringMatch(
      () => this.locator.getText({ timeout: 0 }),
      predicate,
      `Expected element to have text "${expected}", but no matching element was found`,
      (text) => this.negated
        ? `Expected element NOT to have text "${expected}", but got "${text}"`
        : `Expected element to have text "${expected}", but got "${text}"`,
      opts,
    );
  }

  // Poll a string-valued read (getText/getValue) until `matches` holds (honoring
  // negation), distinguishing a genuinely-absent element from a value mismatch:
  // a LocatorError means "no matching element" and yields `notFoundMessage`,
  // while any resolved value that fails the match yields `mismatchMessage`.
  private async assertStringMatch(
    read: () => Promise<string>,
    matches: (value: string) => boolean,
    notFoundMessage: string,
    mismatchMessage: (value: string) => string,
    opts?: ExpectOptions,
  ): Promise<void> {
    let lastValue: string | null = null;
    await this.retryAssertion(
      async (): Promise<string | null> => {
        try {
          lastValue = await read();
          return lastValue;
        } catch (e) {
          if (!(e instanceof LocatorError)) {
            throw e;
          }
          lastValue = null;
          return null;
        }
      },
      (value) => {
        if (value === null) {
          return false;
        }
        return this.negated ? !matches(value) : matches(value);
      },
      this.assertionTimeout(opts),
      () => lastValue === null ? notFoundMessage : mismatchMessage(lastValue),
    );
  }

  protected retryAssertion<T>(
    poll: () => Promise<T>,
    predicate: (value: T) => boolean,
    timeout: number,
    failMessage: string | (() => string),
  ): Promise<void> {
    return retryAssertion(poll, predicate, timeout, failMessage);
  }
}

class ValueAssertions<T> {
  constructor(
    private readonly actual: T,
    private readonly negated: boolean,
  ) {}

  // Set by withMessage() / withSoft() on the expect() Proxy.
  _message?: string;
  _soft?: boolean;

  get not(): ValueAssertions<T> {
    return new ValueAssertions(this.actual, !this.negated);
  }

  /** Wait for a promise to reject, then match the rejection reason: `await expect(p).rejects.toThrow('timed out')`. */
  get rejects(): AsyncValueAssertions<unknown> {
    return settledAssertions(this.actual, 'rejects', this.negated, this) as AsyncValueAssertions<unknown>;
  }

  /** Wait for a promise to resolve, then match the value: `await expect(p).resolves.toBe(42)`. */
  get resolves(): AsyncValueAssertions<Awaited<T>> {
    return settledAssertions(this.actual, 'resolves', this.negated, this) as AsyncValueAssertions<Awaited<T>>;
  }

  toBe(expected: T): void {
    const pass = Object.is(this.actual, expected);
    this.assert('toBe', pass, `Expected ${fmt(expected)}, but received ${fmt(this.actual)}`);
  }

  toEqual(expected: T): void {
    const pass = JSON.stringify(this.actual) === JSON.stringify(expected);
    this.assert('toEqual', pass, `Expected ${fmt(expected)}, but received ${fmt(this.actual)}`);
  }

  toBeTruthy(): void {
    this.assert('toBeTruthy', !!this.actual, `Expected truthy, but received ${fmt(this.actual)}`);
  }

  toBeFalsy(): void {
    this.assert('toBeFalsy', !this.actual, `Expected falsy, but received ${fmt(this.actual)}`);
  }

  toBeGreaterThan(expected: number): void {
    this.assert('toBeGreaterThan', (this.actual as number) > expected, `Expected ${fmt(this.actual)} > ${expected}`);
  }

  toBeLessThan(expected: number): void {
    this.assert('toBeLessThan', (this.actual as number) < expected, `Expected ${fmt(this.actual)} < ${expected}`);
  }

  toBeCloseTo(expected: number, precision = 2): void {
    const tolerance = Math.pow(10, -precision) / 2;
    const pass = Math.abs((this.actual as number) - expected) < tolerance;
    this.assert('toBeCloseTo', pass, `Expected ${fmt(this.actual)} to be close to ${expected} (precision ${precision})`);
  }

  toContain(expected: unknown): void {
    const actual = this.actual as any;
    const pass = Array.isArray(actual)
      ? actual.includes(expected)
      : typeof actual === 'string' ? actual.includes(expected as string) : false;
    this.assert('toContain', pass, `Expected ${fmt(this.actual)} to contain ${fmt(expected)}`);
  }

  toBeNull(): void {
    this.assert('toBeNull', this.actual === null, `Expected null, but received ${fmt(this.actual)}`);
  }

  toBeUndefined(): void {
    this.assert('toBeUndefined', this.actual === undefined, `Expected undefined, but received ${fmt(this.actual)}`);
  }

  toMatch(pattern: RegExp | string): void {
    const str = String(this.actual);
    const regex = typeof pattern === 'string' ? new RegExp(pattern) : pattern;
    this.assert('toMatch', regex.test(str), `Expected ${fmt(this.actual)} to match ${regex}`);
  }

  toBeInstanceOf(expected: Function): void {
    const pass = this.actual instanceof expected;
    this.assert('toBeInstanceOf', pass, `Expected instance of ${expected.name}, but received ${fmt(this.actual)}`);
  }

  toBeDefined(): void {
    this.assert('toBeDefined', this.actual !== undefined, 'Expected defined, but received undefined');
  }

  toBeGreaterThanOrEqual(expected: number): void {
    this.assert('toBeGreaterThanOrEqual', (this.actual as number) >= expected, `Expected ${fmt(this.actual)} >= ${expected}`);
  }

  toBeLessThanOrEqual(expected: number): void {
    this.assert('toBeLessThanOrEqual', (this.actual as number) <= expected, `Expected ${fmt(this.actual)} <= ${expected}`);
  }

  toBeNaN(): void {
    this.assert('toBeNaN', Number.isNaN(this.actual), `Expected NaN, but received ${fmt(this.actual)}`);
  }

  toContainEqual(expected: unknown): void {
    const actual = this.actual as unknown[];
    const pass = Array.isArray(actual) && actual.some((item) => JSON.stringify(item) === JSON.stringify(expected));
    this.assert('toContainEqual', pass, `Expected ${fmt(this.actual)} to contain equal ${fmt(expected)}`);
  }

  toHaveLength(expected: number): void {
    const actual = this.actual as any;
    const length = actual?.length ?? 0;
    this.assert('toHaveLength', length === expected, `Expected length ${expected}, but received ${length}`);
  }

  toHaveProperty(key: string, value?: unknown): void {
    const actual = this.actual as any;
    const hasKey = actual != null && key in actual;
    const pass = value === undefined ? hasKey : hasKey && Object.is(actual[key], value);
    this.assert('toHaveProperty', pass, `Expected ${fmt(this.actual)} to have property "${key}"${value !== undefined ? ` with value ${fmt(value)}` : ''}`);
  }

  toMatchObject(expected: Record<string, unknown>): void {
    const actual = this.actual as Record<string, unknown>;
    const pass = actual != null && Object.keys(expected).every((key) => JSON.stringify(actual[key]) === JSON.stringify(expected[key]));
    this.assert('toMatchObject', pass, `Expected ${fmt(this.actual)} to match object ${fmt(expected)}`);
  }

  toStrictEqual(expected: T): void {
    const pass = JSON.stringify(this.actual) === JSON.stringify(expected)
      && Object.getPrototypeOf(this.actual) === Object.getPrototypeOf(expected);
    this.assert('toStrictEqual', pass, `Expected ${fmt(expected)}, but received ${fmt(this.actual)}`);
  }

  toThrow(expected?: string | RegExp): void {
    if (typeof this.actual !== 'function') {
      // Invalid usage, not a match/mismatch: throws regardless of `.not`, so it goes
      // through reportStep() directly rather than assert() (which would apply negation).
      const error = new ExpectError(`Expected a function, but received ${fmt(this.actual)}`);
      this.reportStep('toThrow', error);
      throw error;
    }
    const fn = this.actual as () => unknown;
    let threw = false;
    let error: unknown;
    try {
      fn();
    } catch (e) {
      threw = true;
      error = e;
    }
    if (expected === undefined) {
      this.assert('toThrow', threw, 'Expected function to throw');
    } else {
      const message = threw && error instanceof Error ? error.message : String(error);
      const matches = typeof expected === 'string' ? message.includes(expected) : expected.test(message);
      this.assert('toThrow', threw && matches, `Expected function to throw matching ${fmt(expected)}, but got ${fmt(message)}`);
    }
  }

  // Evaluates synchronously and throws synchronously on failure, exactly as before
  // (callers rely on this: none of these matchers are awaited). The reporter step
  // (when a runner installed defaultStepFn) is recorded as a best-effort side
  // effect via the shared wrapAssertion/runStep helper, reusing the same title
  // convention as LocatorAssertions/PageAssertions/WebLocatorAssertions — its own
  // rejection is swallowed since the real failure is already thrown below.
  private assert(method: string, pass: boolean, message: string): void {
    const ok = this.negated ? !pass : pass;
    const error = ok ? null : new ExpectError(this.negated ? `Negation failed: ${message}` : message);
    this.reportStep(method, error);
    if (error) {
      throw error;
    }
  }

  // Best-effort, fire-and-forget step recording shared by assert() and toThrow()'s
  // invalid-input path; both a promise rejection AND a synchronous throw from the
  // installed StepFn are swallowed here (an installed StepFn is expected to return
  // a Promise per its type, but a misbehaving one could still throw synchronously),
  // since the real failure (if any) is thrown synchronously by the caller right
  // after calling this — reporting must never turn a passing assertion into a
  // thrown one, nor replace the real ExpectError of a failing one.
  private reportStep(method: string, error: ExpectError | null): void {
    try {
      void wrapAssertion(defaultStepFn, this.negated, method, async () => {
        if (error) {
          throw error;
        }
      }, this).catch(() => { /* real failure already thrown synchronously by the caller */ });
    } catch {
      // installed StepFn threw synchronously instead of rejecting; still best-effort.
    }
  }
}

// ─── PageAssertions ───────────────────────────────────────────

class PageAssertions {
  constructor(
    private readonly page: Page,
    private readonly negated: boolean,
  ) {}

  // Set by withMessage() when expect() was given a custom message.
  _message?: string;
  _soft?: boolean;

  get not(): PageAssertions {
    return new PageAssertions(this.page, !this.negated);
  }

  private _wrapAssertion<T>(method: string, fn: () => Promise<T>): Promise<T> {
    return wrapAssertion(this.page._stepFn, this.negated, method, fn, this);
  }

  // Applies negation so callers pass the plain "does it match?" predicate.
  private matches(pass: boolean): boolean {
    return this.negated ? !pass : pass;
  }

  async toHaveURL(url: string | RegExp, opts?: ExpectOptions): Promise<void> {
    return this._wrapAssertion('toHaveURL', async () => {
      await this.assertPageValue(
        'URL',
        () => this.page._liveUrl(),
        (current) => url instanceof RegExp ? url.test(current) : current === url,
        url, opts,
      );
    });
  }

  async toHaveTitle(title: string | RegExp, opts?: ExpectOptions): Promise<void> {
    return this._wrapAssertion('toHaveTitle', async () => {
      await this.assertPageValue(
        'title',
        () => this.page.title(),
        (current) => title instanceof RegExp ? title.test(current) : current === title,
        title, opts,
      );
    });
  }

  // Poll a page-level value until it matches (honoring negation). A read that
  // fails is not a value: it keeps the poll unsuccessful, so a negated assertion
  // cannot pass merely because the page could not be observed.
  private async assertPageValue(
    what: string,
    read: () => Promise<string>,
    matches: (value: string) => boolean,
    expected: string | RegExp,
    opts?: ExpectOptions,
  ): Promise<void> {
    let last: string | null = null;
    let lastError: unknown;
    await retryAssertion(
      async (): Promise<string | null> => {
        try {
          last = await read();
          lastError = undefined;
          return last;
        } catch (e) {
          last = null;
          lastError = e;
          return null;
        }
      },
      (current) => current !== null && this.matches(matches(current)),
      opts?.timeout ?? DEFAULT_TIMEOUT,
      () => {
        const expectation = `Expected page ${what} to ${this.negated ? 'not ' : ''}match "${expected}"`;
        if (last === null) {
          const reason = lastError instanceof Error ? lastError.message : String(lastError);
          return `${expectation}, but the page ${what} could not be read: ${reason}`;
        }
        return `${expectation}, but got "${last}"`;
      },
    );
  }
}

// ─── ScreenAssertions ─────────────────────────────────────────

class ScreenAssertions {
  constructor(
    private readonly screen: Screen,
    private readonly negated: boolean,
  ) {}

  // Set by withMessage() / withSoft() on the expect() Proxy.
  _message?: string;
  _soft?: boolean;

  get not(): ScreenAssertions {
    return new ScreenAssertions(this.screen, !this.negated);
  }

  /** Compare a screenshot of the whole screen with the stored snapshot, like Playwright's toHaveScreenshot(). */
  async toHaveScreenshot(name: string, opts?: ScreenToHaveScreenshotOptions): Promise<void> {
    return wrapAssertion(this.screen._stepFn, this.negated, 'toHaveScreenshot', () => {
      const timeout = opts?.timeout ?? this.screen.expectTimeout ?? DEFAULT_TIMEOUT;
      const masks = opts?.mask ?? [];
      const settle = masks.length === 0
        ? (): Promise<Buffer> => captureStableFrame(() => this.capture(), sameBytes, timeout)
        : (): Promise<Buffer> => this.settleMasked(masks, timeout);
      return assertScreenshot(name, settle, this.negated, opts);
    }, this);
  }

  private capture(): Promise<Buffer> {
    return this.screen.screenshot({ format: 'png' });
  }

  // Frames are compared as pixels and encoded once, when the screen has settled.
  private async settleMasked(masks: ScreenshotMask[], timeout: number): Promise<Buffer> {
    const screenSize = await this.screen._size();
    const frame = await captureStableFrame(async () => {
      // masks first, so an element that is moving is covered where it was just before the capture
      const rectangles = await resolveMasks(masks);
      const screenshot = await this.capture();
      return maskedPixels(screenshot, rectangles, screenSize.width);
    }, samePixels, timeout);
    return encodePng(frame);
  }
}

// ─── WebLocatorAssertions ─────────────────────────────────────
// Standalone: every web matcher routes through Playwright's injected expect()
// (window.__mwInjected.expect) for byte-exact matcher semantics. Native
// LocatorAssertions and PageAssertions are unaffected.

class WebLocatorAssertions {
  constructor(
    private readonly webLocator: WebLocator,
    private readonly negated: boolean,
  ) {}

  // Set by withMessage() when expect() was given a custom message.
  _message?: string;
  _soft?: boolean;

  get not(): WebLocatorAssertions {
    return new WebLocatorAssertions(this.webLocator, !this.negated);
  }

  private assertionTimeout(opts?: ExpectOptions): number {
    return opts?.timeout ?? this.webLocator.expectTimeout ?? DEFAULT_TIMEOUT;
  }

  // Poll the injected matcher until matches !== isNot, or throw ExpectError.
  private runMatcher(
    method: string,
    params: Omit<FrameExpectParams, 'isNot' | 'timeout'>,
    opts?: ExpectOptions,
  ): Promise<void> {
    return wrapAssertion(this.webLocator._stepFn, this.negated, method, async () => {
      const isNot = this.negated;
      let received: unknown;
      let missingReceived = false;
      await retryAssertion(
        async () => {
          const result = await this.webLocator._runInjectedExpect({ ...params, isNot, timeout: 0 });
          received = result.received;
          missingReceived = result.missingReceived ?? false;
          return result.matches;
        },
        (matches) => matches !== isNot,
        this.assertionTimeout(opts),
        () => {
          const got = missingReceived ? 'no element' : fmt(received);
          return isNot
            ? `Expected ${method} NOT to match, but it did (received ${got})`
            : `Expected ${method} to match, but it did not (received ${got})`;
        },
      );
    }, this);
  }

  toBeVisible(opts?: ExpectOptions): Promise<void> {
    return this.runMatcher('toBeVisible', { expression: 'to.be.visible' }, opts);
  }

  toBeHidden(opts?: ExpectOptions): Promise<void> {
    return this.runMatcher('toBeHidden', { expression: 'to.be.hidden' }, opts);
  }

  toBeEnabled(opts?: ExpectOptions): Promise<void> {
    return this.runMatcher('toBeEnabled', { expression: 'to.be.enabled' }, opts);
  }

  toBeDisabled(opts?: ExpectOptions): Promise<void> {
    return this.runMatcher('toBeDisabled', { expression: 'to.be.disabled' }, opts);
  }

  toBeEditable(opts?: ExpectOptions): Promise<void> {
    return this.runMatcher('toBeEditable', { expression: 'to.be.editable' }, opts);
  }

  toBeFocused(opts?: ExpectOptions): Promise<void> {
    return this.runMatcher('toBeFocused', { expression: 'to.be.focused' }, opts);
  }

  toBeAttached(opts?: ExpectOptions): Promise<void> {
    return this.runMatcher('toBeAttached', { expression: 'to.be.attached' }, opts);
  }

  toBeInViewport(opts?: ExpectOptions & { ratio?: number }): Promise<void> {
    return this.runMatcher('toBeInViewport', { expression: 'to.be.in.viewport', expectedNumber: opts?.ratio }, opts);
  }

  toBeChecked(opts?: ExpectOptions): Promise<void> {
    return this.runMatcher('toBeChecked', { expression: 'to.be.checked', expectedValue: { checked: true, indeterminate: false } }, opts);
  }

  toBeEmpty(opts?: ExpectOptions): Promise<void> {
    return this.runMatcher('toBeEmpty', { expression: 'to.be.empty' }, opts);
  }

  toHaveText(expected: string | RegExp, opts?: ExpectOptions): Promise<void> {
    return this.runMatcher('toHaveText', { expression: 'to.have.text', expectedText: [textValue(expected, { normalizeWhiteSpace: true })] }, opts);
  }

  toContainText(expected: string | RegExp, opts?: ExpectOptions): Promise<void> {
    return this.runMatcher('toContainText', { expression: 'to.have.text', expectedText: [textValue(expected, { normalizeWhiteSpace: true, matchSubstring: true })] }, opts);
  }

  toHaveValue(expected: string | RegExp, opts?: ExpectOptions): Promise<void> {
    return this.runMatcher('toHaveValue', { expression: 'to.have.value', expectedText: [textValue(expected)] }, opts);
  }

  toHaveCount(expected: number, opts?: ExpectOptions): Promise<void> {
    return this.runMatcher('toHaveCount', { expression: 'to.have.count', expectedNumber: expected }, opts);
  }

  toHaveAttribute(name: string, expected: string | RegExp, opts?: ExpectOptions): Promise<void> {
    return this.runMatcher('toHaveAttribute', { expression: 'to.have.attribute.value', expressionArg: name, expectedText: [textValue(expected)] }, opts);
  }

  toHaveClass(expected: string | RegExp, opts?: ExpectOptions): Promise<void> {
    return this.runMatcher('toHaveClass', { expression: 'to.have.class', expectedText: [textValue(expected)] }, opts);
  }

  toContainClass(expected: string | RegExp, opts?: ExpectOptions): Promise<void> {
    return this.runMatcher('toContainClass', { expression: 'to.contain.class', expectedText: [textValue(expected)] }, opts);
  }

  toHaveCSS(name: string, expected: string | RegExp, opts?: ExpectOptions): Promise<void> {
    return this.runMatcher('toHaveCSS', { expression: 'to.have.css', expressionArg: name, expectedText: [textValue(expected)] }, opts);
  }

  toHaveId(expected: string | RegExp, opts?: ExpectOptions): Promise<void> {
    return this.runMatcher('toHaveId', { expression: 'to.have.id', expectedText: [textValue(expected)] }, opts);
  }

  toHaveJSProperty(name: string, expected: unknown, opts?: ExpectOptions): Promise<void> {
    return this.runMatcher('toHaveJSProperty', { expression: 'to.have.property', expressionArg: name, expectedValue: expected }, opts);
  }
}

function fmt(value: unknown): string {
  return typeof value === 'string' ? `"${value}"` : String(value);
}

export class ExpectError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'ExpectError';
    this.stack = filterStack(this.stack);
  }
}
