import { test, expect } from '@playwright/test';
import type {
  MobilewrightDriver,
  ViewNode,
  Orientation,
  AppInfo,
  DeviceInfo,
} from '@mobilewright/protocol';
import { Locator } from './locator.js';
import type { StepFn } from './locator.js';
import { expect as mwExpect, ExpectError, setSoftFailureHandler, setDefaultStepFn } from './expect.js';

function node(
  overrides: Partial<ViewNode> & { type: string },
): ViewNode {
  return {
    isVisible: true,
    isEnabled: true,
    bounds: { x: 0, y: 0, width: 100, height: 44 },
    children: [],
    ...overrides,
  };
}

type CallTracker = {
  tapCalls: any[][];
  doubleTapCalls: any[][];
  longPressCalls: any[][];
  typeTextCalls: any[][];
  swipeCalls: any[][];
  gestureCalls: any[][];
  pressButtonCalls: any[][];
  setOrientationCalls: any[][];
  launchAppCalls: any[][];
  terminateAppCalls: any[][];
  installAppCalls: any[][];
  uninstallAppCalls: any[][];
  openUrlCalls: any[][];
};

function createMockDriver(hierarchy: ViewNode[]): MobilewrightDriver & { _tracker: CallTracker, _setHierarchy: (h: ViewNode[]) => void } {
  let currentHierarchy = hierarchy;
  const tracker: CallTracker = {
    tapCalls: [],
    doubleTapCalls: [],
    longPressCalls: [],
    typeTextCalls: [],
    swipeCalls: [],
    gestureCalls: [],
    pressButtonCalls: [],
    setOrientationCalls: [],
    launchAppCalls: [],
    terminateAppCalls: [],
    installAppCalls: [],
    uninstallAppCalls: [],
    openUrlCalls: [],
  };

  return {
    _tracker: tracker,
    _setHierarchy: (h: ViewNode[]) => { currentHierarchy = h; },
    connect: async () => ({ deviceId: 'device1', platform: 'ios' as const }),
    disconnect: async () => {},
    getViewHierarchy: async () => currentHierarchy,
    tap: async (...args: any[]) => { tracker.tapCalls.push(args); },
    doubleTap: async (...args: any[]) => { tracker.doubleTapCalls.push(args); },
    longPress: async (...args: any[]) => { tracker.longPressCalls.push(args); },
    typeText: async (...args: any[]) => { tracker.typeTextCalls.push(args); },
    pressKeys: async () => {},
    fill: async () => {},
    swipe: async (...args: any[]) => { tracker.swipeCalls.push(args); },
    gesture: async (...args: any[]) => { tracker.gestureCalls.push(args); },
    pressButton: async (...args: any[]) => { tracker.pressButtonCalls.push(args); },
    isKeyboardVisible: async () => false,
    hideKeyboard: async () => {},
    screenshot: async () => Buffer.from(''),
    getScreenSize: async () => ({ width: 390, height: 844, scale: 3 }),
    getOrientation: async () => 'portrait' as Orientation,
    setOrientation: async (...args: any[]) => { tracker.setOrientationCalls.push(args); },
    setGeolocation: async () => {},
    setFoldState: async () => {},
    launchApp: async (...args: any[]) => { tracker.launchAppCalls.push(args); },
    terminateApp: async (...args: any[]) => { tracker.terminateAppCalls.push(args); },
    clearAppData: async () => {},
    listApps: async () => [] as AppInfo[],
    getForegroundApp: async () => ({ bundleId: 'com.test' }),
    installApp: async (...args: any[]) => { tracker.installAppCalls.push(args); },
    uninstallApp: async (...args: any[]) => { tracker.uninstallAppCalls.push(args); },
    listDevices: async () => [] as DeviceInfo[],
    openUrl: async (...args: any[]) => { tracker.openUrlCalls.push(args); },
    startRecording: async () => {},
    stopRecording: async () => ({}),
    allocate: async () => ({ deviceId: 'device1', platform: 'ios' as const }),
    release: async () => {},
  };
}

const hierarchy: ViewNode[] = [
  node({
    type: 'Window',
    children: [
      node({
        type: 'StaticText',
        label: 'Welcome',
        text: 'Welcome back!',
        identifier: 'welcomeText',
        bounds: { x: 10, y: 10, width: 200, height: 30 },
      }),
      node({
        type: 'Button',
        label: 'Submit',
        identifier: 'submitBtn',
        bounds: { x: 20, y: 100, width: 200, height: 50 },
      }),
      node({
        type: 'Button',
        label: 'Hidden',
        identifier: 'hiddenBtn',
        isVisible: false,
        bounds: { x: 20, y: 200, width: 200, height: 50 },
      }),
      // A visible field with no text/label/value — i.e. genuinely empty.
      node({
        type: 'TextField',
        identifier: 'emptyField',
        bounds: { x: 20, y: 260, width: 200, height: 40 },
      }),
    ],
  }),
];

