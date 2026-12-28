import { test, expect as playwrightExpect } from '@playwright/test';
import type { WebViewSession } from '@mobilewright/protocol';
import type { StepFn } from './locator.js';
import { WebLocator } from './web-locator.js';
import { pressKeyScript } from './web-keyboard.js';
import { Page } from './page.js';
import {
  getByRoleSelector,
  getByLabelSelector,
  getByPlaceholderSelector,
  getByAltTextSelector,
  getByTitleSelector,
  getByTestIdSelector,
  getByTextSelector,
  TEST_ID_ATTR,
} from './playwright-engine.js';
import { fakeWebViewSession } from './fake-webview-session.js';

// The parts of an HTML element that press()'s in-page script reads and writes.
type FakeFormRoot = { querySelectorAll: (selector: string) => FakeElement[] };

type FakeForm = {
  requestSubmit: () => void;
  getRootNode: () => FakeFormRoot;
};

type FakeElement = {
  tagName: string;
  type?: string;
  form?: FakeForm;
  ownerDocument?: FakeFormRoot;
  disabled?: boolean;
  matches?: (selector: string) => boolean;
  click?: () => void;
  value: string;
  readOnly?: boolean;
  isContentEditable?: boolean;
  selectionStart?: number | null;
  selectionEnd?: number | null;
  setSelectionRange?: (start: number, end: number) => void;
  dispatchEvent: (event: unknown) => boolean;
  getAttribute: (name: string) => string | null;
};

// A step function that records the title of every step it wraps, then runs the body.
function recordingStepFn(): { stepFn: StepFn; titles: string[] } {
  const titles: string[] = [];
  const stepFn: StepFn = (title, body) => {
    titles.push(title);
    return body();
  };
  return { stepFn, titles };
}

// ─── Mock helpers ─────────────────────────────────────────────

// A session whose evaluate() returns the given values in call order.
function sessionReturning(...evaluateResponses: unknown[]) {
  return fakeWebViewSession({ evaluateResponses });
}

// A session whose evaluate() always returns the same value, no matter how many times called.
function sessionAlwaysReturning(value: unknown) {
  return fakeWebViewSession({ evaluateAlways: value, url: '', title: '' });
}

// ─── Selector resolution via the injected engine ─────────────

test.describe('selector resolution via the injected engine', () => {
  test('count() resolves the selector through window.__mwInjected.querySelectorAll', async () => {
    const { session, evaluateCalls } = sessionAlwaysReturning(0);
    const loc = new WebLocator(session, '.my-btn');
    await loc.count();
    playwrightExpect(evaluateCalls[0]).toContain('window.__mwInjected.querySelectorAll');
    playwrightExpect(evaluateCalls[0]).toContain('parseSelector(".my-btn")');
  });

  test('getByRole builds the exact Playwright role selector', async () => {
    const { session, evaluateCalls } = sessionAlwaysReturning(0);
    const loc = new WebLocator(session, getByRoleSelector('button', { name: 'Sign In' }));
    await loc.count();
    playwrightExpect(evaluateCalls[0]).toContain(`parseSelector(${JSON.stringify(getByRoleSelector('button', { name: 'Sign In' }))})`);
  });

  test('getByTestId builds the exact Playwright testid selector', async () => {
    const { session, evaluateCalls } = sessionAlwaysReturning(0);
    const loc = new WebLocator(session, getByTestIdSelector(TEST_ID_ATTR, 'submit'));
    await loc.count();
    playwrightExpect(evaluateCalls[0]).toContain(`parseSelector(${JSON.stringify(getByTestIdSelector(TEST_ID_ATTR, 'submit'))})`);
  });
});

// ─── Collection methods ───────────────────────────────────────

test.describe('WebLocator.count()', () => {
  test('returns 0 when evaluate returns 0', async () => {
    const { session } = sessionReturning(0);
    const loc = new WebLocator(session, '.btn');
    playwrightExpect(await loc.count()).toBe(0);
  });

  test('returns the element count from evaluate', async () => {
    const { session } = sessionReturning(3);
    const loc = new WebLocator(session, '.btn');
    playwrightExpect(await loc.count()).toBe(3);
  });
});

test.describe('WebLocator.all()', () => {
  test('returns an array of WebLocators matching the count', async () => {
    const { session } = sessionReturning(3);
    const loc = new WebLocator(session, '.item');
    const all = await loc.all();
    playwrightExpect(all).toHaveLength(3);
    playwrightExpect(all[0] instanceof WebLocator).toBe(true);
  });

  test('returns empty array when count is 0', async () => {
    const { session } = sessionReturning(0);
    const loc = new WebLocator(session, '.item');
    playwrightExpect(await loc.all()).toHaveLength(0);
  });
});

