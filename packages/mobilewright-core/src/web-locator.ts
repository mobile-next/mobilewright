import createDebug from 'debug';
import type { Locator, FrameLocator } from '@playwright/test';
import type { Bounds, WebViewSession } from '@mobilewright/protocol';
import type { FillOptions, StepFn } from './locator.js';
import { retryUntil } from './poll.js';
import { sleep } from './sleep.js';
import { runStep, typedTextInTitle } from './stackTrace.js';
import {
  getByRoleSelector,
  getByTextSelector,
  getByLabelSelector,
  getByPlaceholderSelector,
  getByAltTextSelector,
  getByTitleSelector,
  getByTestIdSelector,
  TEST_ID_ATTR,
  evaluateWithEngine,
  scopedEngineExpr,
  FRAME_IS_VISIBLE,
} from './playwright-engine.js';
import { buildExpectEvaluate, missingElementVerdict, type FrameExpectParams, type ExpectResult, type ExpectedTextValue } from './web-expect-matcher.js';

const DEFAULT_TIMEOUT = 5_000;
const EXPECT_POLL_INTERVAL = 100;
// How long pressSequentially() waits for a tapped field to take keyboard focus, and how often it looks.
const FOCUS_TIMEOUT = 1_500;
const FOCUS_POLL_INTERVAL = 150;

// Device-level input for a webview page: where the webview sits on screen, and
// native taps and typing. Present when the page comes from
// screen.getByWebView().page(); tap() and fill() use it to send real input.
export interface WebViewNativeInput {
  // The webview's bounds in the driver's screen coordinates.
  bounds(): Promise<Bounds>;
  tap(x: number, y: number): Promise<void>;
  typeText(text: string): Promise<void>;
}

// In-page body (with `el` bound to the element) that scrolls the element into
// view and returns its center in the top window's CSS pixels — adding the
// offsets of any iframes it sits in — plus the top window's CSS width, which
// maps CSS pixels onto the webview's native bounds.
export const SCREEN_POINT_BODY = `if (!el) { return null; }
  el.scrollIntoView({ block: 'center', inline: 'center' });
  const r = el.getBoundingClientRect();
  let x = r.left + r.width / 2;
  let y = r.top + r.height / 2;
  let win = el.ownerDocument.defaultView;
  while (win && win !== window && win.frameElement) {
    const frame = win.frameElement;
    const f = frame.getBoundingClientRect();
    x += f.left + frame.clientLeft;
    y += f.top + frame.clientTop;
    win = win.parent;
  }
  return { x, y, viewportWidth: window.innerWidth };`;

// The options Playwright's web-first matchers pass to Locator._expect(), and the
// result shape they read back (see playwright/lib/matchers). Mirrors
// playwright-core's private contract (pinned to 1.58.2) so `expect()` from
// @playwright/test can drive a MobileWebViewLocator directly.
interface PlaywrightExpectOptions {
  isNot?: boolean;
  timeout?: number;
  expectedText?: ExpectedTextValue[];
  expectedNumber?: number;
  expectedValue?: unknown;
  expressionArg?: unknown;
}

interface PlaywrightExpectResult {
  matches: boolean;
  received?: unknown;
  timedOut: boolean;
}

const debug = createDebug('mw:web-locator');

// Playwright's injected engine throws this when a strict selector matches >1
// element. Detected by message text because it crosses the in-page boundary as
// a plain serialized error.
function isStrictModeViolation(e: unknown): boolean {
  const message = e instanceof Error ? e.message : String(e);
  return message.includes('strict mode violation');
}

// In-page statement that assigns `newValueExpr` to `el` the way Playwright
// does: through the prototype's native `value` setter. React and similar
// frameworks replace the element's own `value` property with a tracker;
// a plain `el.value = …` bypasses it and the following 'input' event is then
// ignored, so a controlled component never sees the new value. Contenteditable
// elements have no value and take the text as content instead.
function assignValueScript(newValueExpr: string): string {
  return `{ const next = ${newValueExpr}; `
    + 'if (el.isContentEditable) { el.textContent = next; } '
    + 'else { const desc = Object.getOwnPropertyDescriptor(Object.getPrototypeOf(el), \'value\'); '
    + 'if (desc && desc.set) { desc.set.call(el, next); } else { el.value = next; } } }';
}