test.describe('expect', () => {
  test.describe('toBeVisible', () => {
    test('passes when element is visible', async () => {
      const driver = createMockDriver(hierarchy);
      const locator = new Locator(driver, {
        kind: 'testId',
        value: 'submitBtn',
      });

      await mwExpect(locator).toBeVisible();
    });

    test('fails when element is not visible', async () => {
      const driver = createMockDriver(hierarchy);
      const locator = new Locator(driver, {
        kind: 'testId',
        value: 'hiddenBtn',
      });

      await expect(
        mwExpect(locator).toBeVisible({ timeout: 200 }),
      ).rejects.toThrow(ExpectError);
    });
  });

  test.describe('not.toBeVisible', () => {
    test('passes when element is not visible', async () => {
      const driver = createMockDriver(hierarchy);
      const locator = new Locator(driver, {
        kind: 'testId',
        value: 'hiddenBtn',
      });

      await mwExpect(locator).not.toBeVisible();
    });

    test('passes when element does not exist', async () => {
      const driver = createMockDriver(hierarchy);
      const locator = new Locator(driver, {
        kind: 'testId',
        value: 'nonExistent',
      });

      await mwExpect(locator).not.toBeVisible();
    });
  });

  test.describe('toHaveText', () => {
    test('passes with exact text match', async () => {
      const driver = createMockDriver(hierarchy);
      const locator = new Locator(driver, {
        kind: 'testId',
        value: 'welcomeText',
      });

      await mwExpect(locator).toHaveText('Welcome back!');
    });

    test('passes with regex match', async () => {
      const driver = createMockDriver(hierarchy);
      const locator = new Locator(driver, {
        kind: 'testId',
        value: 'welcomeText',
      });

      await mwExpect(locator).toHaveText(/welcome/i);
    });

    test('fails with wrong text', async () => {
      const driver = createMockDriver(hierarchy);
      const locator = new Locator(driver, {
        kind: 'testId',
        value: 'welcomeText',
      });

      await expect(
        mwExpect(locator).toHaveText('Wrong text', { timeout: 200 }),
      ).rejects.toThrow(ExpectError);
    });

    test('passes for a resolved element with empty text', async () => {
      const driver = createMockDriver(hierarchy);
      const locator = new Locator(driver, {
        kind: 'testId',
        value: 'emptyField',
      });

      await mwExpect(locator).toHaveText('');
    });

    test('reports that the element was not found, not an empty text match', async () => {
      const driver = createMockDriver(hierarchy);
      const locator = new Locator(driver, {
        kind: 'testId',
        value: 'nonExistent',
      });

      // Without a fix this throws `... but got ""`, which is indistinguishable
      // from a genuinely-empty element. The message must name the real cause.
      await expect(
        mwExpect(locator).toHaveText('', { timeout: 200 }),
      ).rejects.toThrow(/no matching element/i);
    });
  });

  test.describe('toContainText', () => {
    test('passes when text contains substring', async () => {
      const driver = createMockDriver(hierarchy);
      const locator = new Locator(driver, {
        kind: 'testId',
        value: 'welcomeText',
      });

      await mwExpect(locator).toContainText('back');
    });
  });

  // Playwright's toHaveText / toContainText collapse runs of whitespace and
  // trim both sides before comparing, accept a RegExp for both matchers, and
  // take an `ignoreCase` option.
  test.describe('text assertions follow Playwright semantics', () => {
    const receiptTree: ViewNode[] = [
      node({ type: 'StaticText', text: '  Total:\n\t$12.00  ', identifier: 'total' }),
    ];
    function totalLocator() {
      return new Locator(createMockDriver(receiptTree), { kind: 'testId', value: 'total' });
    }

    test('toHaveText normalizes whitespace in the received text', async () => {
      await mwExpect(totalLocator()).toHaveText('Total: $12.00');
    });

    test('toHaveText normalizes whitespace in the expected text too', async () => {
      await mwExpect(totalLocator()).toHaveText('  Total:   $12.00 ');
    });

    test('toHaveText with a RegExp runs against the normalized text', async () => {
      await mwExpect(totalLocator()).toHaveText(/^Total: \$12\.00$/);
    });

    test('toContainText normalizes whitespace', async () => {
      await mwExpect(totalLocator()).toContainText('Total: $12');
    });

    test('toContainText accepts a RegExp', async () => {
      await mwExpect(totalLocator()).toContainText(/\$\d+\.\d{2}/);
    });

    test('ignoreCase matches regardless of letter case', async () => {
      await mwExpect(totalLocator()).toHaveText('total: $12.00', { ignoreCase: true });
      await mwExpect(totalLocator()).toContainText('TOTAL', { ignoreCase: true });
    });

    test('a different string is still rejected after normalization', async () => {
      await expect(mwExpect(totalLocator()).toHaveText('Total: $13.00', { timeout: 200 })).rejects.toThrow(ExpectError);
      await expect(mwExpect(totalLocator()).toContainText('Subtotal', { timeout: 200 })).rejects.toThrow(ExpectError);
    });

    test('case still matters without ignoreCase', async () => {
      await expect(mwExpect(totalLocator()).toHaveText('total: $12.00', { timeout: 200 })).rejects.toThrow(ExpectError);
    });

    test('not.toHaveText fails for whitespace-equivalent text', async () => {
      await expect(mwExpect(totalLocator()).not.toHaveText('Total: $12.00', { timeout: 200 })).rejects.toThrow(ExpectError);
    });
  });

  test.describe('toBeEnabled', () => {
    test('passes when element is enabled', async () => {
      const driver = createMockDriver(hierarchy);
      const locator = new Locator(driver, {
        kind: 'testId',
        value: 'submitBtn',
      });

      await mwExpect(locator).toBeEnabled();
    });
  });

  test.describe('toBeDisabled', () => {
    test('passes when element is disabled', async () => {
      const disabledTree: ViewNode[] = [
        node({
          type: 'Window',
          children: [
            node({
              type: 'Button',
              label: 'Submit',
              identifier: 'disabledBtn',
              isEnabled: false,
              bounds: { x: 20, y: 100, width: 200, height: 50 },
            }),
          ],
        }),
      ];
      const driver = createMockDriver(disabledTree);
      const locator = new Locator(driver, { kind: 'testId', value: 'disabledBtn' });
      await mwExpect(locator).toBeDisabled();
    });

    test('fails when element is enabled', async () => {
      const driver = createMockDriver(hierarchy);
      const locator = new Locator(driver, { kind: 'testId', value: 'submitBtn' });
      await expect(
        mwExpect(locator).toBeDisabled({ timeout: 200 }),
      ).rejects.toThrow(ExpectError);
    });
  });

  // Playwright: only the visibility matchers tolerate a missing element
  // (toBeHidden / not.toBeVisible pass). Every other state matcher needs an
  // element to read the state from and fails — even when negated — otherwise a
  // typo'd locator makes `toBeDisabled()` or `not.toBeChecked()` pass vacuously.
  test.describe('state assertions on an element that does not exist', () => {
    const NO_SUCH_ELEMENT = 'Expected element to be';
    function locatorForMissingElement() {
      const driver = createMockDriver(hierarchy);
      return new Locator(driver, { kind: 'testId', value: 'does-not-exist' });
    }

    test('toBeDisabled fails and says the element was not found', async () => {
      await expect(mwExpect(locatorForMissingElement()).toBeDisabled({ timeout: 200 }))
        .rejects.toThrow('Expected element to be disabled, but no matching element was found');
    });

    test('not.toBeEnabled fails', async () => {
      await expect(mwExpect(locatorForMissingElement()).not.toBeEnabled({ timeout: 200 }))
        .rejects.toThrow(NO_SUCH_ELEMENT);
    });

    test('not.toBeChecked fails', async () => {
      await expect(mwExpect(locatorForMissingElement()).not.toBeChecked({ timeout: 200 }))
        .rejects.toThrow('Expected element to be checked, but no matching element was found');
    });

    test('not.toBeFocused fails', async () => {
      await expect(mwExpect(locatorForMissingElement()).not.toBeFocused({ timeout: 200 }))
        .rejects.toThrow(NO_SUCH_ELEMENT);
    });

    test('not.toBeSelected fails', async () => {
      await expect(mwExpect(locatorForMissingElement()).not.toBeSelected({ timeout: 200 }))
        .rejects.toThrow(NO_SUCH_ELEMENT);
    });

    test('toBeEnabled and toBeChecked still fail (unchanged)', async () => {
      await expect(mwExpect(locatorForMissingElement()).toBeEnabled({ timeout: 200 })).rejects.toThrow(ExpectError);
      await expect(mwExpect(locatorForMissingElement()).toBeChecked({ timeout: 200 })).rejects.toThrow(ExpectError);
    });

    test('toBeHidden and not.toBeVisible still pass (visibility tolerates absence)', async () => {
      await mwExpect(locatorForMissingElement()).toBeHidden({ timeout: 200 });
      await mwExpect(locatorForMissingElement()).not.toBeVisible({ timeout: 200 });
    });

    test('a late-appearing disabled element satisfies toBeDisabled once it shows up', async () => {
      const driver = createMockDriver(hierarchy);
      const locator = new Locator(driver, { kind: 'testId', value: 'lateBtn' });
      setTimeout(() => driver._setHierarchy([
        node({ type: 'Button', label: 'Late', identifier: 'lateBtn', isEnabled: false }),
      ]), 150);
      await mwExpect(locator).toBeDisabled({ timeout: 2000 });
    });
  });

  test.describe('toBeSelected', () => {
    test('passes when element is selected', async () => {
      const selectedTree: ViewNode[] = [
        node({
          type: 'Window',
          children: [
            node({
              type: 'Tab',
              label: 'Home',
              identifier: 'homeTab',
              isSelected: true,
              bounds: { x: 0, y: 0, width: 100, height: 44 },
            }),
          ],
        }),
      ];
      const driver = createMockDriver(selectedTree);
      const locator = new Locator(driver, { kind: 'testId', value: 'homeTab' });
      await mwExpect(locator).toBeSelected();
    });
  });

  test.describe('toBeFocused', () => {
    test('passes when element is focused', async () => {
      const focusedTree: ViewNode[] = [
        node({
          type: 'Window',
          children: [
            node({
              type: 'TextField',
              label: 'Email',
              identifier: 'emailField',
              isFocused: true,
              bounds: { x: 0, y: 0, width: 300, height: 44 },
            }),
          ],
        }),
      ];
      const driver = createMockDriver(focusedTree);
      const locator = new Locator(driver, { kind: 'testId', value: 'emailField' });
      await mwExpect(locator).toBeFocused();
    });
  });

  test.describe('toBeHidden', () => {
    test('passes when element is not visible', async () => {
      const hiddenTree: ViewNode[] = [
        node({
          type: 'Window',
          children: [
            node({
              type: 'Button',
              label: 'Secret',
              identifier: 'secretBtn',
              isVisible: false,
              bounds: { x: 0, y: 0, width: 100, height: 44 },
            }),
          ],
        }),
      ];
      const driver = createMockDriver(hiddenTree);
      const locator = new Locator(driver, { kind: 'testId', value: 'secretBtn' });
      await mwExpect(locator).toBeHidden();
    });

    test('passes when element does not exist', async () => {
      const emptyTree: ViewNode[] = [
        node({ type: 'Window', children: [] }),
      ];
      const driver = createMockDriver(emptyTree);
      const locator = new Locator(driver, { kind: 'testId', value: 'nonexistent' });
      await mwExpect(locator).toBeHidden();
    });

    test('fails when element is visible', async () => {
      const driver = createMockDriver(hierarchy);
      const locator = new Locator(driver, { kind: 'label', value: 'Submit' });
      await expect(mwExpect(locator).toBeHidden({ timeout: 200 })).rejects.toThrow(
        /Expected element to be hidden/,
      );
    });
  });

  test.describe('toBeChecked', () => {
    test('passes when element is checked', async () => {
      const checkedTree: ViewNode[] = [
        node({
          type: 'Window',
          children: [
            node({
              type: 'Checkbox',
              label: 'Agree',
              identifier: 'agreeCheck',
              isChecked: true,
              bounds: { x: 0, y: 0, width: 44, height: 44 },
            }),
          ],
        }),
      ];
      const driver = createMockDriver(checkedTree);
      const locator = new Locator(driver, { kind: 'testId', value: 'agreeCheck' });
      await mwExpect(locator).toBeChecked();
    });

    test('not.toBeChecked passes when unchecked', async () => {
      const uncheckedTree: ViewNode[] = [
        node({
          type: 'Window',
          children: [
            node({
              type: 'Checkbox',
              label: 'Agree',
              identifier: 'agreeCheck',
              isChecked: false,
              bounds: { x: 0, y: 0, width: 44, height: 44 },
            }),
          ],
        }),
      ];
      const driver = createMockDriver(uncheckedTree);
      const locator = new Locator(driver, { kind: 'testId', value: 'agreeCheck' });
      await mwExpect(locator).not.toBeChecked();
    });
  });

  test.describe('toHaveCount', () => {
    const listTree: ViewNode[] = [
      node({
        type: 'Window',
        children: [
          node({ type: 'Cell', label: 'A', bounds: { x: 0, y: 0, width: 390, height: 44 } }),
          node({ type: 'Cell', label: 'B', bounds: { x: 0, y: 44, width: 390, height: 44 } }),
          node({ type: 'Cell', label: 'C', bounds: { x: 0, y: 88, width: 390, height: 44 } }),
        ],
      }),
    ];

    test('passes with correct count', async () => {
      const driver = createMockDriver(listTree);
      const locator = new Locator(driver, { kind: 'type', value: 'Cell' });
      await mwExpect(locator).toHaveCount(3);
    });

    test('fails with wrong count', async () => {
      const driver = createMockDriver(listTree);
      const locator = new Locator(driver, { kind: 'type', value: 'Cell' });
      await expect(mwExpect(locator).toHaveCount(5, { timeout: 200 })).rejects.toThrow(ExpectError);
    });

    test('not.toHaveCount passes when count differs', async () => {
      const driver = createMockDriver(listTree);
      const locator = new Locator(driver, { kind: 'type', value: 'Cell' });
      await mwExpect(locator).not.toHaveCount(5);
    });

    test('passes with zero count', async () => {
      const driver = createMockDriver(listTree);
      const locator = new Locator(driver, { kind: 'type', value: 'Button' });
      await mwExpect(locator).toHaveCount(0);
    });
  });

  test.describe('toBeEmpty', () => {
    test('passes when value is empty', async () => {
      const emptyValueTree: ViewNode[] = [
        node({
          type: 'Window',
          children: [
            node({
              type: 'TextField',
              label: 'Search',
              identifier: 'searchField',
              value: '',
              bounds: { x: 0, y: 0, width: 300, height: 44 },
            }),
          ],
        }),
      ];
      const driver = createMockDriver(emptyValueTree);
      const locator = new Locator(driver, { kind: 'testId', value: 'searchField' });
      await mwExpect(locator).toBeEmpty();
    });

    test('fails when value is not empty', async () => {
      const filledTree: ViewNode[] = [
        node({
          type: 'Window',
          children: [
            node({
              type: 'TextField',
              label: 'Search',
              identifier: 'searchField',
              value: 'hello',
              bounds: { x: 0, y: 0, width: 300, height: 44 },
            }),
          ],
        }),
      ];
      const driver = createMockDriver(filledTree);
      const locator = new Locator(driver, { kind: 'testId', value: 'searchField' });
      await expect(mwExpect(locator).toBeEmpty({ timeout: 200 })).rejects.toThrow(ExpectError);
    });

    // Playwright's toBeEmpty() inspects an input's value but any other
    // element's text. A label or static text with content is not empty, even
    // though it has no `value`.
    test('fails for a text element that has text but no value', async () => {
      const tree: ViewNode[] = [
        node({ type: 'StaticText', text: 'Payment failed', identifier: 'status' }),
      ];
      const driver = createMockDriver(tree);
      const locator = new Locator(driver, { kind: 'testId', value: 'status' });
      await expect(mwExpect(locator).toBeEmpty({ timeout: 200 })).rejects.toThrow('Expected element to be empty, but got "Payment failed"');
    });

    test('fails for an iOS label whose content is in `label` only', async () => {
      const tree: ViewNode[] = [
        node({ type: 'StaticText', label: 'Basic UI', identifier: 'title' }),
      ];
      const driver = createMockDriver(tree);
      const locator = new Locator(driver, { kind: 'testId', value: 'title' });
      await expect(mwExpect(locator).toBeEmpty({ timeout: 200 })).rejects.toThrow(ExpectError);
    });

    test('not.toBeEmpty passes for a text element with text but no value', async () => {
      const tree: ViewNode[] = [
        node({ type: 'StaticText', text: 'Payment failed', identifier: 'status' }),
      ];
      const driver = createMockDriver(tree);
      const locator = new Locator(driver, { kind: 'testId', value: 'status' });
      await mwExpect(locator).not.toBeEmpty({ timeout: 200 });
    });

    test('passes for an empty text field that has an accessibility label', async () => {
      const tree: ViewNode[] = [
        node({ type: 'TextField', label: 'Email', identifier: 'email', value: '' }),
      ];
      const driver = createMockDriver(tree);
      const locator = new Locator(driver, { kind: 'testId', value: 'email' });
      await mwExpect(locator).toBeEmpty({ timeout: 200 });
    });

    test('passes for an empty Android EditText (android.widget.EditText) with a label', async () => {
      const tree: ViewNode[] = [
        node({ type: 'android.widget.EditText', label: 'text_field', identifier: 'com.app:id/text_field' }),
      ];
      const driver = createMockDriver(tree);
      const locator = new Locator(driver, { kind: 'testId', value: 'text_field' });
      await mwExpect(locator).toBeEmpty({ timeout: 200 });
    });

    test('not.toBeEmpty passes when value is not empty', async () => {
      const filledTree: ViewNode[] = [
        node({
          type: 'Window',
          children: [
            node({
              type: 'TextField',
              label: 'Name',
              identifier: 'nameField',
              value: 'Alice',
              bounds: { x: 0, y: 0, width: 300, height: 44 },
            }),
          ],
        }),
      ];
      const driver = createMockDriver(filledTree);
      const locator = new Locator(driver, { kind: 'testId', value: 'nameField' });
      await mwExpect(locator).not.toBeEmpty();
    });
  });

  test.describe('toHaveValue', () => {
    test('passes with exact value match', async () => {
      const valueTree: ViewNode[] = [
        node({
          type: 'Window',
          children: [
            node({
              type: 'Slider',
              label: 'Volume',
              identifier: 'volumeSlider',
              value: '75%',
              bounds: { x: 0, y: 0, width: 300, height: 44 },
            }),
          ],
        }),
      ];
      const driver = createMockDriver(valueTree);
      const locator = new Locator(driver, { kind: 'testId', value: 'volumeSlider' });
      await mwExpect(locator).toHaveValue('75%');
    });

    test('passes with regex value match', async () => {
      const valueTree: ViewNode[] = [
        node({
          type: 'Window',
          children: [
            node({
              type: 'Slider',
              label: 'Volume',
              identifier: 'volumeSlider',
              value: '75%',
              bounds: { x: 0, y: 0, width: 300, height: 44 },
            }),
          ],
        }),
      ];
      const driver = createMockDriver(valueTree);
      const locator = new Locator(driver, { kind: 'testId', value: 'volumeSlider' });
      await mwExpect(locator).toHaveValue(/\d+%/);
    });
  });

  test.describe('value assertions', () => {
    test('toBe passes with equal values', () => {
      mwExpect(42).toBe(42);
      mwExpect('hello').toBe('hello');
      mwExpect(true).toBe(true);
    });

    test('toBe fails with different values', () => {
      expect(() => mwExpect(236.25).toBe(431.93)).toThrow(ExpectError);
    });

    test('toBe uses Object.is semantics', () => {
      expect(() => mwExpect(Number.NaN).toBe(Number.NaN)).not.toThrow();
      expect(() => mwExpect(0).toBe(-0)).toThrow(ExpectError);
    });

    test('not.toBe passes with different values', () => {
      mwExpect(1).not.toBe(2);
    });

    test('not.toBe fails with equal values', () => {
      expect(() => mwExpect(42).not.toBe(42)).toThrow(ExpectError);
    });

    test('toEqual passes with deep equality', () => {
      mwExpect({ a: 1, b: [2, 3] }).toEqual({ a: 1, b: [2, 3] });
    });

    test('toEqual fails with different objects', () => {
      expect(() => mwExpect({ a: 1 }).toEqual({ a: 2 })).toThrow(ExpectError);
    });

    test('toBeTruthy and toBeFalsy', () => {
      mwExpect(1).toBeTruthy();
      mwExpect('yes').toBeTruthy();
      mwExpect(0).toBeFalsy();
      mwExpect('').toBeFalsy();
      mwExpect(null).toBeFalsy();
    });

    test('toBeGreaterThan and toBeLessThan', () => {
      mwExpect(10).toBeGreaterThan(5);
      mwExpect(5).toBeLessThan(10);
      expect(() => mwExpect(5).toBeGreaterThan(10)).toThrow(ExpectError);
      expect(() => mwExpect(10).toBeLessThan(5)).toThrow(ExpectError);
    });

    test('toBeCloseTo passes within precision', () => {
      mwExpect(0.1 + 0.2).toBeCloseTo(0.3);
      mwExpect(1.005).toBeCloseTo(1.0, 1);
    });

    test('toBeCloseTo fails outside precision', () => {
      expect(() => mwExpect(0.5).toBeCloseTo(1.0)).toThrow(ExpectError);
    });

    test('toContain works with arrays and strings', () => {
      mwExpect([1, 2, 3]).toContain(2);
      mwExpect('hello world').toContain('world');
      expect(() => mwExpect([1, 2]).toContain(5)).toThrow(ExpectError);
    });

    test('toBeNull and toBeUndefined', () => {
      mwExpect(null).toBeNull();
      mwExpect(undefined).toBeUndefined();
      expect(() => mwExpect(0).toBeNull()).toThrow(ExpectError);
      expect(() => mwExpect(null).toBeUndefined()).toThrow(ExpectError);
    });

    test('toMatch passes with regex', () => {
      mwExpect('hello world').toMatch(/world/);
      mwExpect('abc123').toMatch(String.raw`\d+`);
    });

    test('toMatch fails when no match', () => {
      expect(() => mwExpect('hello').toMatch(/xyz/)).toThrow(ExpectError);
    });

    test('toBeInstanceOf passes with correct type', () => {
      mwExpect(new Error('test')).toBeInstanceOf(Error);
      mwExpect([1, 2]).toBeInstanceOf(Array);
    });

    test('toBeInstanceOf fails with wrong type', () => {
      expect(() => mwExpect('hello').toBeInstanceOf(Array)).toThrow(ExpectError);
    });

    test('toBeDefined passes with defined values', () => {
      mwExpect(0).toBeDefined();
      mwExpect('').toBeDefined();
      mwExpect(null).toBeDefined();
    });

    test('toBeDefined fails with undefined', () => {
      expect(() => mwExpect(undefined).toBeDefined()).toThrow(ExpectError);
    });

    test('toBeGreaterThanOrEqual and toBeLessThanOrEqual', () => {
      mwExpect(10).toBeGreaterThanOrEqual(10);
      mwExpect(10).toBeGreaterThanOrEqual(5);
      mwExpect(5).toBeLessThanOrEqual(5);
      mwExpect(5).toBeLessThanOrEqual(10);
      expect(() => mwExpect(5).toBeGreaterThanOrEqual(10)).toThrow(ExpectError);
      expect(() => mwExpect(10).toBeLessThanOrEqual(5)).toThrow(ExpectError);
    });

    test('toBeNaN passes with NaN', () => {
      mwExpect(Number.NaN).toBeNaN();
    });

    test('toBeNaN fails with number', () => {
      expect(() => mwExpect(42).toBeNaN()).toThrow(ExpectError);
    });

    test('toContainEqual passes with deep match', () => {
      mwExpect([{ a: 1 }, { b: 2 }]).toContainEqual({ b: 2 });
    });

    test('toContainEqual fails when no deep match', () => {
      expect(() => mwExpect([{ a: 1 }]).toContainEqual({ a: 2 })).toThrow(ExpectError);
    });

    test('toHaveLength passes with correct length', () => {
      mwExpect([1, 2, 3]).toHaveLength(3);
      mwExpect('hello').toHaveLength(5);
    });

    test('toHaveLength fails with wrong length', () => {
      expect(() => mwExpect([1, 2]).toHaveLength(5)).toThrow(ExpectError);
    });

    test('toHaveProperty passes with existing key', () => {
      mwExpect({ name: 'Gil' }).toHaveProperty('name');
      mwExpect({ name: 'Gil' }).toHaveProperty('name', 'Gil');
    });

    test('toHaveProperty fails with missing key or wrong value', () => {
      expect(() => mwExpect({ a: 1 }).toHaveProperty('b')).toThrow(ExpectError);
      expect(() => mwExpect({ a: 1 }).toHaveProperty('a', 2)).toThrow(ExpectError);
    });

    test('toMatchObject passes with subset', () => {
      mwExpect({ a: 1, b: 2, c: 3 }).toMatchObject({ a: 1, c: 3 });
    });

    test('toMatchObject fails with different values', () => {
      expect(() => mwExpect({ a: 1 }).toMatchObject({ a: 2 })).toThrow(ExpectError);
    });

    test('toStrictEqual passes with same type and value', () => {
      mwExpect({ a: 1 }).toStrictEqual({ a: 1 });
    });

    test('toStrictEqual fails with different values', () => {
      expect(() => mwExpect({ a: 1 }).toStrictEqual({ a: 2 })).toThrow(ExpectError);
    });

    test('toThrow passes when function throws', () => {
      mwExpect(() => { throw new Error('boom'); }).toThrow();
      mwExpect(() => { throw new Error('boom'); }).toThrow('boom');
      mwExpect(() => { throw new Error('boom'); }).toThrow(/bo+m/);
    });

    test('toThrow fails when function does not throw', () => {
      expect(() => mwExpect(() => {}).toThrow()).toThrow(ExpectError);
    });

    test('toThrow fails with non-function', () => {
      expect(() => mwExpect(42).toThrow()).toThrow(ExpectError);
    });

    test('toThrow fails when error does not match', () => {
      expect(() => mwExpect(() => { throw new Error('boom'); }).toThrow('bang')).toThrow(ExpectError);
    });

    test('locators still route to LocatorAssertions', async () => {
      const driver = createMockDriver(hierarchy);
      const locator = new Locator(driver, { kind: 'testId', value: 'submitBtn' });
      // This should use LocatorAssertions, not ValueAssertions
      await mwExpect(locator).toBeVisible();
    });
  });

  test.describe('auto-retry', () => {
    test('retries until assertion passes', async () => {
      const initialTree: ViewNode[] = [
        node({
          type: 'Window',
          children: [
            node({
              type: 'StaticText',
              label: 'Status',
              identifier: 'status',
              text: 'Loading...',
            }),
          ],
        }),
      ];
      const updatedTree: ViewNode[] = [
        node({
          type: 'Window',
          children: [
            node({
              type: 'StaticText',
              label: 'Status',
              identifier: 'status',
              text: 'Done!',
            }),
          ],
        }),
      ];

      let callCount = 0;
      const driver = createMockDriver(initialTree);
      // Override getViewHierarchy to switch after 3 calls
      (driver as any).getViewHierarchy = async () => {
        callCount++;
        return callCount >= 3 ? updatedTree : initialTree;
      };

      const locator = new Locator(driver, {
        kind: 'testId',
        value: 'status',
      });

      await mwExpect(locator).toHaveText('Done!', { timeout: 2000 });
    });
  });
});