test.describe('WebLocator.first() / last() / nth()', () => {
  test('first() returns a WebLocator', async () => {
    const { session } = sessionAlwaysReturning(0);
    const loc = new WebLocator(session, '.btn');
    const first = loc.first();
    playwrightExpect(first instanceof WebLocator).toBe(true);
  });

  test('nth() composes an nth=index selector', async () => {
    const { session, evaluateCalls } = sessionAlwaysReturning(0);
    const loc = new WebLocator(session, '.btn');
    await loc.nth(2).count();
    playwrightExpect(evaluateCalls[0]).toContain('parseSelector(".btn >> nth=2")');
  });
});

// ─── Chaining getters ─────────────────────────────────────────

test.describe('WebLocator chaining getters', () => {
  test('getByLabel composes a label selector within the parent', async () => {
    const { session, evaluateCalls } = sessionAlwaysReturning(0);
    const loc = new WebLocator(session, '.form');
    await loc.getByLabel('Email').count();
    playwrightExpect(evaluateCalls[0]).toContain(`parseSelector(${JSON.stringify('.form >> ' + getByLabelSelector('Email'))})`);
  });

  test('getByPlaceholder composes a placeholder selector within the parent', async () => {
    const { session, evaluateCalls } = sessionAlwaysReturning(0);
    const loc = new WebLocator(session, '.form');
    await loc.getByPlaceholder('Enter email').count();
    playwrightExpect(evaluateCalls[0]).toContain(`parseSelector(${JSON.stringify('.form >> ' + getByPlaceholderSelector('Enter email'))})`);
  });

  test('getByTestId composes a testid selector within the parent', async () => {
    const { session, evaluateCalls } = sessionAlwaysReturning(0);
    const loc = new WebLocator(session, '.form');
    await loc.getByTestId('submit').count();
    playwrightExpect(evaluateCalls[0]).toContain(`parseSelector(${JSON.stringify('.form >> ' + getByTestIdSelector(TEST_ID_ATTR, 'submit'))})`);
  });

  test('getByAltText composes an alt selector within the parent', async () => {
    const { session, evaluateCalls } = sessionAlwaysReturning(0);
    const loc = new WebLocator(session, '.gallery');
    await loc.getByAltText('logo').count();
    playwrightExpect(evaluateCalls[0]).toContain(`parseSelector(${JSON.stringify('.gallery >> ' + getByAltTextSelector('logo'))})`);
  });

  test('getByTitle composes a title selector within the parent', async () => {
    const { session, evaluateCalls } = sessionAlwaysReturning(0);
    const loc = new WebLocator(session, '.toolbar');
    await loc.getByTitle('Close').count();
    playwrightExpect(evaluateCalls[0]).toContain(`parseSelector(${JSON.stringify('.toolbar >> ' + getByTitleSelector('Close'))})`);
  });

  test('getByAltText passes exact on to the alt selector', async () => {
    const { session, evaluateCalls } = sessionAlwaysReturning(0);
    const loc = new WebLocator(session, '.gallery');
    await loc.getByAltText('logo', { exact: true }).count();
    playwrightExpect(evaluateCalls[0]).toContain(`parseSelector(${JSON.stringify('.gallery >> ' + getByAltTextSelector('logo', { exact: true }))})`);
  });

  test('getByTitle passes exact on to the title selector', async () => {
    const { session, evaluateCalls } = sessionAlwaysReturning(0);
    const loc = new WebLocator(session, '.toolbar');
    await loc.getByTitle('Close', { exact: true }).count();
    playwrightExpect(evaluateCalls[0]).toContain(`parseSelector(${JSON.stringify('.toolbar >> ' + getByTitleSelector('Close', { exact: true }))})`);
  });

  test('last() composes an nth=-1 selector', async () => {
    const { session, evaluateCalls } = sessionAlwaysReturning(0);
    const loc = new WebLocator(session, '.btn');
    await loc.last().count();
    playwrightExpect(evaluateCalls[0]).toContain('parseSelector(".btn >> nth=-1")');
  });
});

// ─── State queries ────────────────────────────────────────────