const KEY_CODES: Record<string, number> = {
  Backspace: 8, Tab: 9, Enter: 13, Escape: 27, ' ': 32, Space: 32,
  ArrowLeft: 37, ArrowUp: 38, ArrowRight: 39, ArrowDown: 40, Delete: 46,
};

// Playwright key syntax: "Shift+Enter", "Control+a", "Meta+ArrowLeft", "a".
// A trailing "+" is the key itself: "+" and "Shift++" both press "+".
function parseKeyChord(chord: string): { key: string; alt: boolean; ctrl: boolean; meta: boolean; shift: boolean } {
  const plusIsKey = chord.endsWith('+');
  const parts = (plusIsKey ? chord.slice(0, -1) : chord).split('+');
  const lastPart = parts.pop() ?? chord;
  const key = plusIsKey ? '+' : lastPart;
  const has = (name: string): boolean => parts.includes(name);
  return {
    key,
    alt: has('Alt'),
    ctrl: has('Control') || has('ControlOrMeta'),
    meta: has('Meta') || has('ControlOrMeta'),
    shift: has('Shift'),
  };
}

// In-page statements for press(): dispatch keydown/keypress/keyup with the
// fields handlers inspect, then perform the key's default action ourselves —
// a synthetic (untrusted) KeyboardEvent never triggers the browser's own:
// Enter submits the field's form (or inserts a newline in a textarea, or
// activates a button), Backspace deletes, printable keys insert their
// character. Handlers can still veto via preventDefault() on keydown. Only
// text-entry inputs, textareas and contenteditable elements that are not
// read-only take text; Backspace honors the caret and selection.
export function pressKeyScript(chord: string): string {
  const { key, alt, ctrl, meta, shift } = parseKeyChord(chord);
  const keyCode = KEY_CODES[key] ?? (key.length === 1 ? key.toUpperCase().charCodeAt(0) : 0);
  const code = key.length === 1 ? (/[a-z]/i.test(key) ? `Key${key.toUpperCase()}` : /[0-9]/.test(key) ? `Digit${key}` : '') : key;
  const init = `{ key: ${JSON.stringify(key)}, code: ${JSON.stringify(code)}, keyCode: ${keyCode}, which: ${keyCode}, `
    + `altKey: ${alt}, ctrlKey: ${ctrl}, metaKey: ${meta}, shiftKey: ${shift}, bubbles: true, cancelable: true }`;
  return `const init = ${init};
const keyDownAllowed = el.dispatchEvent(new KeyboardEvent('keydown', init));
const keyPressAllowed = keyDownAllowed && init.key.length === 1
  ? el.dispatchEvent(new KeyboardEvent('keypress', { ...init, charCode: init.key.charCodeAt(0) }))
  : keyDownAllowed;
if (keyPressAllowed && !init.defaultPrevented) {
  const tag = el.tagName;
  const textInputTypes = ['text', 'search', 'email', 'url', 'tel', 'password', 'number'];
  const editable = el.isContentEditable
    || ((tag === 'TEXTAREA' || (tag === 'INPUT' && textInputTypes.includes(el.type))) && !el.readOnly);
  const desc = Object.getOwnPropertyDescriptor(Object.getPrototypeOf(el), 'value');
  const current = () => el.isContentEditable ? (el.textContent || '') : (el.value || '');
  const assignValue = (v) => { if (el.isContentEditable) { el.textContent = v; } else if (desc && desc.set) { desc.set.call(el, v); } else { el.value = v; } };
  const fireInput = () => el.dispatchEvent(new Event('input', { bubbles: true }));
  const setValue = (v) => { assignValue(v); fireInput(); };
  const plain = !init.altKey && !init.ctrlKey && !init.metaKey;
  if (init.key === 'Enter') {
    if (editable && (tag === 'TEXTAREA' || el.isContentEditable)) { setValue(current() + '\\n'); }
    else if (!init.shiftKey && tag === 'INPUT' && el.form) { if (el.form.requestSubmit) { el.form.requestSubmit(); } else { el.form.submit(); } }
    else if (!init.shiftKey && (tag === 'BUTTON' || tag === 'A' || el.getAttribute('role') === 'button')) { el.click(); }
  } else if (init.key === 'Backspace' && editable && plain) {
    // email/number inputs report a null selection; contenteditable has none
    const hasCaret = !el.isContentEditable && typeof el.selectionStart === 'number' && typeof el.selectionEnd === 'number';
    if (hasCaret) {
      const value = current();
      const start = el.selectionStart;
      const end = el.selectionEnd;
      const from = start === end ? Math.max(0, start - 1) : start;
      assignValue(value.slice(0, from) + value.slice(end));
      el.setSelectionRange(from, from);
      fireInput();
    } else {
      setValue(current().slice(0, -1));
    }
  } else if ((init.key === ' ' || init.key === 'Space') && plain) {
    if (tag === 'BUTTON' || (tag === 'INPUT' && (el.type === 'checkbox' || el.type === 'radio'))) { el.click(); }
    else if (editable) { setValue(current() + ' '); }
  } else if (init.key.length === 1 && editable && plain) {
    setValue(current() + init.key);
  }
}
el.dispatchEvent(new KeyboardEvent('keyup', init));`;
}