test('toBeVisible uses expectTimeout from locator options as default', async () => {
  const driver = createMockDriver([node({ type: 'Button', label: 'Submit', isVisible: false })]);
  const locator = Locator.root(driver, { expectTimeout: 100 }).getByLabel('Submit');

  const start = Date.now();
  await expect(mwExpect(locator).toBeVisible()).rejects.toThrow();
  const elapsed = Date.now() - start;

  expect(elapsed).toBeGreaterThanOrEqual(90);
  expect(elapsed).toBeLessThan(1_000);
});

test('per-call timeout overrides expectTimeout from locator options', async () => {
  const driver = createMockDriver([node({ type: 'Button', label: 'Submit', isVisible: false })]);
  const locator = Locator.root(driver, { expectTimeout: 5_000 }).getByLabel('Submit');

  const start = Date.now();
  await expect(mwExpect(locator).toBeVisible({ timeout: 100 })).rejects.toThrow();
  const elapsed = Date.now() - start;

  expect(elapsed).toBeLessThan(1_000);
});

test.describe('custom message', () => {
  test('prefixes the failure of a sync value assertion', () => {
    expect(() => mwExpect(false, 'hello world').toBe(true))
      .toThrow(/^hello world\n\n/);
  });

  test('prefixes the failure of an async locator assertion', async () => {
    const driver = createMockDriver(hierarchy);
    const locator = new Locator(driver, { kind: 'testId', value: 'hiddenBtn' });

    await expect(mwExpect(locator, 'submit should appear').toBeVisible({ timeout: 200 }))
      .rejects.toThrow(/^submit should appear\n\n/);
  });

  test('survives negation via not', async () => {
    const driver = createMockDriver(hierarchy);
    const locator = new Locator(driver, { kind: 'testId', value: 'submitBtn' });

    await expect(mwExpect(locator, 'submit should be gone').not.toBeVisible({ timeout: 200 }))
      .rejects.toThrow(/^submit should be gone\n\n/);
  });

  test('keeps the original failure text after the message', () => {
    expect(() => mwExpect(1, 'counts must match').toBe(2))
      .toThrow(/counts must match\n\nExpected 2, but received 1/);
  });

  test('does not affect passing assertions', async () => {
    const driver = createMockDriver(hierarchy);
    const locator = new Locator(driver, { kind: 'testId', value: 'submitBtn' });

    await mwExpect(locator, 'submit should appear').toBeVisible();
  });
});

