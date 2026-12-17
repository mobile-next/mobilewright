import { test, expect } from '@playwright/test';
import type {
  MobilewrightDriver,
  ViewNode,
  Orientation,
  AppInfo,
  DeviceInfo,
  ScreenshotOptions,
} from '@mobilewright/protocol';
import { Locator, LocatorError, StrictModeViolationError } from './locator.js';
import { expect as mobileExpect } from './expect.js';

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

// Runs an action on a locator for the given test id and returns the titles of the steps it emitted.
async function stepTitlesOf(
  driver: MobilewrightDriver,
  testId: string,
  action: (locator: Locator) => Promise<void>,
): Promise<string[]> {
  const titles: string[] = [];
  const locator = new Locator(driver, { kind: 'testId', value: testId });
  locator._stepFn = (title, body) => {
    titles.push(title);
    return body();
  };
  await action(locator);
  return titles;
}

type CallTracker = {
  tapCalls: any[][];
  doubleTapCalls: any[][];
  longPressCalls: any[][];
  typeTextCalls: any[][];
  pressKeysCalls: any[][];
  fillCalls: any[][];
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
    pressKeysCalls: [],
    fillCalls: [],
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
    pressKeys: async (...args: any[]) => { tracker.pressKeysCalls.push(args); },
    fill: async (...args: any[]) => { tracker.fillCalls.push(args); },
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

test.describe('Locator', () => {
  const hierarchy: ViewNode[] = [
    node({
      type: 'Window',
      children: [
        node({
          type: 'Button',
          label: 'Submit',
          identifier: 'submitBtn',
          bounds: { x: 20, y: 100, width: 200, height: 50 },
        }),
        node({
          type: 'TextField',
          label: 'Email',
          identifier: 'emailField',
          bounds: { x: 20, y: 200, width: 350, height: 44 },
        }),
        node({
          type: 'Button',
          label: 'Cancel',
          identifier: 'cancelBtn',
          isEnabled: false,
          bounds: { x: 20, y: 300, width: 200, height: 50 },
        }),
      ],
    }),
  ];

  test.describe('tap', () => {
    test('taps at center of matched element', async () => {
      const driver = createMockDriver(hierarchy);
      const locator = new Locator(driver, {
        kind: 'label',
        value: 'Submit',
      });

      await locator.tap();

      expect(driver._tracker.tapCalls).toEqual([[120, 125]]);
    });

    test('throws LocatorError when element not found', async () => {
      const driver = createMockDriver(hierarchy);
      const locator = new Locator(driver, {
        kind: 'label',
        value: 'Nonexistent',
      }, { timeout: 200 });

      await expect(locator.tap()).rejects.toThrow(LocatorError);
    });
  });

  test.describe('swipe', () => {
    test('swipes from element center in the given direction', async () => {
      const driver = createMockDriver(hierarchy);
      const locator = new Locator(driver, { kind: 'label', value: 'Submit' });

      await locator.swipe({ direction: 'left' });

      expect(driver._tracker.swipeCalls).toEqual([['left', { startX: 120, startY: 125 }]]);
    });

    test('throws LocatorError when element not found', async () => {
      const driver = createMockDriver(hierarchy);
      const locator = new Locator(driver, { kind: 'label', value: 'Nonexistent' }, { timeout: 200 });

      await expect(locator.swipe({ direction: 'left' })).rejects.toThrow(LocatorError);
    });
  });

  test.describe('clear', () => {
    test('taps to focus then asks the driver to fill the field with nothing', async () => {
      const driver = createMockDriver(hierarchy);
      const locator = new Locator(driver, {
        kind: 'testId',
        value: 'emailField',
      });

      await locator.clear();

      expect(driver._tracker.tapCalls).toEqual([[195, 222]]);
      expect(driver._tracker.fillCalls).toEqual([['']]);
    });

    test('throws LocatorError when element not found', async () => {
      const driver = createMockDriver(hierarchy);
      const locator = new Locator(driver, { kind: 'testId', value: 'missing' }, { timeout: 0 });

      await expect(locator.clear()).rejects.toThrow(LocatorError);
    });

    test('throws when the field still has text after clearing', async () => {
      // The mock fill is a no-op, so a field that starts non-empty stays
      // non-empty — emulating a select-all that never took effect on the device.
      const fieldWithResidualText: ViewNode[] = [
        node({
          type: 'TextField',
          identifier: 'emailField',
          value: 'leftover',
          bounds: { x: 20, y: 200, width: 350, height: 44 },
        }),
      ];
      const driver = createMockDriver(fieldWithResidualText);
      const locator = new Locator(driver, { kind: 'testId', value: 'emailField' });

      await expect(locator.clear()).rejects.toThrow(LocatorError);
    });
  });

  test.describe('fill', () => {
    test('taps to focus then asks the driver to fill the field', async () => {
      const driver = createMockDriver(hierarchy);
      const locator = new Locator(driver, {
        kind: 'testId',
        value: 'emailField',
      });

      await locator.fill('test@example.com');

      // Field is focused once by the tap, then filled in one step, without typing.
      expect(driver._tracker.tapCalls).toEqual([[195, 222]]);
      expect(driver._tracker.fillCalls).toEqual([['test@example.com']]);
      expect(driver._tracker.typeTextCalls).toEqual([]);
    });

    test('shows the typed text in the step title', async () => {
      const driver = createMockDriver(hierarchy);

      const titles = await stepTitlesOf(driver, 'emailField', locator => locator.fill('test@example.com'));

      expect(titles).toEqual(['locator.fill("test@example.com")']);
    });

    test('keeps a masked value out of the step title, and still fills the field with it', async () => {
      const driver = createMockDriver(hierarchy);

      const titles = await stepTitlesOf(driver, 'emailField', locator => locator.fill('s3cret-sentinel', { mask: true }));

      expect(titles).toEqual(['locator.fill(***)']);
      expect(driver._tracker.fillCalls).toEqual([['s3cret-sentinel']]);
    });
  });

  test.describe('auto-waiting', () => {
    test('waits for element to become visible', async () => {
      const hiddenNode = node({
        type: 'Button',
        label: 'Delayed',
        identifier: 'delayedBtn',
        isVisible: false,
        bounds: { x: 10, y: 10, width: 100, height: 40 },
      });

      const visibleNode = { ...hiddenNode, isVisible: true };
      const tree = [node({ type: 'Window', children: [hiddenNode] })];
      const treeVisible = [
        node({ type: 'Window', children: [visibleNode] }),
      ];

      const driver = createMockDriver(tree);
      let callCount = 0;
      (driver as any).getViewHierarchy = async () => {
        callCount++;
        return callCount >= 3 ? treeVisible : tree;
      };

      const locator = new Locator(driver, {
        kind: 'testId',
        value: 'delayedBtn',
      }, { timeout: 2000, pollInterval: 10, stabilityDelay: 10 });

      await locator.tap();
      expect(driver._tracker.tapCalls.length).toBeGreaterThan(0);
    });

    test('rejects action on disabled element after timeout', async () => {
      const driver = createMockDriver(hierarchy);
      const locator = new Locator(driver, {
        kind: 'testId',
        value: 'cancelBtn',
      }, { timeout: 200 });

      await expect(locator.tap()).rejects.toThrow(/not enabled/);
    });

    test('isVisible rethrows non-locator errors', async () => {
      const driver = createMockDriver([]);
      driver.getViewHierarchy = async () => {
        throw new Error('device disconnected');
      };

      const locator = new Locator(driver, { kind: 'testId', value: 'missing' });

      await expect(locator.isVisible()).rejects.toThrow('device disconnected');
    });
  });

  test.describe('waitFor', () => {
    test('resolves immediately when element is already visible', async () => {
      const driver = createMockDriver(hierarchy);
      const locator = new Locator(driver, {
        kind: 'label',
        value: 'Submit',
      });

      await locator.waitFor({ state: 'visible' });
      const text = await locator.getText({ timeout: 0 });
      expect(text).toBe('Submit');
    });

    test('waits for hidden state', async () => {
      const emptyTree: ViewNode[] = [
        node({ type: 'Window', children: [] }),
      ];
      const driver = createMockDriver(hierarchy);
      let callCount = 0;
      (driver as any).getViewHierarchy = async () => {
        callCount++;
        return callCount >= 2 ? emptyTree : hierarchy;
      };

      const locator = new Locator(driver, {
        kind: 'label',
        value: 'Submit',
      }, { timeout: 2000, pollInterval: 10 });

      // waitFor hidden should resolve once the element disappears
      await locator.waitFor({ state: 'hidden' });
    });
  });

  test.describe('getText', () => {
    test('returns text/label/value of matched element', async () => {
      const treeWithText: ViewNode[] = [
        node({
          type: 'Window',
          children: [
            node({
              type: 'StaticText',
              label: 'Welcome',
              text: 'Welcome back!',
              bounds: { x: 10, y: 10, width: 200, height: 30 },
            }),
          ],
        }),
      ];
      const driver = createMockDriver(treeWithText);
      const locator = new Locator(driver, {
        kind: 'label',
        value: 'Welcome',
      });

      const text = await locator.getText();
      expect(text).toBe('Welcome back!');
    });
  });

  test.describe('collection methods', () => {
    const listTree: ViewNode[] = [
      node({
        type: 'Window',
        children: [
          node({ type: 'Cell', label: 'Apple', bounds: { x: 0, y: 0, width: 390, height: 44 } }),
          node({ type: 'Cell', label: 'Banana', bounds: { x: 0, y: 44, width: 390, height: 44 } }),
          node({ type: 'Cell', label: 'Cherry', bounds: { x: 0, y: 88, width: 390, height: 44 } }),
        ],
      }),
    ];

    test('count returns number of matching elements', async () => {
      const driver = createMockDriver(listTree);
      const locator = new Locator(driver, { kind: 'type', value: 'Cell' });

      const result = await locator.count();
      expect(result).toBe(3);
    });

    test('count returns zero when nothing matches', async () => {
      const driver = createMockDriver(listTree);
      const locator = new Locator(driver, { kind: 'type', value: 'Button' });

      const result = await locator.count();
      expect(result).toBe(0);
    });

    test('all returns a locator for each match', async () => {
      const driver = createMockDriver(listTree);
      const locator = new Locator(driver, { kind: 'type', value: 'Cell' });

      const locators = await locator.all();
      expect(locators).toHaveLength(3);

      const texts = await Promise.all(locators.map(l => l.getText()));
      expect(texts).toEqual(['Apple', 'Banana', 'Cherry']);
    });

    test('first returns the first match', async () => {
      const driver = createMockDriver(listTree);
      const locator = new Locator(driver, { kind: 'type', value: 'Cell' });

      const text = await locator.first().getText();
      expect(text).toBe('Apple');
    });

    test('last returns the last match', async () => {
      const driver = createMockDriver(listTree);
      const locator = new Locator(driver, { kind: 'type', value: 'Cell' });

      const text = await locator.last().getText();
      expect(text).toBe('Cherry');
    });

    test('nth returns the element at the given index', async () => {
      const driver = createMockDriver(listTree);
      const locator = new Locator(driver, { kind: 'type', value: 'Cell' });

      const text = await locator.nth(1).getText();
      expect(text).toBe('Banana');
    });

    test('nth supports negative indices', async () => {
      const driver = createMockDriver(listTree);
      const locator = new Locator(driver, { kind: 'type', value: 'Cell' });

      const text = await locator.nth(-2).getText();
      expect(text).toBe('Banana');
    });

    test('nth taps the correct element', async () => {
      const driver = createMockDriver(listTree);
      const locator = new Locator(driver, { kind: 'type', value: 'Cell' });

      await locator.nth(2).tap();
      expect(driver._tracker.tapCalls).toEqual([[195, 110]]);
    });
  });

  test.describe('filter / and / or', () => {
    const tree: ViewNode[] = [
      node({
        type: 'Window',
        children: [
          node({ type: 'Cell', label: 'Apple', text: 'Apple', bounds: { x: 0, y: 0, width: 390, height: 44 } }),
          node({ type: 'Cell', label: 'Banana', text: 'Banana', bounds: { x: 0, y: 44, width: 390, height: 44 } }),
          node({ type: 'Button', label: 'Apple', identifier: 'appleBtn', bounds: { x: 0, y: 88, width: 390, height: 44 } }),
        ],
      }),
    ];

    test('filter narrows by hasText', async () => {
      const driver = createMockDriver(tree);
      const cells = new Locator(driver, { kind: 'type', value: 'Cell' });

      const text = await cells.filter({ hasText: 'Banana' }).getText();
      expect(text).toBe('Banana');
    });

    test('and matches elements satisfying both locators', async () => {
      const driver = createMockDriver(tree);
      const byRole = new Locator(driver, { kind: 'role', value: 'button' });
      const byLabel = new Locator(driver, { kind: 'label', value: 'Apple' });

      const matched = byRole.and(byLabel);
      const count = await matched.count();
      const id = (await matched.all())[0];
      expect(count).toBe(1);
      expect(await id.getText()).toBe('Apple');
    });

    test('or matches elements satisfying either locator', async () => {
      const driver = createMockDriver(tree);
      const cells = new Locator(driver, { kind: 'type', value: 'Cell' });
      const buttons = new Locator(driver, { kind: 'role', value: 'button' });

      const count = await cells.or(buttons).count();
      expect(count).toBe(3);
    });
  });

  test.describe('chaining', () => {
    test('supports chained locators', async () => {
      const treeWithList: ViewNode[] = [
        node({
          type: 'Window',
          children: [
            node({
              type: 'Table',
              identifier: 'list1',
              children: [
                node({
                  type: 'Cell',
                  label: 'Item 1',
                  bounds: { x: 0, y: 0, width: 390, height: 44 },
                }),
                node({
                  type: 'Cell',
                  label: 'Item 2',
                  bounds: { x: 0, y: 44, width: 390, height: 44 },
                }),
              ],
            }),
          ],
        }),
      ];

      const driver = createMockDriver(treeWithList);
      const locator = new Locator(driver, {
        kind: 'testId',
        value: 'list1',
      }).getByLabel('Item 2');

      await locator.tap();
      expect(driver._tracker.tapCalls).toEqual([[195, 66]]);
    });
  });

  test.describe('doubleTap', () => {
    test('double-taps at the center of the matched element', async () => {
      const driver = createMockDriver(hierarchy);
      const locator = new Locator(driver, { kind: 'label', value: 'Submit' });

      await locator.doubleTap();

      expect(driver._tracker.doubleTapCalls).toEqual([[120, 125]]);
    });

    test('throws LocatorError when element not found', async () => {
      const driver = createMockDriver(hierarchy);
      const locator = new Locator(driver, { kind: 'label', value: 'Nonexistent' }, { timeout: 100 });

      await expect(locator.doubleTap()).rejects.toThrow(LocatorError);
    });
  });

  test.describe('longPress', () => {
    test('long-presses at the center of the matched element', async () => {
      const driver = createMockDriver(hierarchy);
      const locator = new Locator(driver, { kind: 'label', value: 'Submit' });

      await locator.longPress();

      expect(driver._tracker.longPressCalls).toEqual([[120, 125, undefined]]);
    });

    test('passes duration through to the driver', async () => {
      const driver = createMockDriver(hierarchy);
      const locator = new Locator(driver, { kind: 'label', value: 'Submit' });

      await locator.longPress({ duration: 1500 });

      expect(driver._tracker.longPressCalls).toEqual([[120, 125, 1500]]);
    });
  });

  test.describe('exists', () => {
    test('returns true when the element is present', async () => {
      const driver = createMockDriver(hierarchy);
      const locator = new Locator(driver, { kind: 'label', value: 'Submit' });

      expect(await locator.exists()).toBe(true);
    });

    test('returns false when the element is absent', async () => {
      const driver = createMockDriver(hierarchy);
      const locator = new Locator(driver, { kind: 'label', value: 'Nonexistent' });

      expect(await locator.exists()).toBe(false);
    });
  });

  test.describe('boolean state queries', () => {
    test('isEnabled returns true for an enabled element', async () => {
      const driver = createMockDriver(hierarchy);
      const locator = new Locator(driver, { kind: 'label', value: 'Submit' });

      expect(await locator.isEnabled()).toBe(true);
    });

    test('isEnabled returns false for a disabled element', async () => {
      const driver = createMockDriver(hierarchy);
      const locator = new Locator(driver, { kind: 'label', value: 'Cancel' });

      expect(await locator.isEnabled()).toBe(false);
    });

    test('isSelected returns true when the node has isSelected set', async () => {
      const tree: ViewNode[] = [node({ type: 'Window', children: [node({ type: 'Tab', label: 'Home', isSelected: true })] })];
      const driver = createMockDriver(tree);
      const locator = new Locator(driver, { kind: 'label', value: 'Home' });

      expect(await locator.isSelected()).toBe(true);
    });

    test('isSelected returns false when isSelected is not set', async () => {
      const driver = createMockDriver(hierarchy);
      const locator = new Locator(driver, { kind: 'label', value: 'Submit' });

      expect(await locator.isSelected()).toBe(false);
    });

    test('isFocused returns true when the node has isFocused set', async () => {
      const tree: ViewNode[] = [node({ type: 'Window', children: [node({ type: 'TextField', label: 'Search', isFocused: true })] })];
      const driver = createMockDriver(tree);
      const locator = new Locator(driver, { kind: 'label', value: 'Search' });

      expect(await locator.isFocused()).toBe(true);
    });

    test('isChecked returns true when the node has isChecked set', async () => {
      const tree: ViewNode[] = [node({ type: 'Window', children: [node({ type: 'Checkbox', label: 'Agree', isChecked: true })] })];
      const driver = createMockDriver(tree);
      const locator = new Locator(driver, { kind: 'label', value: 'Agree' });

      expect(await locator.isChecked()).toBe(true);
    });

    test('isChecked returns false when isChecked is not set', async () => {
      const driver = createMockDriver(hierarchy);
      const locator = new Locator(driver, { kind: 'label', value: 'Submit' });

      expect(await locator.isChecked()).toBe(false);
    });
  });

  test.describe('boundingBox', () => {
    test('returns the x, y, width, height of the visible element', async () => {
      const driver = createMockDriver(hierarchy);
      const locator = new Locator(driver, { kind: 'label', value: 'Submit' });

      const box = await locator.boundingBox();

      expect(box).toEqual({ x: 20, y: 100, width: 200, height: 50 });
    });
  });

  test.describe('getValue', () => {
    test('returns the value property of the element when present', async () => {
      const tree: ViewNode[] = [node({ type: 'Window', children: [node({ type: 'Slider', label: 'Volume', value: '75%' })] })];
      const driver = createMockDriver(tree);
      const locator = new Locator(driver, { kind: 'label', value: 'Volume' });

      expect(await locator.getValue()).toBe('75%');
    });

    test('returns an empty string when value is not set', async () => {
      const driver = createMockDriver(hierarchy);
      const locator = new Locator(driver, { kind: 'label', value: 'Submit' });

      expect(await locator.getValue()).toBe('');
    });
  });

  test.describe('waitFor enabled and disabled states', () => {
    test('resolves immediately when element is already enabled', async () => {
      const driver = createMockDriver(hierarchy);
      const locator = new Locator(driver, { kind: 'label', value: 'Submit' });

      await locator.waitFor({ state: 'enabled' });
    });

    test('resolves immediately when element is already disabled', async () => {
      const driver = createMockDriver(hierarchy);
      const locator = new Locator(driver, { kind: 'label', value: 'Cancel' });

      await locator.waitFor({ state: 'disabled' });
    });
  });

  // Playwright's check()/uncheck()/setChecked(): find the checkable control,
  // skip the tap when the state is already right, tap otherwise, and fail if
  // the state did not change. An iOS SwiftUI Toggle is reported as a Switch
  // row (label + inner Switch) whose centre is the label, so the inner control
  // is what must be tapped.
  test.describe('check / uncheck / setChecked', () => {
    function toggleRow(checked: boolean): ViewNode {
      return node({
        type: 'Switch', label: 'Toggle switch', identifier: 'toggle', isChecked: checked, value: checked ? '1' : '0',
        bounds: { x: 16, y: 428, width: 370, height: 52 },
        children: [
          node({ type: 'StaticText', label: 'Toggle switch', bounds: { x: 32, y: 443, width: 104, height: 20 } }),
          node({ type: 'Switch', isChecked: checked, value: checked ? '1' : '0', bounds: { x: 309, y: 440, width: 63, height: 28 } }),
        ],
      });
    }
    const INNER_SWITCH_CENTER = [341, 454];

    // A driver whose switch flips state when its inner control is tapped.
    function driverWithToggle(initiallyChecked: boolean) {
      const driver = createMockDriver([toggleRow(initiallyChecked)]);
      let checked = initiallyChecked;
      const originalTap = driver.tap;
      driver.tap = async (x: number, y: number) => {
        await originalTap(x, y);
        if (x === INNER_SWITCH_CENTER[0] && y === INNER_SWITCH_CENTER[1]) {
          checked = !checked;
          driver._setHierarchy([toggleRow(checked)]);
        }
      };
      return driver;
    }

    test('check() taps the inner switch of a toggle row and waits for it to become checked', async () => {
      const driver = driverWithToggle(false);
      await new Locator(driver, { kind: 'testId', value: 'toggle' }).check();
      expect(driver._tracker.tapCalls).toEqual([INNER_SWITCH_CENTER]);
    });

    test('check() does not tap an already checked control', async () => {
      const driver = driverWithToggle(true);
      await new Locator(driver, { kind: 'testId', value: 'toggle' }).check();
      expect(driver._tracker.tapCalls).toEqual([]);
    });

    test('uncheck() taps a checked control and setChecked(false) is the same', async () => {
      const driver = driverWithToggle(true);
      await new Locator(driver, { kind: 'testId', value: 'toggle' }).uncheck();
      expect(driver._tracker.tapCalls).toEqual([INNER_SWITCH_CENTER]);

      const second = driverWithToggle(true);
      await new Locator(second, { kind: 'testId', value: 'toggle' }).setChecked(false);
      expect(second._tracker.tapCalls).toEqual([INNER_SWITCH_CENTER]);
    });

    test('check() taps the centre of a plain Android checkbox', async () => {
      const checkbox = (checked: boolean) => node({ type: 'android.widget.CheckBox', identifier: 'com.app:id/agree', isChecked: checked, bounds: { x: 100, y: 200, width: 60, height: 60 } });
      const driver = createMockDriver([checkbox(false)]);
      const originalTap = driver.tap;
      driver.tap = async (x: number, y: number) => { await originalTap(x, y); driver._setHierarchy([checkbox(true)]); };
      await new Locator(driver, { kind: 'testId', value: 'agree' }).check();
      expect(driver._tracker.tapCalls).toEqual([[130, 230]]);
    });

    test('check() rejects an element that is not a checkbox, radio button or switch', async () => {
      const driver = createMockDriver(hierarchy);
      const locator = new Locator(driver, { kind: 'testId', value: 'submitBtn' });
      await expect(locator.check()).rejects.toThrow('Not a checkbox, radio button or switch');
      expect(driver._tracker.tapCalls).toEqual([]);
    });

    test('check() fails when tapping did not change the state', async () => {
      const driver = createMockDriver([toggleRow(false)]);
      const locator = new Locator(driver, { kind: 'testId', value: 'toggle' });
      await expect(locator.check({ timeout: 300 })).rejects.toThrow('Clicking the checkbox did not change its state');
    });
  });

  // Playwright strict mode: an action or single-element query on a locator
  // that resolves to more than one element fails immediately with a message
  // naming the locator, instead of silently acting on the first match.
  // Native trees repeat a label on a container and its text child (an iOS
  // Button wraps a StaticText with the same label); matches that form one
  // ancestor chain are a single element, resolved to the outermost node.
  test.describe('strict mode', () => {
    // `hierarchy` has two sibling buttons: Submit and Cancel.
    const twoButtons = () => new Locator(createMockDriver(hierarchy), { kind: 'role', value: 'button' });

    test('tap() on a locator matching two sibling elements fails without tapping', async () => {
      const driver = createMockDriver(hierarchy);
      const locator = new Locator(driver, { kind: 'role', value: 'button' });
      await expect(locator.tap({ timeout: 2000 })).rejects.toThrow(/strict mode violation: getByRole\('button'\) resolved to 2 elements/);
      expect(driver._tracker.tapCalls).toEqual([]);
    });

    test('the violation is raised at once, not after the timeout', async () => {
      const started = Date.now();
      await expect(twoButtons().tap({ timeout: 5000 })).rejects.toThrow(LocatorError);
      expect(Date.now() - started).toBeLessThan(1000);
    });

    test('the message lists the matched elements', async () => {
      const error = await twoButtons().tap().then(() => null, (e: Error) => e);
      expect(error!.message).toContain('Button "Submit"');
      expect(error!.message).toContain('Button "Cancel"');
    });

    test('single-element queries and assertions are strict too', async () => {
      await expect(twoButtons().getText()).rejects.toThrow(/strict mode violation/);
      await expect(twoButtons().isVisible()).rejects.toThrow(/strict mode violation/);
      await expect(twoButtons().exists()).rejects.toThrow(/strict mode violation/);
      await expect(twoButtons().waitFor({ state: 'visible' })).rejects.toThrow(/strict mode violation/);
    });

    test('text and value assertions preserve an ambiguity error', async () => {
      await expect(mobileExpect(twoButtons()).toHaveText('Submit', { timeout: 0 }))
        .rejects.toThrow(/strict mode violation: .* resolved to 2 elements/);
      await expect(mobileExpect(twoButtons()).toHaveValue('Submit', { timeout: 0 }))
        .rejects.toThrow(/strict mode violation: .* resolved to 2 elements/);
    });

    test('an overlapping chain finds the shared button only once', async () => {
      const button = node({ type: 'Button', identifier: 'save', label: 'Save' });
      const innerRow = node({ type: 'Cell', children: [button] });
      const driver = createMockDriver([node({ type: 'Cell', children: [innerRow] })]);
      const rows = new Locator(driver, { kind: 'type', value: 'Cell' });
      const locator = rows.getByTestId('save');

      const count = await locator.count();
      const text = await locator.getText();
      expect(count).toBe(1);
      expect(text).toBe('Save');
    });

    test('two distinct nested matches remain ambiguous', async () => {
      const button = node({ type: 'Button', label: 'Delete' });
      const row = node({ type: 'Cell', label: 'Delete', children: [button] });
      const locator = new Locator(createMockDriver([row]), { kind: 'text', value: 'Delete' });

      await expect(locator.tap()).rejects.toThrow(StrictModeViolationError);
    });

    test('a caption inside another control remains a distinct match', async () => {
      const caption = node({ type: 'StaticText', label: 'Delete' });
      const button = node({ type: 'Button', label: 'Delete item', children: [caption] });
      const row = node({ type: 'Cell', label: 'Delete', children: [button] });
      const locator = new Locator(createMockDriver([row]), { kind: 'text', value: 'Delete' });

      await expect(locator.tap()).rejects.toThrow(StrictModeViolationError);
    });

    test('a passive Android text subclass can repeat its parent’s caption', async () => {
      const caption = node({ type: 'androidx.appcompat.widget.AppCompatTextView', text: 'Save' });
      const button = node({ type: 'android.widget.Button', text: 'Save', children: [caption] });
      const locator = new Locator(createMockDriver([button]), { kind: 'text', value: 'Save' });

      const text = await locator.getText();
      expect(text).toBe('Save');
    });

    test('an independently identified text child remains a distinct match', async () => {
      const child = node({ type: 'StaticText', label: 'Delete', identifier: 'caption' });
      const row = node({ type: 'Cell', label: 'Delete', children: [child] });
      const locator = new Locator(createMockDriver([row]), { kind: 'text', value: 'Delete' });

      await expect(locator.getText()).rejects.toThrow(StrictModeViolationError);
    });

    test('check does not verify its result against the first of several new matches', async () => {
      const checkbox = node({ type: 'CheckBox', label: 'Enable', isChecked: false });
      const driver = createMockDriver([checkbox]);
      driver.tap = async () => {
        checkbox.isChecked = true;
        driver.getViewHierarchy = async () => [checkbox, node({ ...checkbox })];
      };
      const locator = new Locator(driver, { kind: 'label', value: 'Enable' });

      await expect(locator.check()).rejects.toThrow(StrictModeViolationError);
    });

    test('uncheck does not verify its result against a non-checkable replacement', async () => {
      const checkbox = node({ type: 'CheckBox', label: 'Enable', isChecked: true });
      const driver = createMockDriver([checkbox]);
      driver.tap = async () => {
        driver.getViewHierarchy = async () => [node({ type: 'StaticText', label: 'Enable' })];
      };
      const locator = new Locator(driver, { kind: 'label', value: 'Enable' }, { pollInterval: 1 });

      await expect(locator.uncheck({ timeout: 100 })).rejects.toThrow(/did not change its state/);
    });

    test('count(), all(), first(), last() and nth() are not strict', async () => {
      expect(await twoButtons().count()).toBe(2);
      expect((await twoButtons().all()).length).toBe(2);
      expect(await twoButtons().first().getText()).toBe('Submit');
      expect(await twoButtons().last().getText()).toBe('Cancel');
      expect(await twoButtons().nth(1).getText()).toBe('Cancel');
    });

    test('a container and its own text child with the same label count as one element', async () => {
      const row = node({
        type: 'Button', label: 'Basic UI', bounds: { x: 16, y: 261, width: 370, height: 52 },
        children: [node({ type: 'StaticText', label: 'Basic UI', bounds: { x: 31, y: 276, width: 61, height: 20 } })],
      });
      const driver = createMockDriver([node({ type: 'Window', children: [row] })]);
      const locator = new Locator(driver, { kind: 'text', value: 'Basic UI' });
      await locator.tap();
      // outermost node: the button's centre, not the text's
      expect(driver._tracker.tapCalls).toEqual([[201, 287]]);
    });

    test('an alternative text locator still resolves a control with a repeated caption', async () => {
      const caption = node({ type: 'StaticText', label: 'Save' });
      const driver = createMockDriver([node({ type: 'Button', label: 'Save', children: [caption] })]);
      const save = new Locator(driver, { kind: 'text', value: 'Save' });
      const archive = new Locator(driver, { kind: 'text', value: 'Archive' });

      const text = await save.or(archive).getText();
      expect(text).toBe('Save');
    });

    test('two rows that both contain the text are still a violation', async () => {
      const rowWith = (label: string, y: number) => node({
        type: 'Cell', label, bounds: { x: 0, y, width: 390, height: 44 },
        children: [node({ type: 'StaticText', label, bounds: { x: 16, y: y + 12, width: 100, height: 20 } })],
      });
      const driver = createMockDriver([node({ type: 'Window', children: [rowWith('Delete', 100), rowWith('Delete', 200)] })]);
      const locator = new Locator(driver, { kind: 'text', value: 'Delete' });
      await expect(locator.tap()).rejects.toThrow(/resolved to 2 elements/);
    });
  });

  test.describe('scrollIntoViewIfNeeded', () => {
    test('returns immediately without swiping when element is already in the viewport', async () => {
      const driver = createMockDriver(hierarchy);
      // Submit button at x:20 y:100 w:200 h:50 — fully inside the 390×844 screen
      const locator = new Locator(driver, { kind: 'label', value: 'Submit' });

      await locator.scrollIntoViewIfNeeded();

      expect(driver._tracker.swipeCalls).toHaveLength(0);
    });

    test('swipes up when the element is below the visible viewport', async () => {
      const belowBounds = { x: 0, y: 900, width: 390, height: 44 };
      const inViewBounds = { x: 0, y: 400, width: 390, height: 44 };
      const belowTree: ViewNode[] = [node({ type: 'Window', children: [node({ type: 'Button', label: 'Far', bounds: belowBounds })] })];
      const inViewTree: ViewNode[] = [node({ type: 'Window', children: [node({ type: 'Button', label: 'Far', bounds: inViewBounds })] })];

      const driver = createMockDriver(belowTree);
      let callCount = 0;
      driver.getViewHierarchy = async () => {
        callCount++;
        return callCount >= 2 ? inViewTree : belowTree;
      };

      const locator = new Locator(driver, { kind: 'label', value: 'Far' });
      await locator.scrollIntoViewIfNeeded({ maxSwipes: 5 });

      // bottomY of belowBounds = 900 + 44 = 944 > 844, so swipeDirectionToReveal returns 'up'
      expect(driver._tracker.swipeCalls[0]).toEqual(['up']);
    });

    test('swipes down when the element is above the visible viewport', async () => {
      const aboveBounds = { x: 0, y: -200, width: 390, height: 44 };
      const inViewBounds = { x: 0, y: 400, width: 390, height: 44 };
      const aboveTree: ViewNode[] = [node({ type: 'Window', children: [node({ type: 'Button', label: 'Far', bounds: aboveBounds })] })];
      const inViewTree: ViewNode[] = [node({ type: 'Window', children: [node({ type: 'Button', label: 'Far', bounds: inViewBounds })] })];

      const driver = createMockDriver(aboveTree);
      let callCount = 0;
      driver.getViewHierarchy = async () => {
        callCount++;
        return callCount >= 2 ? inViewTree : aboveTree;
      };

      const locator = new Locator(driver, { kind: 'label', value: 'Far' });
      await locator.scrollIntoViewIfNeeded({ maxSwipes: 5 });

      // bottomY of aboveBounds = -200 + 44 = -156, not > 844, so swipeDirectionToReveal returns 'down'
      expect(driver._tracker.swipeCalls[0]).toEqual(['down']);
    });

    test('throws LocatorError when element never enters the viewport within maxSwipes', async () => {
      const outOfViewBounds = { x: 0, y: 900, width: 390, height: 44 };
      const outOfViewTree: ViewNode[] = [node({ type: 'Window', children: [node({ type: 'Button', label: 'Far', bounds: outOfViewBounds })] })];

      const driver = createMockDriver(outOfViewTree);
      const locator = new Locator(driver, { kind: 'label', value: 'Far' });

      await expect(locator.scrollIntoViewIfNeeded({ maxSwipes: 1 })).rejects.toThrow(LocatorError);
    });

    test('swipes up when element bottom exceeds viewport even when center is within viewport', async () => {
      // Edge case: element top at y=822 (center at y=844) is within viewport but bottom (866) exceeds screen height (844)
      const partiallyBelowBounds = { x: 0, y: 822, width: 390, height: 44 };
      const inViewBounds = { x: 0, y: 400, width: 390, height: 44 };
      const belowTree: ViewNode[] = [node({ type: 'Window', children: [node({ type: 'Button', label: 'Far', bounds: partiallyBelowBounds })] })];
      const inViewTree: ViewNode[] = [node({ type: 'Window', children: [node({ type: 'Button', label: 'Far', bounds: inViewBounds })] })];

      const driver = createMockDriver(belowTree);
      let callCount = 0;
      driver.getViewHierarchy = async () => {
        callCount++;
        return callCount >= 2 ? inViewTree : belowTree;
      };

      const locator = new Locator(driver, { kind: 'label', value: 'Far' });
      await locator.scrollIntoViewIfNeeded({ maxSwipes: 5 });

      // Old code used centerY (844), which is not > 844, so it returned 'down' (wrong).
      // Fixed code uses bottomY (866), which is > 844, so it returns 'up' (correct).
      expect(driver._tracker.swipeCalls[0]).toEqual(['up']);
    });
  });

  test.describe('screenshot', () => {
    test('asks the driver to clip to the element bounds', async () => {
      const driver = createMockDriver(hierarchy);
      const image = Buffer.from('png-bytes');
      let receivedOptions: ScreenshotOptions | undefined;
      driver.screenshot = async (opts?: ScreenshotOptions) => {
        receivedOptions = opts;
        return image;
      };

      // Submit button: x:20, y:100, width:200, height:50
      const locator = new Locator(driver, { kind: 'label', value: 'Submit' });
      const result = await locator.screenshot();

      expect(result).toBe(image);
      expect(receivedOptions?.clip).toEqual({ x: 20, y: 100, width: 200, height: 50 });
    });
  });
});