test.describe('WebLocator.isVisible()', () => {
  test('returns true when element is visible', async () => {
    const { session } = sessionReturning(true);
    const loc = new WebLocator(session, '.btn');
    playwrightExpect(await loc.isVisible({ timeout: 0 })).toBe(true);
  });

  test('returns false when element is not found', async () => {
    const { session } = sessionReturning(false);
    const loc = new WebLocator(session, '.btn');
    playwrightExpect(await loc.isVisible({ timeout: 0 })).toBe(false);
  });

  test('returns false without throwing when evaluate rejects', async () => {
    const session: WebViewSession = {
      evaluate: async () => { throw new Error('evaluate failed'); },
      goto: async () => {}, url: async () => '',
      goBack: async () => {}, goForward: async () => {},
      title: async () => '', reload: async () => {}, waitForLoadState: async () => {},
      close: async () => {},
    };
    const loc = new WebLocator(session, '.btn');
    playwrightExpect(await loc.isVisible({ timeout: 0 })).toBe(false);
  });

  test('returns true when element is visible while polling with a non-zero timeout', async () => {
    const { session } = sessionAlwaysReturning(true);
    const loc = new WebLocator(session, '.btn');
    playwrightExpect(await loc.isVisible({ timeout: 200 })).toBe(true);
  });

  test('returns false when the element stays invisible until the polling timeout elapses', async () => {
    const { session } = sessionAlwaysReturning(false);
    const loc = new WebLocator(session, '.btn');
    playwrightExpect(await loc.isVisible({ timeout: 200 })).toBe(false);
  });
});

test.describe('WebLocator.isHidden()', () => {
  test('returns true when element is not visible', async () => {
    const { session } = sessionReturning(false);
    const loc = new WebLocator(session, '.btn');
    playwrightExpect(await loc.isHidden({ timeout: 0 })).toBe(true);
  });
});

test.describe('WebLocator.isEnabled()', () => {
  test('returns true when element is enabled', async () => {
    const { session } = sessionReturning(true);
    const loc = new WebLocator(session, 'input');
    playwrightExpect(await loc.isEnabled({ timeout: 0 })).toBe(true);
  });

  test('returns false when element is disabled', async () => {
    const { session } = sessionReturning(false);
    const loc = new WebLocator(session, 'input');
    playwrightExpect(await loc.isEnabled({ timeout: 0 })).toBe(false);
  });
});

test.describe('WebLocator.isChecked()', () => {
  test('returns true when element is checked', async () => {
    const { session } = sessionReturning(true);
    const loc = new WebLocator(session, 'input[type=checkbox]');
    playwrightExpect(await loc.isChecked({ timeout: 0 })).toBe(true);
  });
});

test.describe('WebLocator.isDisabled()', () => {
  test('returns true when the element is not enabled', async () => {
    const { session } = sessionReturning(false);
    const loc = new WebLocator(session, 'input');
    playwrightExpect(await loc.isDisabled({ timeout: 0 })).toBe(true);
  });

  test('returns false when the element is enabled', async () => {
    const { session } = sessionReturning(true);
    const loc = new WebLocator(session, 'input');
    playwrightExpect(await loc.isDisabled({ timeout: 0 })).toBe(false);
  });
});

// ─── State-query missing-element semantics ───────────────────
// Matches Playwright: isVisible → false on missing; isEnabled/isChecked throw.

test.describe('state-query missing-element semantics', () => {
  test('isVisible returns false when the element is absent', async () => {
    const { session } = sessionReturning(false);
    const loc = new WebLocator(session, '.gone');
    playwrightExpect(await loc.isVisible({ timeout: 0 })).toBe(false);
  });

  test('isEnabled rejects with "element not found" when the element is absent', async () => {
    // null = injected querySelector found nothing.
    const { session } = sessionReturning(null);
    const loc = new WebLocator(session, '.gone');
    await playwrightExpect(loc.isEnabled({ timeout: 0 })).rejects.toThrow(/element not found/);
  });

  test('isChecked rejects with "element not found" when the element is absent', async () => {
    const { session } = sessionReturning(null);
    const loc = new WebLocator(session, '.gone');
    await playwrightExpect(loc.isChecked({ timeout: 0 })).rejects.toThrow(/element not found/);
  });
});

// ─── Value queries ────────────────────────────────────────────

test.describe('WebLocator.textContent()', () => {
  test('returns text content after waiting for visibility', async () => {
    // First call: isVisible check → true; second: textContent expression
    const { session } = sessionReturning(true, 'Sign In');
    const loc = new WebLocator(session, '.btn');
    playwrightExpect(await loc.textContent()).toBe('Sign In');
  });
});

test.describe('WebLocator.innerText()', () => {
  test('returns the rendered inner text after waiting for visibility', async () => {
    const { session } = sessionReturning(true, 'Sign In');
    const loc = new WebLocator(session, '.btn');
    playwrightExpect(await loc.innerText()).toBe('Sign In');
  });
});

test.describe('WebLocator.innerHTML()', () => {
  test('returns the inner HTML after waiting for visibility', async () => {
    const { session } = sessionReturning(true, '<span>Sign In</span>');
    const loc = new WebLocator(session, '.btn');
    playwrightExpect(await loc.innerHTML()).toBe('<span>Sign In</span>');
  });
});

test.describe('WebLocator.inputValue()', () => {
  test('returns the input value after waiting for visibility', async () => {
    const { session } = sessionReturning(true, 'john@example.com');
    const loc = new WebLocator(session, 'input');
    playwrightExpect(await loc.inputValue()).toBe('john@example.com');
  });
});

