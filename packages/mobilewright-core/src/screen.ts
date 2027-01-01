import { writeFileSync, mkdirSync } from 'node:fs';
import { dirname } from 'node:path';
import type {
  GestureSequence,
  HardwareButton,
  MobilewrightDriver,
  ScreenshotOptions,
  SwipeDirection,
  SwipeOptions,
  ViewNode,
} from '@mobilewright/protocol';
import { Locator, type LocatorOptions, type StepFn } from './locator.js';
import { runStep } from './stackTrace.js';
import { WebViewLocator } from './webview-locator.js';
import type { Role } from './query-engine.js';
import { findDialog, type Dialog, type DialogHandler } from './dialog.js';
import { sleep } from './sleep.js';
import { Keyboard } from './keyboard.js';

const DEFAULT_TIMEOUT = 5_000;
const DEFAULT_POLL_INTERVAL = 100;

export interface GetByWebViewOptions {
  /** Match a web view whose native testId (accessibility id / resource-id) equals this. */
  testId?: string;
}

export type DialogPredicate = (dialog: Dialog) => boolean;

export interface WaitForDialogOptions {
  predicate?: DialogPredicate;
  /** Maximum time to wait in ms. Default: the action timeout (5000). */
  timeout?: number;
}

export class Screen {
  /** The on-screen keyboard. */
  readonly keyboard: Keyboard;

  private readonly root: Locator;
  private readonly driver: MobilewrightDriver;
  private readonly dialogDriver: MobilewrightDriver;
  private dialogHandlers: DialogHandler[] = [];
  // key of the dialog last reported, so each dialog fires 'dialog' once rather than on every poll
  private lastDialogKey: string | undefined;
  // counts changes of lastDialogKey, so that a tap or a read never drops a key set after it started
  private dialogKeyChanges = 0;
  // counts taps on dialog buttons, so a poll can tell that the screen it read is from before the latest one
  private dialogTaps = 0;

  constructor(
    private readonly rawDriver: MobilewrightDriver,
    private readonly locatorDefaults: LocatorOptions = {},
  ) {
    // Every locator poll and expect() retry fetches the view tree through this driver,
    // so that is where dialogs get spotted, at no extra cost per poll.
    this.driver = new Proxy(rawDriver, {
      get: (target, prop) => {
        if (prop === 'getViewHierarchy') {
          return () => this.viewTreeHandlingDialogs();
        }
        const value = Reflect.get(target, prop, target);
        return typeof value === 'function' ? value.bind(target) : value;
      },
    });
    this.root = Locator.root(this.driver, locatorDefaults);
    this.keyboard = new Keyboard(this.driver, (title, fn, subtitle) => this._step(title, fn, subtitle));
    // Dialog buttons are tapped through this driver: an answered dialog that shows up again is a new event.
    this.dialogDriver = new Proxy(rawDriver, {
      get: (target, prop) => {
        if (prop === 'tap') {
          return async (x: number, y: number) => {
            const keyChangesBeforeTap = this.dialogKeyChanges;
            try {
              await target.tap(x, y);
            } finally {
              // another poll may have reported the next dialog already; that one keeps its key
              if (this.dialogKeyChanges === keyChangesBeforeTap) {
                this.setLastDialogKey(undefined);
              }
              this.dialogTaps++;
            }
          };
        }
        const value = Reflect.get(target, prop, target);
        return typeof value === 'function' ? value.bind(target) : value;
      },
    });
  }

  // ─── Dialogs ──────────────────────────────────────────────────

  /**
   * Listen for alerts and permission dialogs. Dialogs are detected while an action or
   * expect() polls the screen; the handler should call dialog.accept(), dismiss() or tap().
   * Without a listener, dialogs are left alone.
   */
  on(event: 'dialog', handler: DialogHandler): this {
    this.dialogHandlers = [...this.dialogHandlers, handler];
    return this;
  }

  once(event: 'dialog', handler: DialogHandler): this {
    const wrapper: DialogHandler = (dialog) => {
      this.off(event, wrapper);
      return handler(dialog);
    };
    return this.on(event, wrapper);
  }

  off(event: 'dialog', handler: DialogHandler): this {
    this.dialogHandlers = this.dialogHandlers.filter((h) => h !== handler);
    return this;
  }

  /**
   * Wait for the next dialog, like Playwright's page.waitForEvent('dialog'). Start waiting before the
   * action that opens it; the dialog is left for you to accept or dismiss. Unlike a browser, the device
   * doesn't push dialog events, so this polls the screen until a dialog shows up.
   */
  async waitForEvent(event: 'dialog', optionsOrPredicate?: DialogPredicate | WaitForDialogOptions): Promise<Dialog> {
    const options = typeof optionsOrPredicate === 'function' ? { predicate: optionsOrPredicate } : optionsOrPredicate ?? {};
    const timeout = options.timeout ?? this.locatorDefaults.timeout ?? DEFAULT_TIMEOUT;
    const pollInterval = this.locatorDefaults.pollInterval ?? DEFAULT_POLL_INTERVAL;
    let found: Dialog | undefined;
    const handler: DialogHandler = (dialog) => {
      if (!found && (options.predicate?.(dialog) ?? true)) {
        found = dialog;
      }
    };
    this.on(event, handler);
    try {
      const deadline = Date.now() + timeout;
      while (!found) {
        if (Date.now() > deadline) {
          throw new Error(`Timeout ${timeout}ms exceeded while waiting for event "${event}"`);
        }
        await this.viewTreeHandlingDialogs();
        if (!found) {
          await sleep(pollInterval);
        }
      }
      return found;
    } finally {
      this.off(event, handler);
    }
  }