test.describe('custom message details', () => {
  test('still throws an ExpectError, so instanceof checks keep working', async () => {
    const driver = createMockDriver(hierarchy);
    const locator = new Locator(driver, { kind: 'testId', value: 'hiddenBtn' });

    await expect(mwExpect(locator, 'submit should appear').toBeVisible({ timeout: 200 }))
      .rejects.toThrow(ExpectError);
  });

  test('prefixes the message exactly once when chained through not', async () => {
    const driver = createMockDriver(hierarchy);
    const locator = new Locator(driver, { kind: 'testId', value: 'submitBtn' });

    const error = await mwExpect(locator, 'unique-marker').not.toBeVisible({ timeout: 200 })
      .then(() => null, (e: Error) => e);

    expect(error).not.toBeNull();
    expect(error!.message.split('unique-marker').length - 1).toBe(1);
  });

  test('reports the underlying driver failure alongside the message', async () => {
    const driver = createMockDriver(hierarchy);
    driver.getViewHierarchy = async () => { throw new TypeError('driver exploded'); };
    const locator = new Locator(driver, { kind: 'testId', value: 'submitBtn' });

    await expect(mwExpect(locator, 'submit should appear').toBeVisible({ timeout: 200 }))
      .rejects.toThrow(/^submit should appear\n\ndriver exploded/);
  });

  test('leaves the failure untouched when no message is given', async () => {
    const driver = createMockDriver(hierarchy);
    const locator = new Locator(driver, { kind: 'testId', value: 'hiddenBtn' });

    await expect(mwExpect(locator).toBeVisible({ timeout: 200 }))
      .rejects.toThrow(/^Expected element to be visible/);
  });

  test('applies to value matchers other than toBe', () => {
    expect(() => mwExpect([1, 2], 'list must contain 3').toContain(3))
      .toThrow(/^list must contain 3\n\n/);
  });
});