test.describe('WebLocator.boundingBox()', () => {
  test('returns a Bounds object with x, y, width, and height', async () => {
    // isVisible → true, then the getBoundingClientRect expression → a rect.
    const { session } = sessionReturning(true, { x: 10, y: 20, width: 100, height: 40 });
    const loc = new WebLocator(session, '.btn');
    const box = await loc.boundingBox();
    // The Bounds contract clients depend on: all four numeric fields present.
    playwrightExpect(box).toEqual({ x: 10, y: 20, width: 100, height: 40 });
  });

  test('returns null when the element is absent', async () => {
    const { session } = sessionReturning(true, null);
    const loc = new WebLocator(session, '.missing');
    playwrightExpect(await loc.boundingBox()).toBeNull();
  });
});

test.describe('WebLocator.getAttribute()', () => {
  test('returns the attribute value after waiting for visibility', async () => {
    const { session } = sessionReturning(true, 'primary');
    const loc = new WebLocator(session, '.btn');
    playwrightExpect(await loc.getAttribute('class')).toBe('primary');
  });

  test('returns null when attribute is absent', async () => {
    const { session } = sessionReturning(true, null);
    const loc = new WebLocator(session, '.btn');
    playwrightExpect(await loc.getAttribute('data-missing')).toBeNull();
  });
});

test.describe('WebLocator.getAttribute() — evaluate contains correct attribute name', () => {
  test('embeds the attribute name in the evaluate expression', async () => {
    const { session, evaluateCalls } = sessionReturning(true, 'value');
    const loc = new WebLocator(session, '.btn');
    await loc.getAttribute('aria-label');
    playwrightExpect(evaluateCalls.some(c => c.includes('aria-label'))).toBe(true);
  });
});

// ─── waitFor ─────────────────────────────────────────────────

test.describe('WebLocator.waitFor()', () => {
  test('resolves immediately when element is already visible', async () => {
    const { session } = sessionAlwaysReturning(true);
    const loc = new WebLocator(session, '.btn');
    await loc.waitFor({ state: 'visible', timeout: 1000 });
  });

  test('resolves when element becomes detached', async () => {
    // count: 0 → attached check fails (detached = true)
    const { session } = sessionAlwaysReturning(0);
    const loc = new WebLocator(session, '.removed');
    await loc.waitFor({ state: 'detached', timeout: 1000 });
  });

  test('rejects when element never becomes visible within timeout', async () => {
    const { session } = sessionAlwaysReturning(false);
    const loc = new WebLocator(session, '.missing');
    await playwrightExpect(
      loc.waitFor({ state: 'visible', timeout: 200 }),
    ).rejects.toThrow();
  });
});

// ─── Actions ─────────────────────────────────────────────────

test.describe('WebLocator.click()', () => {
  test('evaluates a click expression after waiting for visibility', async () => {
    const { session, evaluateCalls } = sessionAlwaysReturning(true);
    const loc = new WebLocator(session, '.btn');
    await loc.click();
    playwrightExpect(evaluateCalls.some(c => c.includes('.click()'))).toBe(true);
  });

  test('asserts the element exists, throwing in-page rather than silently no-op', async () => {
    const { session, evaluateCalls } = sessionAlwaysReturning(true);
    const loc = new WebLocator(session, '.btn');
    await loc.click();
    const js = evaluateCalls.find(c => c.includes('.click()')) ?? '';
    playwrightExpect(js).toContain('throw new Error');
    playwrightExpect(js).toContain('element not found');
  });
});

