import { test, expect } from '@playwright/test';
import type {
  MobilewrightDriver,
  ViewNode,
  Orientation,
  AppInfo,
  DeviceInfo,
  ScreenshotOptions,
} from '@mobilewright/protocol';
import { Locator, LocatorError } from './locator.js';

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

// How far one move carries the page, as a multiple of the finger's travel. Measured through mobilecli
// on an iPhone 16 Plus simulator (iOS 18.6, 430x932): a swipe without a duration (devicekit-ios's 100 ms)
// 2.5 to 2.9 times, a 1 s swipe 1.4 times, and a drag that holds still for 300 ms before lifting 0.96 to
// 1.24 times, with the page still by the next read.
interface Move {
  duration?: number;
  held: boolean;
}
const iosCarry = ({ duration, held }: Move): number => {
  if (held) {
    return 0.96;
  }
  return duration !== undefined && duration >= 1000 ? 1.4 : 2.7;
};

// An iOS page with one target `top` points down it, ten screens long unless `pageLength` says otherwise.
// Like mobilecli on iOS, the tree leaves out a node whose top is above the screen. It keeps nodes below
// the screen, as for a React Native ScrollView, unless `listsOnlyTheScreen` is set: a UIKit list has
// cells only for the rows on screen.
function createScrollingPage(
  top: number,
  carry: (move: Move) => number,
  { listsOnlyTheScreen = false, pageLength = 10 * 932 }: { listsOnlyTheScreen?: boolean; pageLength?: number } = {},
) {
  const screen = { width: 430, height: 932, scale: 3 };
  const maxScroll = pageLength - screen.height;
  let scrolled = 0;
  const targetBounds = () => ({ x: 0, y: top - scrolled, width: screen.width, height: 44 });
  const scroll = (fingerTravelUp: number, move: Move) => {
    scrolled = Math.min(Math.max(scrolled + fingerTravelUp * carry(move), 0), maxScroll);
  };
  const driver = createMockDriver([]);
  driver.getScreenSize = async () => screen;
  driver.getViewHierarchy = async () => {
    const bounds = targetBounds();
    const listed = bounds.y >= 0 && (!listsOnlyTheScreen || bounds.y < screen.height);
    const children = listed ? [node({ type: 'Button', label: 'Target', bounds })] : [];
    return [node({ type: 'Window', bounds: { x: 0, y: 0, width: screen.width, height: screen.height }, children })];
  };
  driver.swipe = async (direction, opts) => {
    driver._tracker.swipeCalls.push([direction, opts]);
    const distance = opts?.distance ?? screen.height / 2;
    scroll(direction === 'up' ? distance : -distance, { duration: opts?.duration, held: false });
  };
  driver.gesture = async (sequence) => {
    driver._tracker.gestureCalls.push([sequence]);
    const path = sequence.pointers[0];
    const first = path[0];
    const last = path[path.length - 1];
    const beforeLast = path[path.length - 2];
    // the finger holds still before lifting when its last two points are the same place
    const held = beforeLast !== undefined && beforeLast.x === last.x && beforeLast.y === last.y;
    scroll(first.y - last.y, { duration: last.time, held });
  };
  const moves = () => driver._tracker.swipeCalls.length + driver._tracker.gestureCalls.length;
  return { driver, targetBounds, moves };
}