// A step function that records the title of every step it wraps, then runs the body.
function recordingStepFn(): { stepFn: StepFn; titles: string[] } {
  const titles: string[] = [];
  const stepFn: StepFn = (title, body) => {
    titles.push(title);
    return body();
  };
  return { stepFn, titles };
}

test.describe('custom message as an object', () => {
  test('accepts the { message } form like Playwright', () => {
    expect(() => mwExpect(false, { message: 'hello world' }).toBe(true))
      .toThrow(/^hello world\n\n/);
  });

  test('behaves as if no message was given when the object omits one', () => {
    expect(() => mwExpect(1, {}).toBe(2))
      .toThrow(/^Expected 2, but received 1/);
  });
});

test.describe('custom message as the step title', () => {
  test('replaces the default matcher title', async () => {
    const { stepFn, titles } = recordingStepFn();
    const driver = createMockDriver(hierarchy);
    const locator = new Locator(driver, { kind: 'testId', value: 'submitBtn' });
    locator._stepFn = stepFn;

    await mwExpect(locator, 'submit button is on screen').toBeVisible();

    expect(titles).toContain('submit button is on screen');
    expect(titles).not.toContain('expect.toBeVisible()');
  });

  test('falls back to the matcher title when no message is given', async () => {
    const { stepFn, titles } = recordingStepFn();
    const driver = createMockDriver(hierarchy);
    const locator = new Locator(driver, { kind: 'testId', value: 'submitBtn' });
    locator._stepFn = stepFn;

    await mwExpect(locator).toBeVisible();

    expect(titles).toContain('expect.toBeVisible()');
  });

  test('replaces the negated matcher title too', async () => {
    const { stepFn, titles } = recordingStepFn();
    const driver = createMockDriver(hierarchy);
    const locator = new Locator(driver, { kind: 'testId', value: 'hiddenBtn' });
    locator._stepFn = stepFn;

    await mwExpect(locator, 'hidden button stays hidden').not.toBeVisible();

    expect(titles).toContain('hidden button stays hidden');
    expect(titles).not.toContain('expect.not.toBeVisible()');
  });
});