export class MobileWebViewLocator {
  // Playwright's web-first matchers gate on `receiver._apiName` (see expectTypes
  // in playwright/lib/matchers/expect.js), a plain instance property every real
  // Locator sets in its constructor. Report it so expect() from @playwright/test
  // accepts a MobileWebViewLocator.
  _apiName = 'Locator';
  _stepFn: StepFn | null = null;
  _nativeInput: WebViewNativeInput | null = null;

  constructor(
    protected readonly session: WebViewSession,
    // A Playwright selector string (e.g. 'internal:role=button[name="OK"i]' or a
    // raw CSS selector). Resolved in-page by the imported Playwright engine.
    protected readonly selector: string,
  ) {}

  // Build a MobileWebViewLocator from a selector, carrying step instrumentation forward.
  private derive(selector: string): MobileWebViewLocator {
    const loc = new MobileWebViewLocator(this.session, selector);
    loc._stepFn = this._stepFn;
    loc._nativeInput = this._nativeInput;
    return loc;
  }

  // Compose a child selector within this locator's scope, Playwright-style.
  private child(childSelector: string): MobileWebViewLocator {
    return this.derive(`${this.selector} >> ${childSelector}`);
  }

  private async _step<T>(title: string, fn: () => Promise<T>): Promise<T> {
    return runStep(this._stepFn, title, fn);
  }

  // In-page expression built by `build` from the engine and document that own
  // this locator's selector — the page's own, or an iframe's when the locator
  // came through frameLocator()/contentFrame(). Evaluates to `frameMissing` when
  // an iframe on the path is absent.
  private scoped(build: (is: string, doc: string, sel: string) => string, frameMissing: string): string {
    return scopedEngineExpr(this.selector, build, frameMissing);
  }

  // JS expression resolving to the first match via the imported Playwright
  // engine. strict=true: a selector matching >1 element throws a strict-mode
  // violation in-page, matching Playwright's strict locators.
  private firstEl(): string {
    return this.scoped((is, doc, sel) => `${is}.querySelector(${is}.parseSelector(${sel}), ${doc}, true)`, 'null');
  }

  private firstElExpr(body: string): string {
    return `(() => { const el = ${this.firstEl()}; ${body} })()`;
  }

  // Every engine-dependent evaluate goes through here so it self-heals: if a
  // page-initiated navigation dropped window.__mwInjected, the engine is
  // re-injected and the call retried once.
  private evalEngine<T = void>(expr: string): Promise<T> {
    return evaluateWithEngine<T>(this.session, expr);
  }

  private evalOnFirst<T = void>(body: string): Promise<T> {
    return this.evalEngine<T>(this.firstElExpr(body));
  }

  // Run a mutating action against the first match. Throws in-page when the
  // element is absent so the action rejects instead of silently no-op'ing.
  private actOnFirst(action: string, what: string): Promise<void> {
    const notFound = JSON.stringify(`${what}: element not found`);
    return this.evalEngine<void>(
      `(() => { const el = ${this.firstEl()}; if (!el) { throw new Error(${notFound}); } ${action} })()`,
    );
  }