// A page can only dispatch untrusted KeyboardEvents, and the browser never
// runs a key's default action for those. Playwright's press() still submits a
// form on Enter and inserts printable characters, so the in-page script has to
// perform those defaults itself (unless a handler called preventDefault()).
test.describe('WebLocator.press()', () => {
  async function pressExpression(key: string): Promise<string> {
    const { session, evaluateCalls } = sessionAlwaysReturning(true);
    const loc = new WebLocator(session, '#q');
    await loc.press(key);
    return evaluateCalls.find(c => c.includes('KeyboardEvent')) ?? '';
  }

  test('modifier syntax like Shift+Enter is split into modifier flags and the key', async () => {
    const js = await pressExpression('Shift+Enter');
    playwrightExpect(js).toContain('"shiftKey": true');
    playwrightExpect(js).toContain('"key": "Enter"');
  });

  test('the generated in-page script is valid JavaScript', async () => {
    for (const key of ['Enter', 'Shift+Enter', 'Backspace', 'a', ' ', 'ArrowLeft']) {
      const js = await pressExpression(key);
      playwrightExpect(() => new Function(js), `press(${JSON.stringify(key)}) script must parse`).not.toThrow();
    }
  });

  test('waits for the element to be actionable before dispatching, like click()', async () => {
    const { session, evaluateCalls } = sessionAlwaysReturning(true);
    const loc = new WebLocator(session, '#q');
    await loc.press('Enter');
    playwrightExpect(evaluateCalls[0]).toContain('checkElementStates');
  });

  function element(fields: Partial<FakeElement> & { tagName: string }): FakeElement {
    const el: FakeElement = {
      value: '',
      dispatchEvent: () => true,
      getAttribute: () => null,
      ...fields,
    };
    el.setSelectionRange = (start, end) => { el.selectionStart = start; el.selectionEnd = end; };
    return el;
  }

  function textInput(value: string, caret = value.length): FakeElement {
    return element({ tagName: 'INPUT', type: 'text', value, selectionStart: caret, selectionEnd: caret });
  }

  // Run press()'s in-page script against a fake element, with stand-ins for the DOM event classes.
  function pressOn(el: FakeElement, key: string): FakeElement {
    class FakeEvent { constructor(public type: string, init?: object) { Object.assign(this, init); } }
    new Function('el', 'KeyboardEvent', 'Event', 'InputEvent', pressKeyScript(key))(el, FakeEvent, FakeEvent, FakeEvent);
    return el;
  }

  test('a trailing + is the key itself, alone or after modifiers', () => {
    playwrightExpect(pressOn(textInput('1'), '+').value).toBe('1+');
    playwrightExpect(pressOn(textInput('1'), 'Shift++').value).toBe('1+');
    playwrightExpect(pressKeyScript('Shift++')).toContain('"shiftKey": true');
  });

  test('printable keys do not change the value of a checkbox or a read-only field', () => {
    const checkbox = element({ tagName: 'INPUT', type: 'checkbox', value: 'on' });
    playwrightExpect(pressOn(checkbox, 'a').value).toBe('on');
    const readOnly = element({ tagName: 'INPUT', type: 'text', value: 'fixed', readOnly: true });
    playwrightExpect(pressOn(readOnly, 'a').value).toBe('fixed');
    playwrightExpect(pressOn(readOnly, 'Backspace').value).toBe('fixed');
  });

  test('a printable key replaces the selected text and moves the caret', () => {
    const input = textInput('abcd', 1);
    input.selectionEnd = 3;

    pressOn(input, 'x');

    playwrightExpect(input.value).toBe('axd');
    playwrightExpect(input.selectionStart).toBe(2);
  });

  test('canceling beforeinput preserves the value and skips the input event', () => {
    const events: string[] = [];
    const input = textInput('abcd');
    input.dispatchEvent = (event) => {
      const type = (event as Event).type;
      events.push(type);
      return type !== 'beforeinput';
    };

    pressOn(input, 'x');

    playwrightExpect(input.value).toBe('abcd');
    playwrightExpect(events).toEqual(['keydown', 'keypress', 'beforeinput', 'keyup']);
  });

  test('a handler that makes the input read-only prevents the edit', () => {
    const input = textInput('abcd');
    input.dispatchEvent = (event) => {
      if ((event as Event).type === 'beforeinput') {
        input.readOnly = true;
      }
      return true;
    };

    pressOn(input, 'x');

    playwrightExpect(input.value).toBe('abcd');
  });

  function formWithSubmitButton(disabled: boolean) {
    const submissions: string[] = [];
    const form: FakeForm = {
      requestSubmit: () => { submissions.push('form'); },
      getRootNode: () => input.ownerDocument!,
    };
    const button = element({
      tagName: 'BUTTON',
      type: 'submit',
      form,
      disabled,
      matches: () => disabled,
      click: () => { submissions.push('button'); },
    });
    const input = textInput('');
    input.form = form;
    input.ownerDocument = { querySelectorAll: () => [input, button] };
    return { input, submissions };
  }

  test('Enter activates the form’s default submit button', () => {
    const { input, submissions } = formWithSubmitButton(false);

    pressOn(input, 'Enter');

    playwrightExpect(submissions).toEqual(['button']);
  });

  test('Enter respects a disabled default submit button', () => {
    const { input, submissions } = formWithSubmitButton(true);

    pressOn(input, 'Enter');

    playwrightExpect(submissions).toEqual([]);
  });

  test('a keypress handler can cancel Enter submission', () => {
    const { input, submissions } = formWithSubmitButton(false);
    input.dispatchEvent = (event) => (event as Event).type !== 'keypress';

    pressOn(input, 'Enter');

    playwrightExpect(submissions).toEqual([]);
  });

  test('Enter finds a default submit button inside a shadow root', () => {
    const { input, submissions } = formWithSubmitButton(false);
    const shadowRoot = input.ownerDocument;
    input.form!.getRootNode = () => shadowRoot!;
    input.ownerDocument = { querySelectorAll: () => [] };

    pressOn(input, 'Enter');

    playwrightExpect(submissions).toEqual(['button']);
  });

  test('canceling Space on keyup leaves a button unclicked', () => {
    let clicks = 0;
    const button = element({
      tagName: 'BUTTON',
      click: () => { clicks++; },
      dispatchEvent: (event) => (event as Event).type !== 'keyup',
    });

    pressOn(button, 'Space');

    playwrightExpect(clicks).toBe(0);
  });

  test('Backspace deletes the character before the caret and leaves the caret there', () => {
    const input = pressOn(textInput('abcd', 2), 'Backspace');
    playwrightExpect(input.value).toBe('acd');
    playwrightExpect(input.selectionStart).toBe(1);
  });

  test('Backspace deletes the selected text', () => {
    const input = element({ tagName: 'INPUT', type: 'text', value: 'abcdef', selectionStart: 1, selectionEnd: 4 });
    pressOn(input, 'Backspace');
    playwrightExpect(input.value).toBe('aef');
    playwrightExpect(input.selectionStart).toBe(1);
  });

  test('Backspace at the start of the field deletes nothing', () => {
    playwrightExpect(pressOn(textInput('abc', 0), 'Backspace').value).toBe('abc');
  });

  test('Backspace in an input without a selection API deletes the last character', () => {
    const email = element({ tagName: 'INPUT', type: 'email', value: 'a@b.co', selectionStart: null, selectionEnd: null });
    playwrightExpect(pressOn(email, 'Backspace').value).toBe('a@b.c');
  });
});