test.describe('expect.soft', () => {
  const recorded: ExpectError[] = [];
  const recordInsteadOfThrowing = (error: ExpectError): void => { recorded.push(error); };
  const throwLikeAHardAssertion = (error: ExpectError): void => { throw error; };

  test.beforeEach(() => {
    recorded.length = 0;
    setSoftFailureHandler(recordInsteadOfThrowing);
  });

  test.afterAll(() => {
    setSoftFailureHandler(throwLikeAHardAssertion);
  });

  test('hands a failed sync assertion to the handler instead of throwing', () => {
    mwExpect.soft(1).toBe(2);

    expect(recorded).toHaveLength(1);
    expect(recorded[0]).toBeInstanceOf(ExpectError);
    expect(recorded[0].message).toContain('Expected 2, but received 1');
  });

  test('hands a failed async locator assertion to the handler instead of rejecting', async () => {
    const driver = createMockDriver(hierarchy);
    const locator = new Locator(driver, { kind: 'testId', value: 'hiddenBtn' });

    await mwExpect.soft(locator).toBeVisible({ timeout: 200 });

    expect(recorded).toHaveLength(1);
  });

  test('keeps running so later soft failures are collected too', () => {
    mwExpect.soft(1).toBe(2);
    mwExpect.soft('a').toBe('b');

    expect(recorded).toHaveLength(2);
  });

  test('records nothing when the assertion passes', async () => {
    const driver = createMockDriver(hierarchy);
    const locator = new Locator(driver, { kind: 'testId', value: 'submitBtn' });

    mwExpect.soft(1).toBe(1);
    await mwExpect.soft(locator).toBeVisible();

    expect(recorded).toHaveLength(0);
  });

  test('survives negation via not', async () => {
    const driver = createMockDriver(hierarchy);
    const locator = new Locator(driver, { kind: 'testId', value: 'submitBtn' });

    await mwExpect.soft(locator).not.toBeVisible({ timeout: 200 });

    expect(recorded).toHaveLength(1);
  });

  test('keeps the custom message in the recorded failure', () => {
    mwExpect.soft(1, 'counts must match').toBe(2);

    expect(recorded[0].message).toMatch(/^counts must match\n\nExpected 2, but received 1/);
  });

  test('marks the reporter step title as soft', async () => {
    const { stepFn, titles } = recordingStepFn();
    const driver = createMockDriver(hierarchy);
    const locator = new Locator(driver, { kind: 'testId', value: 'submitBtn' });
    locator._stepFn = stepFn;

    await mwExpect.soft(locator).toBeVisible();
    await mwExpect.soft(locator).not.toBeHidden();

    expect(titles).toContain('expect.soft.toBeVisible()');
    expect(titles).toContain('expect.soft.not.toBeHidden()');
  });

  test('throws like a hard assertion when no runner installed a handler', () => {
    setSoftFailureHandler(throwLikeAHardAssertion);
    expect(() => mwExpect.soft(1).toBe(2)).toThrow(ExpectError);
  });
});

