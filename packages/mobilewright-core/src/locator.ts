import type { MobilewrightDriver, ViewNode, Bounds, SwipeDirection, ScreenSize } from '@mobilewright/protocol';
import { queryAll, matchesRole, type LocatorStrategy, type Role } from './query-engine.js';
import { sleep } from './sleep.js';
import { runStep, typedTextInTitle, type StepDetails, type StepLocation } from './stackTrace.js';
import { describeStrategy } from './locator-description.js';

export type StepFn = (
  title: string,
  fn: () => Promise<unknown>,
  location: StepLocation | undefined,
  details?: StepDetails,
) => Promise<unknown>;

/** Element states that require the element to exist (unlike visibility). */
export type ElementState = 'enabled' | 'checked' | 'focused' | 'selected';

export interface LocatorOptions {
  timeout?: number;
  pollInterval?: number;
  stabilityDelay?: number;
  /** Default timeout for expect() assertions on this locator, in ms. */
  expectTimeout?: number;
}

export interface FillOptions {
  timeout?: number;
  /** Show `***` instead of the typed text in the step title. Use for passwords and other secrets. */
  mask?: boolean;
}

export interface FilterOptions {
  /** Keep only elements whose subtree contains this text. */
  hasText?: string | RegExp;
  /** Keep only elements whose subtree does NOT contain this text. */
  hasNotText?: string | RegExp;
  /** Keep only elements that contain an element matching this locator. */
  has?: Locator;
  /** Keep only elements that do NOT contain an element matching this locator. */
  hasNot?: Locator;
}

export interface ScrollIntoViewOptions {
  /** Maximum number of swipe attempts before giving up (default: 10) */
  maxSwipes?: number;
  /** Swipe gesture direction while the element is not in the hierarchy — 'up' swipes up (scrolls content down), 'down' swipes down (scrolls content up). Default: 'up' */
  direction?: 'up' | 'down';
}

type VerticalDirection = NonNullable<ScrollIntoViewOptions['direction']>;

// A swipe without a duration is a fling on iOS: it carries the page 1.2 to 1.5 screens, far enough to pass
// an element between two reads. Over a second, half a screen of swipe moves it under one screen.
const SCROLL_SEARCH_DURATION = 1_000;
// Farther from the middle of the screen than this many screens, a fling cannot carry the element past it.
const SCROLL_FLING_BEYOND = 2;
// A finger that holds still before lifting leaves little speed to coast on: the page stops about where the
// finger does (0.96 to 1.24 times its travel on iOS), and is still by the next read.
const SCROLL_DRAG_DURATION = 1_000;
const SCROLL_DRAG_HOLD = 300;

const DEFAULT_TIMEOUT = 5_000;
const DEFAULT_POLL_INTERVAL = 100;
const DEFAULT_STABILITY_DELAY = 50;

export class Locator {
  /** Create a root locator that searches the entire view hierarchy. */
  static root(driver: MobilewrightDriver, options: LocatorOptions = {}): Locator {
    return new Locator(driver, { kind: 'root' }, options);
  }

  _stepFn: StepFn | null = null;

  constructor(
    protected readonly driver: MobilewrightDriver,
    protected readonly strategy: LocatorStrategy,
    protected readonly options: LocatorOptions = {},
  ) {}

  get expectTimeout(): number | undefined {
    return this.options.expectTimeout;
  }

  /** The locator as the test wrote it, e.g. `getByRole('button', { name: 'OK' })`. Like Playwright's locator.toString(). */
  toString(): string {
    return describeStrategy(this.strategy);
  }

  // A step on this locator: the locator is the step's subtitle, so reports show what was acted on.
  protected async _step<T>(title: string, fn: () => Promise<T>, params: Record<string, unknown> = {}): Promise<T> {
    const locator = this.toString();
    return runStep(this._stepFn, title, fn, { subtitle: locator, params: { locator, ...params } });
  }

  // ─── Chaining ────────────────────────────────────────────────

  getByLabel(label: string, opts?: { exact?: boolean }): Locator {
    return this.child({ kind: 'label', value: label, exact: opts?.exact });
  }