  // Poll a boolean predicate, retrying until true or timeout. timeout 0 checks
  // once. Transient errors (missing element, mid-navigation) count as false, but
  // strict-mode violations propagate — matching Playwright's isVisible.
  private async pollBoolean(js: string, timeout: number, what: string): Promise<boolean> {
    const read = async (): Promise<boolean> => {
      try {
        return await this.evalEngine<boolean>(js);
      } catch (e) {
        if (isStrictModeViolation(e)) { throw e; }
        const message = e instanceof Error ? e.message : String(e);
        debug('"%s" check evaluation failed, treating as false: %s', what, message);
        return false;
      }
    };
    if (timeout === 0) {
      return read();
    }
    try {
      let result = false;
      await retryUntil(
        async () => { result = await read(); return result; },
        (v) => v,
        timeout,
        `MobileWebViewLocator: timed out waiting for element to be ${what}`,
      );
      return result;
    } catch (e) {
      if (isStrictModeViolation(e)) { throw e; }
      return false;
    }
  }

  // Resolve the element (waiting up to timeout) and read an injected element
  // state. Throws "<what>: element not found" when no element resolves —
  // matching Playwright's isEnabled/isChecked, which require an attached element.
  private async readElementState(state: 'enabled' | 'checked', timeout: number, what: string): Promise<boolean> {
    const stateArg = JSON.stringify(state);
    const js = this.scoped(
      (is, doc, sel) => `(() => { const is = ${is}; const el = is.querySelector(is.parseSelector(${sel}), ${doc}, true); if (!el) { return null; } return is.elementState(el, ${stateArg}, ${FRAME_IS_VISIBLE}).matches; })()`,
      'null',
    );
    let result = false;
    await retryUntil(
      async () => {
        const matches = await this.evalEngine<boolean | null>(js);
        if (matches === null) { return false; }
        result = matches;
        return true;
      },
      (found) => found,
      timeout,
      `${what}: element not found`,
    );
    return result;
  }

  // Wait for the element to be attached (Playwright's value readers do not
  // require visibility: an empty <span> or a display:none node is still
  // readable), then return a value read from it.
  private async readFromFirst<T>(valueExpr: string, opts?: { timeout?: number }): Promise<T> {
    await this.pollUntilAttached(opts?.timeout ?? DEFAULT_TIMEOUT);
    return this.evalOnFirst<T>(`return ${valueExpr};`);
  }

  private async readStringProp(prop: string, opts?: { timeout?: number }): Promise<string> {
    return this.readFromFirst<string>(`el?.${prop} ?? ''`, opts);
  }

  // ─── Chaining ────────────────────────────────────────────────

  locator(selector: string): MobileWebViewLocator {
    return this.child(selector);
  }

  getByRole(role: string, opts?: { name?: string | RegExp; exact?: boolean }): MobileWebViewLocator {
    return this.child(getByRoleSelector(role, { name: opts?.name, exact: opts?.exact }));
  }

  getByText(text: string | RegExp, opts?: { exact?: boolean }): MobileWebViewLocator {
    return this.child(getByTextSelector(text, { exact: opts?.exact }));
  }

  getByLabel(label: string | RegExp, opts?: { exact?: boolean }): MobileWebViewLocator {
    return this.child(getByLabelSelector(label, { exact: opts?.exact }));
  }

  getByPlaceholder(text: string | RegExp, opts?: { exact?: boolean }): MobileWebViewLocator {
    return this.child(getByPlaceholderSelector(text, { exact: opts?.exact }));
  }

  getByTestId(testId: string): MobileWebViewLocator {
    return this.child(getByTestIdSelector(TEST_ID_ATTR, testId));
  }

  getByAltText(text: string | RegExp): MobileWebViewLocator {
    return this.child(getByAltTextSelector(text));
  }

  getByTitle(text: string | RegExp): MobileWebViewLocator {
    return this.child(getByTitleSelector(text));
  }

  // ─── Frames ──────────────────────────────────────────────────

  // This locator points at an <iframe>; locate elements inside its document.
  contentFrame(): MobileWebViewFrameLocator {
    return new MobileWebViewFrameLocator(this, this.derive(`${this.selector} >> internal:control=enter-frame`));
  }

  frameLocator(selector: string): MobileWebViewFrameLocator {
    return this.locator(selector).contentFrame();
  }

  // ─── Collection ──────────────────────────────────────────────

  first(): MobileWebViewLocator {
    return this.nth(0);
  }

  last(): MobileWebViewLocator {
    return this.nth(-1);
  }

  nth(index: number): MobileWebViewLocator {
    return this.derive(`${this.selector} >> nth=${index}`);
  }