// Which way the finger went in a scroll's only swipe or drag
function directionOfOnlyMove(tracker: CallTracker): string {
  const directions = [
    ...tracker.swipeCalls.map(([direction]) => direction),
    ...tracker.gestureCalls.map(([sequence]) => {
      const path = sequence.pointers[0];
      return path[path.length - 1].y < path[0].y ? 'up' : 'down';
    }),
  ];
  expect(directions).toHaveLength(1);
  return directions[0];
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

      expect(titles).toEqual(['Fill "test@example.com"']);
    });

    test('keeps a masked value out of the step title, and still fills the field with it', async () => {
      const driver = createMockDriver(hierarchy);

      const titles = await stepTitlesOf(driver, 'emailField', locator => locator.fill('s3cret-sentinel', { mask: true }));

      expect(titles).toEqual(['Fill ***']);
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

    test('count, all and nth agree when iOS lists each row and an identical child', async () => {
      const iosRow = (label: string, y: number): ViewNode => {
        const shared = { type: 'StaticText', label, text: label, bounds: { x: 0, y, width: 390, height: 44 } };
        return node({ ...shared, children: [node(shared)] });
      };
      const rowsTree = [node({ type: 'Window', children: [iosRow('Apple', 0), iosRow('Banana', 44), iosRow('Cherry', 88)] })];
      const driver = createMockDriver(rowsTree);
      const rows = new Locator(driver, { kind: 'type', value: 'StaticText' });

      expect(await rows.count()).toBe(3);
      const all = await rows.all();
      const texts = await Promise.all(all.map(l => l.getText()));
      expect(texts).toEqual(['Apple', 'Banana', 'Cherry']);
      expect(await rows.nth(1).getText()).toBe('Banana');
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

  test.describe('scrollIntoViewIfNeeded', () => {
    test('returns immediately without swiping when element is already in the viewport', async () => {
      const driver = createMockDriver(hierarchy);
      // Submit button at x:20 y:100 w:200 h:50 — fully inside the 390×844 screen
      const locator = new Locator(driver, { kind: 'label', value: 'Submit' });

      await locator.scrollIntoViewIfNeeded();

      expect(driver._tracker.swipeCalls).toHaveLength(0);
      expect(driver._tracker.gestureCalls).toHaveLength(0);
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
      expect(directionOfOnlyMove(driver._tracker)).toBe('up');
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
      expect(directionOfOnlyMove(driver._tracker)).toBe('down');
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
      expect(directionOfOnlyMove(driver._tracker)).toBe('up');
    });

    test('scrolls an element just below the screen into view without flinging it past the top', async () => {
      const page = createScrollingPage(1000, iosCarry);
      const locator = new Locator(page.driver, { kind: 'label', value: 'Target' });

      await locator.scrollIntoViewIfNeeded();

      const { y, height } = page.targetBounds();
      expect(y).toBeGreaterThanOrEqual(0);
      expect(y + height).toBeLessThanOrEqual(932);
      // one drag of half the screen moves the page 447 pt, so y 1000 lands at 553; a fling would pass the top and come back
      expect(page.moves()).toBe(1);
    });

    test('turns back when a swipe carries the element past the top of the screen', async () => {
      // every move flings, as on a backend that ignores durations and holds; 2.9 is the farthest fling measured
      const page = createScrollingPage(1300, () => 2.9);
      const locator = new Locator(page.driver, { kind: 'label', value: 'Target' });

      await locator.scrollIntoViewIfNeeded();

      const { y, height } = page.targetBounds();
      expect(y).toBeGreaterThanOrEqual(0);
      expect(y + height).toBeLessThanOrEqual(932);
    });

    test('reaches an element eight screens down within the default 10 swipes', async () => {
      const page = createScrollingPage(8 * 932, iosCarry);
      const locator = new Locator(page.driver, { kind: 'label', value: 'Target' });

      await locator.scrollIntoViewIfNeeded();

      const { y, height } = page.targetBounds();
      expect(y).toBeGreaterThanOrEqual(0);
      expect(y + height).toBeLessThanOrEqual(932);
    });

    test('drags near the element with a finger that holds still before lifting, so the page does not coast on', async () => {
      const page = createScrollingPage(1000, iosCarry);
      const locator = new Locator(page.driver, { kind: 'label', value: 'Target' });

      await locator.scrollIntoViewIfNeeded();

      const [[sequence]] = page.driver._tracker.gestureCalls;
      const path = sequence.pointers[0];
      const lift = path[path.length - 1];
      const beforeLift = path[path.length - 2];
      expect(lift.y).toBeLessThan(path[0].y);
      expect({ x: lift.x, y: lift.y }).toEqual({ x: beforeLift.x, y: beforeLift.y });
      expect(lift.time).toBeGreaterThan(beforeLift.time);
    });

    test('leaves an element it scrolls to in the middle of the screen, clear of bars at the edges', async () => {
      // 1400 pt down, a fling leaves the element at y 142, under a header, and a 1 s swipe at y 748, under a
      // tab bar; 1250 pt down, a drag of half the screen brings it in at y 803
      for (const top of [1250, 1400]) {
        const page = createScrollingPage(top, iosCarry);
        const locator = new Locator(page.driver, { kind: 'label', value: 'Target' });

        await locator.scrollIntoViewIfNeeded();

        const { y, height } = page.targetBounds();
        expect(y + height / 2, `target ${top} pt down`).toBeGreaterThanOrEqual(932 / 4);
        expect(y + height / 2, `target ${top} pt down`).toBeLessThanOrEqual((932 * 3) / 4);
      }
    });

    test('finds an element in a list that lists only the rows on the screen', async () => {
      // a fling moves the list 1258 pt, so a row 1100 pt down passes the top before any read lists it
      const page = createScrollingPage(1100, iosCarry, { listsOnlyTheScreen: true });
      const locator = new Locator(page.driver, { kind: 'label', value: 'Target' });

      await locator.scrollIntoViewIfNeeded();

      const { y, height } = page.targetBounds();
      expect(y).toBeGreaterThanOrEqual(0);
      expect(y + height).toBeLessThanOrEqual(932);
    });

    test('stops at an element that the end of the page keeps from the middle', async () => {
      // the page ends 30 pt below the target, so the target rises no higher than y 858
      const page = createScrollingPage(1500, iosCarry, { pageLength: 1574 });
      const locator = new Locator(page.driver, { kind: 'label', value: 'Target' });

      await locator.scrollIntoViewIfNeeded();

      expect(page.targetBounds().y).toBe(858);
      // two drags bring it in, and one tries to center it
      expect(page.moves()).toBe(3);
    });

    test('counts the last allowed swipe when it brings the element into view', async () => {
      const page = createScrollingPage(1000, iosCarry);
      const locator = new Locator(page.driver, { kind: 'label', value: 'Target' });

      await locator.scrollIntoViewIfNeeded({ maxSwipes: 1 });

      const { y, height } = page.targetBounds();
      expect(y).toBeGreaterThanOrEqual(0);
      expect(y + height).toBeLessThanOrEqual(932);
      expect(page.moves()).toBe(1);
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