  getByTestId(testId: string): Locator {
    return this.child({ kind: 'testId', value: testId });
  }

  getByText(text: string | RegExp, opts?: { exact?: boolean }): Locator {
    return this.child({ kind: 'text', value: text, exact: opts?.exact });
  }

  getByType(type: string): Locator {
    return this.child({ kind: 'type', value: type });
  }

  getByRole(role: Role, opts?: { name?: string | RegExp }): Locator {
    return this.child({ kind: 'role', value: role, name: opts?.name });
  }

  getByPlaceholder(placeholder: string, opts?: { exact?: boolean }): Locator {
    return this.child({ kind: 'placeholder', value: placeholder, exact: opts?.exact });
  }

  protected child(childStrategy: LocatorStrategy): Locator {
    return this.withStrategy({ kind: 'chain', parent: this.strategy, child: childStrategy });
  }

  /** Build a sibling locator that shares this one's driver, options, and step fn. */
  protected withStrategy(strategy: LocatorStrategy): Locator {
    const loc = new Locator(this.driver, strategy, this.options);
    loc._stepFn = this._stepFn;
    return loc;
  }

  // ─── Narrowing & combining ───────────────────────────────────

  /** Narrow this locator to elements matching the given conditions. */
  filter(opts?: FilterOptions): Locator {
    return this.withStrategy({
      kind: 'filter',
      parent: this.strategy,
      hasText: opts?.hasText,
      hasNotText: opts?.hasNotText,
      has: opts?.has?.strategy,
      hasNot: opts?.hasNot?.strategy,
    });
  }

  /** Match elements that satisfy both this locator and the given locator. */
  and(locator: Locator): Locator {
    return this.withStrategy({ kind: 'and', left: this.strategy, right: locator.strategy });
  }

  /** Match elements that satisfy either this locator or the given locator. */
  or(locator: Locator): Locator {
    return this.withStrategy({ kind: 'or', left: this.strategy, right: locator.strategy });
  }

  // ─── Collection ──────────────────────────────────────────────

  first(): Locator {
    return this.nth(0);
  }

  last(): Locator {
    return this.nth(-1);
  }

  nth(index: number): Locator {
    return this.withStrategy({ kind: 'nth', parent: this.strategy, index });
  }

  async count(): Promise<number> {
    const roots = await this.driver.getViewHierarchy();
    return queryAll(roots, this.strategy).length;
  }

  async all(): Promise<Locator[]> {
    const roots = await this.driver.getViewHierarchy();
    const matches = queryAll(roots, this.strategy);
    return matches.map((_, i) => {
      const loc = new Locator(
        this.driver,
        { kind: 'nth', parent: this.strategy, index: i },
        this.options,
      );
      loc._stepFn = this._stepFn;
      return loc;
    });
  }

  // ─── Actions ─────────────────────────────────────────────────

  async tap(opts?: { timeout?: number }): Promise<void> {
    return this._step('Tap', async () => {
      await this._resolveAndTap(opts?.timeout);
    });
  }

  async doubleTap(opts?: { timeout?: number }): Promise<void> {
    return this._step('Double tap', async () => {
      const node = await this.resolveActionable(opts?.timeout);
      const { x, y } = centerOf(node.bounds);
      await this.driver.doubleTap(x, y);
    });
  }

  async longPress(opts?: { timeout?: number; duration?: number }): Promise<void> {
    return this._step('Long press', async () => {
      const node = await this.resolveActionable(opts?.timeout);
      const { x, y } = centerOf(node.bounds);
      await this.driver.longPress(x, y, opts?.duration);
    });
  }

  /** Ensure a checkbox, radio button or switch is checked (Playwright's locator.check()). */
  async check(opts?: { timeout?: number }): Promise<void> {
    return this._step('Check', () => this._setChecked(true, opts?.timeout));
  }

  /** Ensure a checkbox, radio button or switch is unchecked (Playwright's locator.uncheck()). */
  async uncheck(opts?: { timeout?: number }): Promise<void> {
    return this._step('Uncheck', () => this._setChecked(false, opts?.timeout));
  }