  async count(): Promise<number> {
    return this.evalEngine<number>(
      this.scoped((is, doc, sel) => `${is}.querySelectorAll(${is}.parseSelector(${sel}), ${doc}).length`, '0'),
    );
  }

  // Aliases matching native Locator's API so LocatorAssertions works with MobileWebViewLocator
  async getText(opts?: { timeout?: number }): Promise<string> {
    return this.textContent(opts);
  }

  async getValue(opts?: { timeout?: number }): Promise<string> {
    return this.inputValue(opts);
  }

  async all(): Promise<MobileWebViewLocator[]> {
    const n = await this.count();
    return Array.from({ length: n }, (_, i) => this.nth(i));
  }

  // ─── State queries ───────────────────────────────────────────

  async isVisible(opts?: { timeout?: number }): Promise<boolean> {
    const js = this.scoped(
      (is, doc, sel) => `(() => { const is = ${is}; const el = is.querySelector(is.parseSelector(${sel}), ${doc}, true); if (!el) { return false; } return is.elementState(el, 'visible', ${FRAME_IS_VISIBLE}).matches; })()`,
      'false',
    );
    return this.pollBoolean(js, opts?.timeout ?? DEFAULT_TIMEOUT, 'visible');
  }

  async isHidden(opts?: { timeout?: number }): Promise<boolean> {
    const visible = await this.isVisible({ timeout: opts?.timeout ?? 0 });
    return !visible;
  }

  async isEnabled(opts?: { timeout?: number }): Promise<boolean> {
    return this.readElementState('enabled', opts?.timeout ?? 0, 'locator.isEnabled()');
  }

  async isDisabled(opts?: { timeout?: number }): Promise<boolean> {
    const enabled = await this.isEnabled(opts);
    return !enabled;
  }

  async isChecked(opts?: { timeout?: number }): Promise<boolean> {
    return this.readElementState('checked', opts?.timeout ?? 0, 'locator.isChecked()');
  }

  // ─── Value queries ───────────────────────────────────────────

  async textContent(opts?: { timeout?: number }): Promise<string> {
    return this.readStringProp('textContent', opts);
  }

  async innerText(opts?: { timeout?: number }): Promise<string> {
    return this.readStringProp('innerText', opts);
  }

  async innerHTML(opts?: { timeout?: number }): Promise<string> {
    return this.readStringProp('innerHTML', opts);
  }

  async inputValue(opts?: { timeout?: number }): Promise<string> {
    return this.readStringProp('value', opts);
  }

  async getAttribute(name: string, opts?: { timeout?: number }): Promise<string | null> {
    return this.readFromFirst<string | null>(`el ? el.getAttribute(${JSON.stringify(name)}) : null`, opts);
  }

  async boundingBox(opts?: { timeout?: number }): Promise<Bounds | null> {
    const timeout = opts?.timeout ?? DEFAULT_TIMEOUT;
    await this.pollUntilVisible(timeout);
    return this.evalOnFirst<Bounds | null>(
      'if (!el) return null; const r = el.getBoundingClientRect(); return { x: r.left, y: r.top, width: r.width, height: r.height };',
    );
  }

  async waitFor(opts?: { state?: 'visible' | 'hidden' | 'attached' | 'detached'; timeout?: number }): Promise<void> {
    const state = opts?.state ?? 'visible';
    const timeout = opts?.timeout ?? DEFAULT_TIMEOUT;
    await retryUntil(
      async () => {
        const n = await this.count();
        const visible = n > 0 && await this.isVisible({ timeout: 0 });
        switch (state) {
          case 'visible': return visible;
          case 'hidden': return !visible;
          case 'attached': return n > 0;
          case 'detached': return n === 0;
        }
      },
      (result) => result,
      timeout,
      `MobileWebViewLocator: timed out waiting for state "${state}"`,
    );
  }

  // ─── Actions ─────────────────────────────────────────────────

  // A real touch: a native tap at the element's on-screen center, so the page
  // gets trusted touch, pointer and click events. Needs a page from
  // screen.getByWebView().page(); click() stays a synthetic el.click().
  async tap(opts?: { timeout?: number }): Promise<void> {
    return this._step('locator.tap()', () => this.nativeTap(opts?.timeout ?? DEFAULT_TIMEOUT));
  }