test.describe('WebLocator.fill()', () => {
  test('evaluates a fill expression with the given text', async () => {
    const { session, evaluateCalls } = sessionAlwaysReturning(true);
    const loc = new WebLocator(session, 'input');
    await loc.fill('hello@example.com');
    playwrightExpect(evaluateCalls.some(c => c.includes('hello@example.com'))).toBe(true);
  });

  // React (and other frameworks) wrap the element's own `value` property to
  // track changes; assigning `el.value = …` bypasses that tracker, so the
  // following 'input' event is ignored and the controlled component never
  // updates. Playwright writes through the prototype's native setter instead.
  test('writes the value through the native prototype setter so React controlled inputs update', async () => {
    const { session, evaluateCalls } = sessionAlwaysReturning(true);
    const loc = new WebLocator(session, 'input');
    await loc.fill('user@example.com');
    const fillExpression = evaluateCalls.find(c => c.includes('user@example.com'))!;
    playwrightExpect(fillExpression).toContain('Object.getOwnPropertyDescriptor(');
    playwrightExpect(fillExpression).toContain('\'value\')');
    playwrightExpect(fillExpression).toContain('.set.call(el,');
  });

  test('type() appends through the native prototype setter as well', async () => {
    const { session, evaluateCalls } = sessionAlwaysReturning(true);
    const loc = new WebLocator(session, 'input');
    await loc.type('abc');
    const typeExpression = evaluateCalls.find(c => c.includes('abc'))!;
    playwrightExpect(typeExpression).toContain('\'value\')');
    playwrightExpect(typeExpression).toContain('.set.call(el,');
  });
});

test.describe('getByRole().click() via the injected engine', () => {
  test('resolves and clicks through window.__mwInjected using the exact Playwright selector', async () => {
    // Every evaluate resolves true: the actionability poll passes on the first
    // read, so click() proceeds to dispatch.
    const { session, evaluateCalls } = sessionAlwaysReturning(true);
    const page = await Page.attach(session);

    await page.getByRole('button', { name: 'Sign in' }).click();

    const expectedSelector = getByRoleSelector('button', { name: 'Sign in' });
    const usesInjectedSelector = evaluateCalls.some((c) =>
      c.includes('window.__mwInjected') &&
      c.includes(`parseSelector(${JSON.stringify(expectedSelector)})`),
    );
    const dispatchesClick = evaluateCalls.some((c) => c.includes('el.click()'));
    playwrightExpect(usesInjectedSelector).toBe(true);
    playwrightExpect(dispatchesClick).toBe(true);
  });
});

test.describe('WebLocator.hover()', () => {
  test('waits for the element to be visible before dispatching the hover events', async () => {
    const { session, evaluateCalls } = sessionAlwaysReturning(true);
    const loc = new WebLocator(session, '.btn');
    await loc.hover();
    // Like click/fill/type, hover must first run the injected visibility check
    // before acting — otherwise it acts on a stale match.
    const visibilityCheckIndex = evaluateCalls.findIndex(c => c.includes('elementState(el,'));
    const hoverIndex = evaluateCalls.findIndex(c => c.includes('mouseover'));
    playwrightExpect(visibilityCheckIndex).toBeGreaterThanOrEqual(0);
    playwrightExpect(hoverIndex).toBeGreaterThan(visibilityCheckIndex);
  });
});