  /** Check or uncheck depending on `checked` (Playwright's locator.setChecked()). */
  async setChecked(checked: boolean, opts?: { timeout?: number }): Promise<void> {
    return this._step(checked ? 'Check' : 'Uncheck', () => this._setChecked(checked, opts?.timeout));
  }

  // Playwright semantics: no-op when already in the wanted state, otherwise
  // tap the control and fail if the state did not change. A SwiftUI Toggle is
  // reported as a Switch row whose centre is its label, so the tap goes to the
  // innermost checkable control inside the matched element.
  private async _setChecked(checked: boolean, timeout?: number): Promise<void> {
    const effectiveTimeout = timeout ?? this.options.timeout ?? DEFAULT_TIMEOUT;
    const pollInterval = this.options.pollInterval ?? DEFAULT_POLL_INTERVAL;
    const started = Date.now();

    const node = await this.resolveActionable(effectiveTimeout);
    const control = checkableControlOf(node);
    if (!control) {
      throw new LocatorError('Not a checkbox, radio button or switch', this.strategy);
    }
    if (isCheckedState(node, control) === checked) {
      return;
    }

    const { x, y } = centerOf(control.bounds);
    await this.driver.tap(x, y);

    const deadline = started + effectiveTimeout;
    while (true) {
      const roots = await this.driver.getViewHierarchy();
      const current = queryAll(roots, this.strategy)[0];
      if (current) {
        const currentControl = checkableControlOf(current) ?? current;
        if (isCheckedState(current, currentControl) === checked) {
          return;
        }
      }
      if (Date.now() >= deadline) {
        throw new LocatorError('Clicking the checkbox did not change its state', this.strategy);
      }
      await sleep(pollInterval);
    }
  }

  async clear(opts?: { timeout?: number }): Promise<void> {
    return this._step('Clear', () => this._tapAndFill('', opts?.timeout));
  }

  async fill(text: string, opts?: FillOptions): Promise<void> {
    const typed = typedTextInTitle(text, opts?.mask);
    return this._step(`Fill ${typed}`, () => this._tapAndFill(text, opts?.timeout), { value: opts?.mask ? typed : text });
  }

  /** Resolve the element, tap its center to focus/activate it, and return the node. */
  private async _resolveAndTap(timeout?: number): Promise<ViewNode> {
    const node = await this.resolveActionable(timeout);
    const { x, y } = centerOf(node.bounds);
    await this.driver.tap(x, y);
    return node;
  }

  /** Focus the element by tapping it, then replace its text; '' clears it. */
  private async _tapAndFill(text: string, timeout?: number): Promise<void> {
    await this._resolveAndTap(timeout);
    await this.driver.fill(text);

    // Verify a clear actually emptied the field, rather than leaving residual text behind
    if (text === '' && (await this._currentValue()) !== '') {
      throw new LocatorError('Failed to clear element', this.strategy);
    }
  }

  /** Read the element's current value from the latest hierarchy, '' if absent. */
  private async _currentValue(): Promise<string> {
    const roots = await this.driver.getViewHierarchy();
    return queryAll(roots, this.strategy)[0]?.value ?? '';
  }

  async screenshot(opts?: { timeout?: number }): Promise<Buffer> {
    return this._step('Screenshot', async () => {
      const node = await this.resolveVisible(opts?.timeout);
      return this.driver.screenshot({ clip: node.bounds });
    });
  }

  async swipe(opts: { direction: SwipeDirection; timeout?: number }): Promise<void> {
    return this._step(`Swipe ${opts.direction}`, async () => {
      const node = await this.resolveActionable(opts.timeout);
      const { x, y } = centerOf(node.bounds);
      await this.driver.swipe(opts.direction, { startX: x, startY: y });
    });
  }

