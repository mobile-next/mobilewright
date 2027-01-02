import { test, expect as pwExpect } from '@playwright/test';
import type { MobilewrightDriver, ViewHierarchyOptions, ViewNode } from '@mobilewright/protocol';
import { expect } from './expect.js';
import { Locator } from './locator.js';
import { sleep } from './sleep.js';

// What mobilecli does when it is not told otherwise.
const DEFAULT_IDLE_WINDOW = 500;

/**
 * An app that changes a while after it was tapped, on a device that reads the screen
 * once nothing has changed for the idle window, as mobilecli does on Android.
 */
class FakeApp {
  readonly tapped: string[] = [];
  readonly windows: Array<number | undefined> = [];
  private lastChange = Date.now();

  constructor(private nodes: ViewNode[], private readonly onTap: (app: FakeApp) => void = () => {}) {}

  show(nodes: ViewNode[]): void {
    this.nodes = nodes;
    this.lastChange = Date.now();
  }

  showAfter(ms: number, nodes: ViewNode[]): void {
    setTimeout(() => this.show(nodes), ms);
  }

  locator(testId: string): Locator {
    return new Locator(this.driver(), { kind: 'testId', value: testId });
  }

  private driver(): MobilewrightDriver {
    return {
      getViewHierarchy: async (opts?: ViewHierarchyOptions) => {
        this.windows.push(opts?.idleWindow);
        const window = opts?.idleWindow ?? DEFAULT_IDLE_WINDOW;
        while (Date.now() - this.lastChange < window) {
          await sleep(5);
        }
        return this.nodes;
      },
      tap: async (_x: number, y: number) => {
        const hit = this.nodes.find(({ bounds }) => y >= bounds.y && y < bounds.y + bounds.height);
        this.tapped.push(hit?.label ?? 'nothing');
        this.lastChange = Date.now();
        this.onTap(this);
      },
    } as unknown as MobilewrightDriver;
  }
}

function button(testId: string, label: string, y = 0, overrides: Partial<ViewNode> = {}): ViewNode {
  return {
    type: 'Button', identifier: testId, label, isVisible: true, isEnabled: true,
    bounds: { x: 0, y, width: 100, height: 40 }, children: [], ...overrides,
  };
}

// The app shows the new screen 300 ms after the tap: a request, a transition.
const REACTION_MS = 300;

test.describe('an app that reacts a while after a tap', () => {
  test('a tap goes to the button of the next page, not to the one of the same name on this page', async () => {
    const app = new FakeApp([button('next', 'page 1')], (self) => {
      if (self.tapped.length === 1) {
        self.showAfter(REACTION_MS, [button('next', 'page 2')]);
      }
    });

    await app.locator('next').tap();
    await app.locator('next').tap();

    pwExpect(app.tapped).toEqual(['page 1', 'page 2']);
  });

  test('a tap follows a button that content loading above it pushed down', async () => {
    const app = new FakeApp([button('load', 'load'), button('pay', 'pay', 50)], (self) => {
      self.showAfter(REACTION_MS, [button('load', 'load'), button('ad', 'ad', 50), button('pay', 'pay', 100)]);
    });

    await app.locator('load').tap();
    await app.locator('pay').tap();

    pwExpect(app.tapped).toEqual(['load', 'pay']);
  });

  test('count() and isVisible(), which read once, see what the tap brought', async () => {
    const rows = [button('row', 'row 1'), button('row', 'row 2', 50)];
    const app = new FakeApp([button('load', 'load')], (self) => self.showAfter(REACTION_MS, rows));

    await app.locator('load').tap();
    pwExpect(await app.locator('row').count()).toBe(2);

    const other = new FakeApp([button('load', 'load')], (self) => self.showAfter(REACTION_MS, rows));
    await other.locator('load').tap();
    pwExpect(await other.locator('row').isVisible()).toBe(true);
  });

  test('a check that something is absent does not pass before it appears', async () => {
    const withError = [button('send', 'send'), button('error', 'error', 50, { value: 'x' })];
    const checks: Array<(error: Locator) => Promise<void>> = [
      (error) => expect(error).toBeHidden({ timeout: 0 }),
      (error) => expect(error).not.toBeVisible({ timeout: 0 }),
      (error) => expect(error).toHaveCount(0, { timeout: 0 }),
    ];
    for (const check of checks) {
      const app = new FakeApp([button('send', 'send')], (self) => self.showAfter(REACTION_MS, withError));
      await app.locator('send').tap();
      await pwExpect(check(app.locator('error'))).rejects.toThrow();
    }
  });

  test('a check that something is there finds it as soon as it appears', async () => {
    const app = new FakeApp([button('load', 'load')], (self) => self.showAfter(REACTION_MS, [button('row', 'row')]));
    await app.locator('load').tap();
    const started = Date.now();

    await expect(app.locator('row')).toBeVisible();

    // it used to take the reaction and then another 500 ms without changes
    pwExpect(Date.now() - started).toBeLessThan(REACTION_MS + DEFAULT_IDLE_WINDOW - 50);
  });
});

test.describe('which reads wait for a quiet screen', () => {
  const shown = button('a', 'text', 0, { text: 'text', value: 'v', isChecked: true, isSelected: true, isFocused: true });

  async function windowsOf(use: (locator: Locator) => Promise<unknown>): Promise<Array<number | undefined>> {
    const app = new FakeApp([shown]);
    await use(app.locator('a'));
    return [...new Set(app.windows)];
  }

  const atOnce: Record<string, (locator: Locator) => Promise<unknown>> = {
    toBeVisible: (l) => expect(l).toBeVisible(),
    toBeEnabled: (l) => expect(l).toBeEnabled(),
    toBeChecked: (l) => expect(l).toBeChecked(),
    toBeSelected: (l) => expect(l).toBeSelected(),
    toBeFocused: (l) => expect(l).toBeFocused(),
    toHaveText: (l) => expect(l).toHaveText('text'),
    toContainText: (l) => expect(l).toContainText('tex'),
    toHaveValue: (l) => expect(l).toHaveValue('v'),
  };
  for (const [name, use] of Object.entries(atOnce)) {
    test(`${name} reads at once`, async () => {
      pwExpect(await windowsOf(use)).toEqual([0]);
    });
  }

  const settled: Record<string, (locator: Locator) => Promise<unknown>> = {
    'tap()': (l) => l.tap(),
    'count()': (l) => l.count(),
    'exists()': (l) => l.exists(),
    'isVisible()': (l) => l.isVisible(),
    'isEnabled()': (l) => l.isEnabled(),
    'getText()': (l) => l.getText(),
    'boundingBox()': (l) => l.boundingBox(),
    toHaveCount: (l) => expect(l).toHaveCount(1),
    'not.toHaveText': (l) => expect(l).not.toHaveText('other'),
    'not.toBeDisabled': (l) => expect(l).not.toBeDisabled(),
  };
  for (const [name, use] of Object.entries(settled)) {
    test(`${name} leaves the wait to the driver`, async () => {
      pwExpect(await windowsOf(use)).toEqual([undefined]);
    });
  }
});