  private async viewTreeHandlingDialogs(): Promise<ViewNode[]> {
    const dialogTapsBeforeRead = this.dialogTaps;
    const keyChangesBeforeRead = this.dialogKeyChanges;
    const roots = await this.rawDriver.getViewHierarchy();
    if (this.dialogHandlers.length === 0) {
      return roots;
    }
    const dialog = findDialog(roots, this.dialogDriver);
    if (!dialog) {
      // another poll may have reported a dialog that opened after this read started; that one keeps its key
      if (this.dialogKeyChanges === keyChangesBeforeRead) {
        this.setLastDialogKey(undefined);
      }
      return roots;
    }
    if (this.dialogTaps !== dialogTapsBeforeRead) {
      // a dialog was answered during this read, so what it shows may be gone: read again, without reporting it
      return this.rawDriver.getViewHierarchy();
    }
    if (dialog.key === this.lastDialogKey) {
      return roots;
    }
    this.setLastDialogKey(dialog.key);
    await this.emitDialog(dialog);
    return this.rawDriver.getViewHierarchy();
  }

  private setLastDialogKey(key: string | undefined): void {
    this.lastDialogKey = key;
    this.dialogKeyChanges++;
  }

  private async emitDialog(dialog: Dialog): Promise<void> {
    for (const handler of this.dialogHandlers) {
      await handler(dialog);
    }
  }

  setStepFn(fn: StepFn): void {
    this.root._stepFn = fn;
  }

  private async _step<T>(title: string, fn: () => Promise<T>, subtitle?: string): Promise<T> {
    return runStep(this.root._stepFn, title, fn, subtitle === undefined ? undefined : { subtitle });
  }

  // ─── Locator factories (delegated to root locator) ─────────

  getByLabel(label: string, opts?: { exact?: boolean }): Locator {
    return this.root.getByLabel(label, opts);
  }

  getByTestId(testId: string): Locator {
    return this.root.getByTestId(testId);
  }

  getByText(text: string | RegExp, opts?: { exact?: boolean }): Locator {
    return this.root.getByText(text, opts);
  }

  getByType(type: string): Locator {
    return this.root.getByType(type);
  }

  getByRole(role: Role, opts?: { name?: string | RegExp }): Locator {
    return this.root.getByRole(role, opts);
  }

  getByPlaceholder(placeholder: string, opts?: { exact?: boolean }): Locator {
    return this.root.getByPlaceholder(placeholder, opts);
  }

  getByWebView(opts?: GetByWebViewOptions): WebViewLocator {
    const loc = new WebViewLocator(
      this.driver,
      { kind: 'chain', parent: { kind: 'root' }, child: { kind: 'webview', testId: opts?.testId } },
      this.locatorDefaults,
    );
    loc._stepFn = this.root._stepFn;
    return loc;
  }

  // ─── Direct screen actions ──────────────────────────────────

  async screenshot(opts?: ScreenshotOptions): Promise<Buffer> {
    return this._step('Screenshot', async () => {
      const buffer = await this.driver.screenshot(opts);
      if (opts?.path) {
        mkdirSync(dirname(opts.path), { recursive: true });
        writeFileSync(opts.path, buffer);
      }
      return buffer;
    });
  }

  async swipe(
    direction: SwipeDirection,
    opts?: SwipeOptions,
  ): Promise<void> {
    return this._step(`Swipe ${direction}`, () => this.driver.swipe(direction, opts));
  }

  async pressButton(button: HardwareButton): Promise<void> {
    return this._step('Press button', () => this.driver.pressButton(button), button);
  }

  async tap(x: number, y: number): Promise<void> {
    return this._step('Tap', () => this.driver.tap(x, y), pointText(x, y));
  }

  async doubleTap(x: number, y: number): Promise<void> {
    return this._step('Double tap', () => this.driver.doubleTap(x, y), pointText(x, y));
  }

  async longPress(x: number, y: number, duration?: number): Promise<void> {
    return this._step('Long press', () => this.driver.longPress(x, y, duration), pointText(x, y));
  }

  async gesture(sequence: GestureSequence): Promise<void> {
    return this._step('Gesture', () => this.driver.gesture(sequence));
  }

  async goBack(): Promise<void> {
    return this._step('Go back', () => this.driver.pressButton('BACK'));
  }
  
  // ─── View tree ──────────────────────────────────────────────────

  async viewTree(): Promise<ViewNode[]> {
    return this.driver.getViewHierarchy();
  }
}

// A screen point as a step subtitle.
function pointText(x: number, y: number): string {
  return `(${x}, ${y})`;
}