  async scrollIntoViewIfNeeded(opts?: ScrollIntoViewOptions): Promise<void> {
    return this._step('Scroll into view', async () => {
      const maxSwipes = opts?.maxSwipes ?? 10;
      let direction: VerticalDirection = opts?.direction ?? 'up';
      const screenSize = await this.driver.getScreenSize();
      const POST_SWIPE_SETTLE = 200;
      const quarterScreen = screenSize.height / 4;
      let sawElementBeforeSwipe = false;
      let centered = false;

      for (let swipes = 0; ; swipes++) {
        const roots = await this.driver.getViewHierarchy();
        const node = queryAll(roots, this.strategy)[0] ?? null;

        if (node && isWithinViewport(node.bounds, screenSize)) {
          // A swipe that brings the element in can leave it at the edge, under a header or tab bar: center it once
          if (swipes === 0 || swipes === maxSwipes || centered || isNearMiddle(node.bounds, screenSize)) {
            return;
          }
          const fromMiddle = centerOf(node.bounds).y - screenSize.height / 2;
          direction = fromMiddle > 0 ? 'up' : 'down';
          centered = true;
          await this._dragPage(direction, Math.abs(fromMiddle), screenSize);
        } else if (swipes === maxSwipes) {
          break;
        } else if (node) {
          direction = swipeDirectionToReveal(node.bounds, screenSize);
          const fromMiddle = Math.abs(centerOf(node.bounds).y - screenSize.height / 2);
          if (fromMiddle > SCROLL_FLING_BEYOND * screenSize.height) {
            await this.driver.swipe(direction);
          } else {
            const distance = Math.min(Math.max(fromMiddle, quarterScreen), 2 * quarterScreen);
            await this._dragPage(direction, distance, screenSize);
          }
        } else if (sawElementBeforeSwipe) {
          // The drag carried the element past the edge it was heading for (iOS lists nothing above the screen)
          direction = direction === 'up' ? 'down' : 'up';
          await this._dragPage(direction, quarterScreen, screenSize);
        } else {
          await this.driver.swipe(direction, { duration: SCROLL_SEARCH_DURATION });
        }
        sawElementBeforeSwipe = node !== null;
        await sleep(POST_SWIPE_SETTLE);
      }

      throw new LocatorError(
        `Element not scrolled into view after ${maxSwipes} swipes`,
        this.strategy,
      );
    });
  }

  /** Drag the page `distance` points about the middle of the screen, holding still before lifting the finger. */
  private async _dragPage(direction: VerticalDirection, distance: number, screen: ScreenSize): Promise<void> {
    const x = screen.width / 2;
    const fingerTravel = direction === 'up' ? -distance : distance;
    const startY = (screen.height - fingerTravel) / 2;
    const endY = startY + fingerTravel;
    await this.driver.gesture({
      pointers: [[
        { x, y: startY, time: 0 },
        { x, y: endY, time: SCROLL_DRAG_DURATION },
        { x, y: endY, time: SCROLL_DRAG_DURATION + SCROLL_DRAG_HOLD },
      ]],
    });
  }

  // ─── Queries: read the state right now, without waiting ──────

  /**
   * Whether a matching element is on screen right now. Doesn't wait.
   * To assert, prefer `expect(locator).toHaveCount()`, which retries.
   */
  async exists(): Promise<boolean> {
    const node = await this.resolve(0);
    return node !== null;
  }

  /**
   * Whether the element is visible right now; waits only up to `timeout`, 0 by default.
   * To assert, prefer `expect(locator).toBeVisible()`, which retries.
   */
  async isVisible(opts?: { timeout?: number }): Promise<boolean> {
    try {
      await this.waitFor({ state: 'visible', timeout: opts?.timeout ?? 0 });
      return true;
    } catch (error) {
      if (!(error instanceof LocatorError)) {
        throw error;
      }
      return false;
    }
  }

  /**
   * Whether the element is enabled right now. Doesn't wait for the state to change.
   * To assert, prefer `expect(locator).toBeEnabled()`, which retries until it passes.
   */
  async isEnabled(opts?: { timeout?: number }): Promise<boolean> {
    const node = await this.resolve(opts?.timeout ?? 0);
    return node !== null && node.isEnabled;
  }

  /**
   * Whether the element is selected right now. Doesn't wait for the state to change.
   * To assert, prefer `expect(locator).toBeSelected()`, which retries until it passes.
   */
  async isSelected(opts?: { timeout?: number }): Promise<boolean> {
    const node = await this.resolve(opts?.timeout ?? 0);
    return node !== null && node.isSelected === true;
  }