  async click(opts?: { timeout?: number }): Promise<void> {
    return this._step('locator.click()', async () => {
      await this.pollActionable(['visible', 'enabled'], opts?.timeout ?? DEFAULT_TIMEOUT);
      await this.actOnFirst('el.click();', 'locator.click()');
    });
  }

  // Sets the value in-page, like Playwright's fill(): no tap, no keyboard. For
  // real key events, use pressSequentially().
  async fill(text: string, opts?: FillOptions): Promise<void> {
    return this._step(`locator.fill(${typedTextInTitle(text, opts?.mask)})`, async () => {
      await this.pollUntilVisible(opts?.timeout ?? DEFAULT_TIMEOUT);
      await this.actOnFirst(
        `el.focus(); ${assignValueScript(JSON.stringify(text))} el.dispatchEvent(new Event('input', { bubbles: true })); el.dispatchEvent(new Event('change', { bubbles: true }));`,
        'locator.fill()',
      );
    });
  }

  async clear(opts?: FillOptions): Promise<void> {
    return this.fill('', opts);
  }

  // Real typing: tap the field natively, wait for keyboard focus (tapping once
  // more if it does not come), then send the keys one by one through the device
  // keyboard. Like Playwright, it appends: call clear() first to replace.
  async pressSequentially(text: string, opts?: FillOptions & { delay?: number }): Promise<void> {
    return this._step(`locator.pressSequentially(${typedTextInTitle(text, opts?.mask)})`, async () => {
      const native = this.requireNativeInput('locator.pressSequentially()');
      await this.tapUntilFocused(opts?.timeout ?? DEFAULT_TIMEOUT);
      for (const key of Array.from(text)) {
        await native.typeText(key);
        if (opts?.delay) {
          await sleep(opts.delay);
        }
      }
    });
  }

  async type(text: string, opts?: FillOptions): Promise<void> {
    return this._step(`locator.type(${typedTextInTitle(text, opts?.mask)})`, async () => {
      await this.pollUntilVisible(opts?.timeout ?? DEFAULT_TIMEOUT);
      await this.actOnFirst(
        `el.focus(); ${assignValueScript(`(el.value || '') + ${JSON.stringify(text)}`)} el.dispatchEvent(new Event('input', { bubbles: true }));`,
        'locator.type()',
      );
    });
  }

  async press(key: string, opts?: { timeout?: number }): Promise<void> {
    return this._step(`locator.press(${JSON.stringify(key)})`, async () => {
      await this.pollActionable(['visible', 'enabled'], opts?.timeout ?? DEFAULT_TIMEOUT);
      await this.actOnFirst(pressKeyScript(key), 'locator.press()');
    });
  }

  async focus(): Promise<void> {
    return this._step('locator.focus()', async () => {
      await this.actOnFirst('el.focus();', 'locator.focus()');
    });
  }

  async hover(): Promise<void> {
    return this._step('locator.hover()', async () => {
      await this.pollUntilVisible(DEFAULT_TIMEOUT);
      await this.actOnFirst('el.dispatchEvent(new MouseEvent("mouseover", { bubbles: true })); el.dispatchEvent(new MouseEvent("mouseenter", { bubbles: true }));', 'locator.hover()');
    });
  }

  async scrollIntoViewIfNeeded(): Promise<void> {
    return this._step('locator.scrollIntoViewIfNeeded()', async () => {
      await this.actOnFirst('el.scrollIntoView({ block: "nearest" });', 'locator.scrollIntoViewIfNeeded()');
    });
  }

  // ─── Private helpers ─────────────────────────────────────────

  // The page's device input, or a clear error naming `what` when there is none
  // (a page built directly on a WebViewSession has no device to tap or type on).
  private requireNativeInput(what: string): WebViewNativeInput {
    if (!this._nativeInput) {
      throw new Error(`${what}: needs the page from screen.getByWebView().page() for a real touch or keyboard; use click() or fill() for in-page input`);
    }
    return this._nativeInput;
  }

  // Tap the element's on-screen center natively, once it is visible, enabled
  // and not moving. The CSS point is scaled by the webview's native width over
  // its CSS viewport width.
  private async nativeTap(timeout: number): Promise<void> {
    const native = this.requireNativeInput('locator.tap()');
    await this.pollActionable(['visible', 'enabled', 'stable'], timeout);
    const point = await this.evalOnFirst<{ x: number; y: number; viewportWidth: number } | null>(SCREEN_POINT_BODY);
    if (!point) {
      throw new Error('locator.tap(): element not found');
    }
    const box = await native.bounds();
    if (!(box.width > 0) || !(point.viewportWidth > 0)) {
      throw new Error('locator.tap(): the webview has no valid on-screen size to map the tap onto');
    }
    const scale = box.width / point.viewportWidth;
    await native.tap(Math.round(box.x + point.x * scale), Math.round(box.y + point.y * scale));
  }