// ─── getText / getValue aliases ───────────────────────────────

test.describe('getText() and getValue() aliases', () => {
  test('getText() delegates to textContent()', async () => {
    const { session } = sessionReturning(true, 'Hello World');
    const loc = new WebLocator(session, 'p');
    playwrightExpect(await loc.getText()).toBe('Hello World');
  });

  test('getValue() delegates to inputValue()', async () => {
    const { session } = sessionReturning(true, 'myvalue');
    const loc = new WebLocator(session, 'input');
    playwrightExpect(await loc.getValue()).toBe('myvalue');
  });
});

// ─── Step instrumentation ────────────────────────────────────

test.describe('WebLocator step instrumentation', () => {
  test('actions emit a named step matching the method call', async () => {
    const { session } = sessionAlwaysReturning(true);
    const { stepFn, titles } = recordingStepFn();
    const loc = new WebLocator(session, '.btn');
    loc._stepFn = stepFn;

    await loc.click();
    await loc.fill('hello');
    await loc.type('world');
    await loc.press('Enter');
    await loc.focus();
    await loc.hover();
    await loc.scrollIntoViewIfNeeded();

    playwrightExpect(titles).toEqual([
      'locator.click()',
      'locator.fill("hello")',
      'locator.type("world")',
      'locator.press("Enter")',
      'locator.focus()',
      'locator.hover()',
      'locator.scrollIntoViewIfNeeded()',
    ]);
  });

  test('masked fill and type keep the value out of the step title, and still send it to the page', async () => {
    const { session, evaluateCalls } = sessionAlwaysReturning(true);
    const { stepFn, titles } = recordingStepFn();
    const loc = new WebLocator(session, 'input');
    loc._stepFn = stepFn;

    await loc.fill('s3cret-sentinel', { mask: true });
    await loc.type('s3cret-sentinel', { mask: true });

    playwrightExpect(titles).toEqual(['locator.fill(***)', 'locator.type(***)']);
    playwrightExpect(evaluateCalls.filter(c => c.includes('s3cret-sentinel'))).toHaveLength(2);
  });

  test('type() gives up after its own timeout when the element never becomes visible', async () => {
    const { session } = sessionAlwaysReturning(false);
    const loc = new WebLocator(session, 'input');
    const startedAt = Date.now();

    await playwrightExpect(loc.type('hello', { timeout: 50 })).rejects.toThrow();

    playwrightExpect(Date.now() - startedAt).toBeLessThan(2000);
  });

  test('chaining composes the child selector within the parent', async () => {
    const { session, evaluateCalls } = sessionAlwaysReturning(0);
    const loc = new WebLocator(session, '.form');
    await loc.getByText('Submit').count();
    // The child query is scoped to the parent via Playwright's `>>` combinator.
    playwrightExpect(evaluateCalls[0]).toContain(`parseSelector(${JSON.stringify('.form >> ' + getByTextSelector('Submit'))})`);
  });

  test('chaining propagates the step function to descendants', async () => {
    const { session } = sessionAlwaysReturning(true);
    const { stepFn } = recordingStepFn();
    const loc = new WebLocator(session, '.form');
    loc._stepFn = stepFn;

    playwrightExpect(loc.locator('.field')._stepFn).toBe(stepFn);
    playwrightExpect(loc.getByRole('button')._stepFn).toBe(stepFn);
    playwrightExpect(loc.nth(2)._stepFn).toBe(stepFn);
    playwrightExpect(loc.first()._stepFn).toBe(stepFn);
  });

  test('actions run normally when no step function is set', async () => {
    const { session, evaluateCalls } = sessionAlwaysReturning(true);
    const loc = new WebLocator(session, '.btn');
    await loc.click();
    playwrightExpect(evaluateCalls.some(c => c.includes('.click()'))).toBe(true);
  });

  test('value queries are NOT wrapped as steps', async () => {
    const { session } = sessionReturning(true, 'Sign In');
    const { stepFn, titles } = recordingStepFn();
    const loc = new WebLocator(session, '.btn');
    loc._stepFn = stepFn;
    await loc.textContent();
    playwrightExpect(titles).toEqual([]);
  });
});

// ─── expect() on an element that is not in the DOM yet ───────
// The injected evaluate resolves to null when the selector matches nothing.