  /**
   * Whether the element has focus right now. Doesn't wait for the state to change: a tapped
   * text field takes focus a moment after the tap returns, so read right away it may be false.
   * To assert, prefer `expect(locator).toBeFocused()`, which retries until it passes.
   */
  async isFocused(opts?: { timeout?: number }): Promise<boolean> {
    const node = await this.resolve(opts?.timeout ?? 0);
    return node !== null && node.isFocused === true;
  }

  /**
   * Whether the element is checked right now. Doesn't wait for the state to change.
   * To assert, prefer `expect(locator).toBeChecked()`, which retries until it passes.
   */
  async isChecked(opts?: { timeout?: number }): Promise<boolean> {
    const node = await this.resolve(opts?.timeout ?? 0);
    return node !== null && node.isChecked === true;
  }

  /**
   * Read one element state without waiting: null when no element matches, so
   * assertions can tell "not found" apart from "found but false". Internal.
   */
  async _resolveState(state: ElementState): Promise<boolean | null> {
    const node = await this.resolve(0);
    if (node === null) {
      return null;
    }
    switch (state) {
      case 'enabled': return node.isEnabled;
      case 'checked': return node.isChecked === true;
      case 'focused': return node.isFocused === true;
      case 'selected': return node.isSelected === true;
    }
  }

  async boundingBox(opts?: { timeout?: number }): Promise<{ x: number; y: number; width: number; height: number }> {
    const node = await this.resolveVisible(opts?.timeout);
    return { x: node.bounds.x, y: node.bounds.y, width: node.bounds.width, height: node.bounds.height };
  }

  async getText(opts?: { timeout?: number }): Promise<string> {
    const node = await this.resolveVisible(opts?.timeout);
    return node.text ?? node.label ?? node.value ?? '';
  }

  async getValue(opts?: { timeout?: number }): Promise<string> {
    const node = await this.resolveVisible(opts?.timeout);
    return node.value ?? '';
  }

  async waitFor(opts?: {
    state?: 'visible' | 'hidden' | 'enabled' | 'disabled';
    timeout?: number;
  }): Promise<void> {
    await this.pollUntilState(opts?.state ?? 'visible', opts?.timeout);
  }

  // ─── Internal resolution ─────────────────────────────────────

  /** Wait for a visible node and return it. Used by getText, screenshot. */
  private async resolveVisible(timeout?: number): Promise<ViewNode> {
    const node = await this.pollUntilState('visible', timeout);
    return node!;
  }

  /** Poll until the given state is satisfied. Returns the matched node (or null for hidden/disabled). */
  private async pollUntilState(
    state: 'visible' | 'hidden' | 'enabled' | 'disabled',
    timeout?: number,
  ): Promise<ViewNode | null> {
    const effectiveTimeout = timeout ?? this.options.timeout ?? DEFAULT_TIMEOUT;
    const pollInterval = this.options.pollInterval ?? DEFAULT_POLL_INTERVAL;
    const deadline = Date.now() + effectiveTimeout;

    while (true) {
      const roots = await this.driver.getViewHierarchy();
      const node = queryAll(roots, this.strategy)[0] ?? null;

      if (checkState(node, state)) {
        return node;
      }

      if (Date.now() >= deadline) {
        throw new LocatorError(
          `Locator timed out waiting for state "${state}" after ${effectiveTimeout}ms`,
          this.strategy,
        );
      }

      await sleep(pollInterval);
    }
  }