  // Whether the element has keyboard focus, polling for up to FOCUS_TIMEOUT:
  // a tapped field can take a moment to focus on a slow device.
  private async hasFocus(): Promise<boolean> {
    const deadline = Date.now() + FOCUS_TIMEOUT;
    while (true) {
      const focused = await this.evalOnFirst<boolean>('return !!el && el.ownerDocument.activeElement === el;').catch(() => false);
      if (focused || Date.now() >= deadline) {
        return focused;
      }
      await sleep(FOCUS_POLL_INTERVAL);
    }
  }

  // Tap the element natively until it has keyboard focus: a slow device can
  // drop the first tap, and keys typed before focus would go elsewhere.
  private async tapUntilFocused(timeout: number): Promise<void> {
    await this.nativeTap(timeout);
    const focused = await this.hasFocus();
    if (focused) {
      return;
    }
    await this.nativeTap(timeout);
    const focusedOnRetry = await this.hasFocus();
    if (!focusedOnRetry) {
      throw new Error('locator.pressSequentially(): the field did not take keyboard focus after 2 taps');
    }
  }

  // Poll Playwright's own checkElementStates until the element satisfies all the
  // given states (it returns undefined when they all pass). Used by click to
  // gate on visible+enabled before a synthetic dispatch (slice-1 behavior).
  private async pollActionable(states: string[], timeout: number): Promise<void> {
    const list = JSON.stringify(states);
    const js = this.scoped(
      (is, doc, sel) => `(async () => { const is = ${is}; const el = is.querySelector(is.parseSelector(${sel}), ${doc}, true); if (!el) { return false; } const missing = await is.checkElementStates(el, ${list}, ${FRAME_IS_VISIBLE}); return missing === undefined; })()`,
      'false',
    );
    await retryUntil(
      () => this.evalEngine<boolean>(js),
      (ready) => ready,
      timeout,
      'MobileWebViewLocator: timed out waiting for element to be actionable',
    );
  }

  // Wait until the selector resolves to an element (strict mode still applies).
  // The injected querySelector yields undefined, not null, for a miss.
  private async pollUntilAttached(timeout: number): Promise<void> {
    const js = `Boolean(${this.firstEl()})`;
    await retryUntil(
      () => this.pollBoolean(js, 0, 'attached'),
      (attached) => attached,
      timeout,
      'MobileWebViewLocator: timed out waiting for element to be attached',
    );
  }

  private async pollUntilVisible(timeout: number): Promise<void> {
    await retryUntil(
      () => this.isVisible({ timeout: 0 }),
      (v) => v,
      timeout,
      'MobileWebViewLocator: timed out waiting for element to be visible',
    );
  }

  // Run Playwright's injected expect() matcher for this locator's selector and
  // return its raw verdict. The assertion layer (expect.ts) decides pass/fail
  // (pass = matches !== isNot) and handles retry/negation/messages.
  async _runInjectedExpect(params: FrameExpectParams): Promise<ExpectResult> {
    const verdict = await this.evalEngine<ExpectResult | null>(buildExpectEvaluate(this.selector, params));
    return verdict ?? missingElementVerdict(params);
  }