test.describe('_expect on a missing element', () => {
  const NO_ELEMENT = null;

  test('toBeVisible keeps polling until the element appears', async () => {
    const { session, evaluateCalls } = sessionReturning(NO_ELEMENT, NO_ELEMENT, { matches: true });
    const loc = new WebLocator(session, '.not-in-the-dom-yet');
    const result = await loc._expect('to.be.visible', { timeout: 5_000 });
    playwrightExpect(result).toMatchObject({ matches: true, timedOut: false });
    playwrightExpect(evaluateCalls).toHaveLength(3);
  });

  test('toBeVisible times out when the element never appears', async () => {
    const { session } = sessionAlwaysReturning(NO_ELEMENT);
    const loc = new WebLocator(session, '.never-there');
    const result = await loc._expect('to.be.visible', { timeout: 200 });
    playwrightExpect(result).toMatchObject({ matches: false, timedOut: true });
  });

  test('toBeHidden passes immediately', async () => {
    const { session, evaluateCalls } = sessionAlwaysReturning(NO_ELEMENT);
    const loc = new WebLocator(session, '.never-there');
    const result = await loc._expect('to.be.hidden', { timeout: 5_000 });
    playwrightExpect(result).toMatchObject({ matches: true, timedOut: false });
    playwrightExpect(evaluateCalls).toHaveLength(1);
  });
});

// ─── Engine calling convention ────────────────────────────────

// Playwright 1.64 added a frameVisible argument to the injected engine's
// elementState() and checkElementStates(). Without it every element reads as
// hidden, so each state call must pass true.
test.describe('state checks tell the engine the frame is visible', () => {
  async function scriptsSentBy(action: (loc: WebLocator) => Promise<unknown>): Promise<string> {
    const { session, evaluateCalls } = sessionAlwaysReturning(true);
    await action(new WebLocator(session, '.btn'));
    return evaluateCalls.join('\n');
  }

  test('isVisible()', async () => {
    playwrightExpect(await scriptsSentBy(loc => loc.isVisible({ timeout: 0 }))).toContain('is.elementState(el, \'visible\', true)');
  });

  test('isEnabled()', async () => {
    playwrightExpect(await scriptsSentBy(loc => loc.isEnabled({ timeout: 0 }))).toContain('is.elementState(el, "enabled", true)');
  });

  test('click() actionability check', async () => {
    playwrightExpect(await scriptsSentBy(loc => loc.click({ timeout: 0 }))).toContain('is.checkElementStates(el, ["visible","enabled"], true)');
  });
});

// Playwright's value readers (textContent, innerText, innerHTML, inputValue,
// getAttribute) wait for the element to be *attached*, not visible: an empty
// <span> has no box and a display:none element is hidden, yet both have
// readable content. Only actions and boundingBox gate on visibility.
test.describe('value readers wait for attachment, not visibility', () => {
  // A page where the element exists but Playwright's visibility check says no.
  function sessionWithHiddenElement(content: { textContent?: string; innerText?: string; innerHTML?: string; value?: string }) {
    const evaluateCalls: string[] = [];
    const session: WebViewSession = {
      ...fakeWebViewSession().session,
      evaluate: async <T>(expr: string): Promise<T> => {
        evaluateCalls.push(expr);
        if (expr.includes('elementState(el, \'visible\', true)')) return false as T;
        if (expr.includes('el?.textContent')) return content.textContent as T;
        if (expr.includes('el?.innerText')) return content.innerText as T;
        if (expr.includes('el?.innerHTML')) return content.innerHTML as T;
        if (expr.includes('el?.value')) return content.value as T;
        return true as T; // attached check
      },
    };
    return { session, evaluateCalls };
  }

  test('textContent() of a display:none element returns its text', async () => {
    const { session } = sessionWithHiddenElement({ textContent: 'hidden text' });
    const loc = new WebLocator(session, '#hidden');
    playwrightExpect(await loc.textContent({ timeout: 300 })).toBe('hidden text');
  });

  test('textContent() of an empty element returns an empty string instead of timing out', async () => {
    const { session } = sessionWithHiddenElement({ textContent: '' });
    const loc = new WebLocator(session, '#empty');
    playwrightExpect(await loc.textContent({ timeout: 300 })).toBe('');
  });

  test('innerText(), innerHTML() and inputValue() read hidden elements too', async () => {
    const { session } = sessionWithHiddenElement({ innerText: 'inner', innerHTML: '<b>inner</b>', value: 'v' });
    const loc = new WebLocator(session, '#hidden');
    playwrightExpect(await loc.innerText({ timeout: 300 })).toBe('inner');
    playwrightExpect(await loc.innerHTML({ timeout: 300 })).toBe('<b>inner</b>');
    playwrightExpect(await loc.inputValue({ timeout: 300 })).toBe('v');
  });

  test('textContent() still fails when the element never appears', async () => {
    const { session } = fakeWebViewSession({ evaluateAlways: false });
    const loc = new WebLocator(session, '#nope');
    await playwrightExpect(loc.textContent({ timeout: 300 })).rejects.toThrow(/timed out waiting for element/);
  });
});