  /** Resolve to a single actionable node (visible, enabled, stable bounds) */
  private async resolveActionable(
    timeout?: number,
  ): Promise<ViewNode> {
    const effectiveTimeout =
      timeout ?? this.options.timeout ?? DEFAULT_TIMEOUT;
    const pollInterval =
      this.options.pollInterval ?? DEFAULT_POLL_INTERVAL;
    const stabilityDelay =
      this.options.stabilityDelay ?? DEFAULT_STABILITY_DELAY;
    const deadline = Date.now() + effectiveTimeout;

    let previousBounds: Bounds | null = null;
    let lastReason = 'no matching element found';

    while (true) {
      const roots = await this.driver.getViewHierarchy();
      const node = queryAll(roots, this.strategy)[0];

      if (!node) {
        lastReason = 'no matching element found';
      } else if (!node.isVisible) {
        lastReason = 'element found but not visible';
      } else if (!node.isEnabled) {
        lastReason = 'element found but not enabled';
      } else {
        // Stability check: bounds haven't changed since last poll
        if (previousBounds && boundsEqual(previousBounds, node.bounds)) {
          return node;
        }
        previousBounds = { ...node.bounds };
        if (Date.now() >= deadline) {
          return node; // accept without stability
        }
        await sleep(stabilityDelay);
        continue;
      }

      if (Date.now() >= deadline) {
        throw new LocatorError(
          `Locator: ${lastReason} after ${effectiveTimeout}ms`,
          this.strategy,
        );
      }
      await sleep(pollInterval);
    }
  }

  /** Resolve without waiting — returns null if not found */
  private async resolve(timeout: number): Promise<ViewNode | null> {
    const deadline = Date.now() + timeout;
    const pollInterval =
      this.options.pollInterval ?? DEFAULT_POLL_INTERVAL;

    do {
      const roots = await this.driver.getViewHierarchy();
      const matches = queryAll(roots, this.strategy);
      if (matches.length > 0) {
        return matches[0];
      }
      if (timeout <= 0) {
        return null;
      }
      await sleep(pollInterval);
    } while (Date.now() < deadline);

    return null;
  }
}

const CHECKABLE_ROLES = ['checkbox', 'radio', 'switch'] as const;

function isCheckable(node: ViewNode): boolean {
  return CHECKABLE_ROLES.some((role) => matchesRole(node, role));
}

/**
 * The control a check()/uncheck() tap should land on: the innermost checkable
 * descendant (a Toggle row wraps its real Switch), else the node itself when
 * it is checkable, else null.
 */
function checkableControlOf(node: ViewNode): ViewNode | null {
  for (const child of node.children) {
    const inner = checkableControlOf(child);
    if (inner) {
      return inner;
    }
  }
  return isCheckable(node) ? node : null;
}

/** Checked state as reported on the matched element or its control (iOS Switch rows report it on both). */
function isCheckedState(node: ViewNode, control: ViewNode): boolean {
  return node.isChecked === true || control.isChecked === true;
}

function centerOf(bounds: Bounds): { x: number; y: number } {
  return {
    x: Math.round(bounds.x + bounds.width / 2),
    y: Math.round(bounds.y + bounds.height / 2),
  };
}

function boundsEqual(a: Bounds, b: Bounds): boolean {
  return (
    a.x === b.x &&
    a.y === b.y &&
    a.width === b.width &&
    a.height === b.height
  );
}

function checkState(
  node: ViewNode | null,
  state: 'visible' | 'hidden' | 'enabled' | 'disabled',
): boolean {
  switch (state) {
    case 'visible':
      return node !== null && node.isVisible;
    case 'hidden':
      return node === null || !node.isVisible;
    case 'enabled':
      return node !== null && node.isEnabled;
    case 'disabled':
      return node !== null && !node.isEnabled;
  }
}

function isWithinViewport(bounds: Bounds, screen: ScreenSize): boolean {
  return bounds.y >= 0
    && bounds.y + bounds.height <= screen.height
    && bounds.x >= 0
    && bounds.x + bounds.width <= screen.width;
}

// In the middle half of the screen, clear of the headers and tab bars at its edges
function isNearMiddle(bounds: Bounds, screen: ScreenSize): boolean {
  const { y } = centerOf(bounds);
  return y >= screen.height / 4 && y <= (screen.height * 3) / 4;
}

function swipeDirectionToReveal(bounds: Bounds, screen: ScreenSize): VerticalDirection {
  const bottomY = bounds.y + bounds.height;
  // Element extends below the viewport → swipe up (scroll down) to reveal it
  if (bottomY > screen.height) {
    return 'up';
  }
  // Element is above the viewport → swipe down (scroll up) to reveal it
  return 'down';
}

export class LocatorError extends Error {
  constructor(
    message: string,
    public readonly strategy: LocatorStrategy,
  ) {
    super(message);
    this.name = 'LocatorError';
  }
}