  // The private hook Playwright's web-first matchers call: expect(locator).toBeX()
  // dispatches to locator._expect(expression, options). We run the same injected
  // matcher we already use, polling until the expectation holds (matches !== isNot)
  // or the timeout elapses, and return the { matches, received, timedOut } shape
  // the matchers read back. This makes `expect()` from @playwright/test drive a
  // MobileWebViewLocator with no mobilewright-specific assertion API.
  async _expect(expression: string, options: PlaywrightExpectOptions): Promise<PlaywrightExpectResult> {
    const isNot = options.isNot ?? false;
    const timeout = options.timeout ?? DEFAULT_TIMEOUT;
    const deadline = Date.now() + timeout;
    let lastMatches = false;
    let received: unknown;

    const check = async (): Promise<boolean> => {
      const result = await this._runInjectedExpect({
        expression,
        expressionArg: options.expressionArg,
        expectedText: options.expectedText,
        expectedNumber: options.expectedNumber,
        expectedValue: options.expectedValue,
        isNot,
        timeout: 0,
      });
      // The injected matcher can hand back a non-boolean verdict (e.g. no element
      // matched the selector yet). Coerce to a strict boolean so a stray undefined
      // never leaks back to Playwright as pass: undefined ("Unexpected return from
      // a matcher function"); treat anything but true as not-matched and keep polling.
      lastMatches = result.matches === true;
      received = result.received;
      return lastMatches !== isNot;
    };

    let reached = await check();
    while (!reached && Date.now() < deadline) {
      await sleep(EXPECT_POLL_INTERVAL);
      reached = await check();
    }
    return { matches: lastMatches, received, timedOut: !reached };
  }

  // Default expect() timeout for assertions on this locator (none → fall back to
  // the assertion default). Present so LocatorAssertions-style timeout
  // resolution works uniformly across native and web locators.
  get expectTimeout(): number | undefined {
    return undefined;
  }
}

// The actual expect() gate is _apiName (set above); this rename only affects
// constructor.name, which Playwright still uses when printing an unrecognized
// receiver in its error message. Keep it so those messages read naturally,
// while the exported class name stays distinct for our own code.
Object.defineProperty(MobileWebViewLocator, 'name', { value: 'Locator', configurable: true });

// Declaration-merge the rest of Playwright's Locator surface in as ambient: the
// members we implement above are signature-checked against it; the rest are
// typed as present (so the object is a drop-in Playwright Locator) and throw a
// TypeError at runtime if called, since a webview can't support them.
export interface MobileWebViewLocator extends Locator {}

// Back-compat alias for internal callers that still import WebLocator.
export { MobileWebViewLocator as WebLocator };

// Playwright's FrameLocator for a same-origin <iframe> inside the webview, from
// page.frameLocator(), locator.frameLocator() or locator.contentFrame(). Its
// locators carry Playwright's enter-frame marker in their selector, and every
// engine call resolves them inside the iframe's document (see
// installFrameScope), so actions, queries and expect() work unchanged.
export class MobileWebViewFrameLocator {
  constructor(
    // The locator of the <iframe> element itself.
    private readonly frameElement: MobileWebViewLocator,
    // frameElement's selector followed by the enter-frame marker.
    private readonly content: MobileWebViewLocator,
  ) {}

  owner(): MobileWebViewLocator {
    return this.frameElement;
  }

  locator(selector: string): MobileWebViewLocator {
    return this.content.locator(selector);
  }

  getByRole(role: string, opts?: { name?: string | RegExp; exact?: boolean }): MobileWebViewLocator {
    return this.content.getByRole(role, opts);
  }

  getByText(text: string | RegExp, opts?: { exact?: boolean }): MobileWebViewLocator {
    return this.content.getByText(text, opts);
  }

  getByLabel(label: string | RegExp, opts?: { exact?: boolean }): MobileWebViewLocator {
    return this.content.getByLabel(label, opts);
  }

  getByPlaceholder(text: string | RegExp, opts?: { exact?: boolean }): MobileWebViewLocator {
    return this.content.getByPlaceholder(text, opts);
  }

  getByTestId(testId: string): MobileWebViewLocator {
    return this.content.getByTestId(testId);
  }

  getByAltText(text: string | RegExp): MobileWebViewLocator {
    return this.content.getByAltText(text);
  }

  getByTitle(text: string | RegExp): MobileWebViewLocator {
    return this.content.getByTitle(text);
  }

  // A nested iframe inside this one.
  frameLocator(selector: string): MobileWebViewFrameLocator {
    return this.content.frameLocator(selector);
  }

  first(): MobileWebViewFrameLocator {
    return this.frameElement.first().contentFrame();
  }

  last(): MobileWebViewFrameLocator {
    return this.frameElement.last().contentFrame();
  }

  nth(index: number): MobileWebViewFrameLocator {
    return this.frameElement.nth(index).contentFrame();
  }
}

// Declaration-merge Playwright's FrameLocator surface, as MobileWebViewLocator
// does for Locator, so it is a drop-in FrameLocator.
export interface MobileWebViewFrameLocator extends FrameLocator {}