// Value assertions (expect(42).toBe(42)) have no locator/page to source a
// _stepFn from, so they used to report no step at all, pass or fail — unlike
// LocatorAssertions/PageAssertions/WebLocatorAssertions and unlike real
// Playwright's own expect(), which reports every matcher as a step. This
// exercises the fix: a runner-installed defaultStepFn now covers plain values
// too, while still throwing synchronously (unchanged) so unawaited call sites
// like `expect(await x.count()).toBeGreaterThan(0)` keep working.
test.describe('value assertions report a reporter step', () => {
  test.afterEach(() => {
    setDefaultStepFn(null);
  });

  test('records a step for a passing value assertion', () => {
    const { stepFn, titles } = recordingStepFn();
    setDefaultStepFn(stepFn);

    mwExpect(2).toBeGreaterThan(1);

    expect(titles).toContain('expect.toBeGreaterThan()');
  });

  test('records a step for a failing value assertion, and still throws synchronously', () => {
    const { stepFn, titles } = recordingStepFn();
    setDefaultStepFn(stepFn);

    expect(() => mwExpect(1).toBeGreaterThan(2)).toThrow('Expected 1 > 2');
    expect(titles).toContain('expect.toBeGreaterThan()');
  });

  test('uses the custom message as the step title, like locator assertions', () => {
    const { stepFn, titles } = recordingStepFn();
    setDefaultStepFn(stepFn);

    mwExpect(2, 'should be greater than one').toBeGreaterThan(1);

    expect(titles).toContain('should be greater than one');
  });

  test('reports nothing when no runner installed a defaultStepFn', () => {
    setDefaultStepFn(null);
    expect(() => mwExpect(1).toBe(1)).not.toThrow();
    expect(() => mwExpect(1).toBeGreaterThan(2)).toThrow(ExpectError);
  });

  test('records a step for toThrow() called with a non-function, and still throws synchronously', () => {
    const { stepFn, titles } = recordingStepFn();
    setDefaultStepFn(stepFn);

    expect(() => mwExpect(42).toThrow()).toThrow('Expected a function, but received 42');
    expect(titles).toContain('expect.toThrow()');
  });

  test('toThrow() with a non-function still throws through .not', () => {
    const { stepFn } = recordingStepFn();
    setDefaultStepFn(stepFn);

    expect(() => mwExpect(42).not.toThrow()).toThrow('Expected a function, but received 42');
  });

  test('a StepFn that throws synchronously does not turn a passing assertion into a failure', () => {
    const throwingStepFn: StepFn = () => { throw new Error('reporter blew up'); };
    setDefaultStepFn(throwingStepFn);

    expect(() => mwExpect(1).toBe(1)).not.toThrow();
  });

  test('a StepFn that throws synchronously does not replace the real ExpectError of a failing assertion', () => {
    const throwingStepFn: StepFn = () => { throw new Error('reporter blew up'); };
    setDefaultStepFn(throwingStepFn);

    expect(() => mwExpect(1).toBeGreaterThan(2)).toThrow('Expected 1 > 2');
  });
});
