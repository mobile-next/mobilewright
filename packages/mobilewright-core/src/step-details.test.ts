import { test, expect } from '@playwright/test';
import type { MobilewrightDriver, ViewNode } from '@mobilewright/protocol';
import { Locator, type StepFn } from './locator.js';
import { Device } from './device.js';
import { expect as mwExpect } from './expect.js';
import type { StepDetails } from './stackTrace.js';

type RecordedStep = { title: string } & StepDetails;

const emailField: ViewNode = {
  type: 'TextField',
  identifier: 'email',
  isVisible: true,
  isEnabled: true,
  bounds: { x: 0, y: 0, width: 100, height: 44 },
  children: [],
};

// Only the calls these steps make; everything else would throw if reached.
function driverShowing(roots: ViewNode[]): MobilewrightDriver {
  const driver = {
    getViewHierarchy: async () => roots,
    getScreenSize: async () => ({ width: 390, height: 844, scale: 3 }),
    tap: async () => {},
    fill: async () => {},
    openUrl: async () => {},
    launchApp: async () => {},
    getForegroundApp: async () => ({ bundleId: 'com.example.app' }),
    listApps: async () => [{ bundleId: 'com.example.app' }],
    setOrientation: async () => {},
    pressButton: async () => {},
  };
  return driver as unknown as MobilewrightDriver;
}

function recordingSteps(): { stepFn: StepFn; steps: RecordedStep[] } {
  const steps: RecordedStep[] = [];
  const stepFn: StepFn = (title, fn, _location, details) => {
    steps.push({ title, ...details });
    return fn();
  };
  return { stepFn, steps };
}

function locatorFor(strategy: ConstructorParameters<typeof Locator>[1]): Locator {
  return new Locator(driverShowing([emailField]), strategy);
}

test.describe('Locator.toString()', () => {
  const root = Locator.root(driverShowing([]));

  test('reads as the call that made the locator', () => {
    expect(root.getByText('Sign in').toString()).toBe('getByText(\'Sign in\')');
    expect(root.getByLabel('Email', { exact: true }).toString()).toBe('getByLabel(\'Email\', { exact: true })');
    expect(root.getByTestId('submit').toString()).toBe('getByTestId(\'submit\')');
    expect(root.getByType('Button').toString()).toBe('getByType(\'Button\')');
    expect(root.getByPlaceholder('Search').toString()).toBe('getByPlaceholder(\'Search\')');
    expect(root.getByRole('button').toString()).toBe('getByRole(\'button\')');
    expect(root.getByRole('button', { name: 'OK' }).toString()).toBe('getByRole(\'button\', { name: \'OK\' })');
  });

  test('writes a regular expression as one', () => {
    expect(root.getByText(/sign in/i).toString()).toBe('getByText(/sign in/i)');
    expect(root.getByRole('button', { name: /ok/ }).toString()).toBe('getByRole(\'button\', { name: /ok/ })');
  });

  test('escapes quotes and backslashes in text', () => {
    expect(root.getByText('it\'s a \\ path').toString()).toBe('getByText(\'it\\\'s a \\\\ path\')');
  });

  test('escapes line breaks, so the text stays on one line', () => {
    expect(root.getByText('Line 1\nLine 2\r\n').toString()).toBe('getByText(\'Line 1\\nLine 2\\r\\n\')');
  });

  test('joins chained locators with a dot', () => {
    expect(root.getByTestId('list').getByText('Row').toString()).toBe('getByTestId(\'list\').getByText(\'Row\')');
  });

  test('names first, last and nth', () => {
    const rows = root.getByType('Cell');
    expect(rows.first().toString()).toBe('getByType(\'Cell\').first()');
    expect(rows.last().toString()).toBe('getByType(\'Cell\').last()');
    expect(rows.nth(2).toString()).toBe('getByType(\'Cell\').nth(2)');
  });

  test('shows filter, and, or with what they were given', () => {
    const rows = root.getByType('Cell');
    expect(rows.filter({ hasText: 'Milk', hasNot: root.getByText('Sold out') }).toString())
      .toBe('getByType(\'Cell\').filter({ hasText: \'Milk\', hasNot: getByText(\'Sold out\') })');
    expect(rows.filter().toString()).toBe('getByType(\'Cell\').filter()');
    expect(rows.and(root.getByText('Milk')).toString()).toBe('getByType(\'Cell\').and(getByText(\'Milk\'))');
    expect(rows.or(root.getByText('Milk')).toString()).toBe('getByType(\'Cell\').or(getByText(\'Milk\'))');
  });

  test('is empty for the root locator, which is the whole screen', () => {
    expect(root.toString()).toBe('');
  });
});

test.describe('step subtitle and params', () => {
  test('a locator action names the locator as subtitle and param', async () => {
    const { stepFn, steps } = recordingSteps();
    const locator = locatorFor({ kind: 'testId', value: 'email' });
    locator._stepFn = stepFn;

    await locator.tap();

    expect(steps).toEqual([{
      title: 'Tap',
      subtitle: 'getByTestId(\'email\')',
      params: { locator: 'getByTestId(\'email\')' },
    }]);
  });

  test('fill adds the typed value to the params', async () => {
    const { stepFn, steps } = recordingSteps();
    const locator = locatorFor({ kind: 'testId', value: 'email' });
    locator._stepFn = stepFn;

    await locator.fill('ann@example.com');

    expect(steps).toEqual([{
      title: 'Fill "ann@example.com"',
      subtitle: 'getByTestId(\'email\')',
      params: { locator: 'getByTestId(\'email\')', value: 'ann@example.com' },
    }]);
  });

  test('a masked fill keeps the value out of title, subtitle and params', async () => {
    const { stepFn, steps } = recordingSteps();
    const locator = locatorFor({ kind: 'testId', value: 'email' });
    locator._stepFn = stepFn;

    await locator.fill('s3cret-sentinel', { mask: true });

    expect(JSON.stringify(steps)).not.toContain('s3cret-sentinel');
    expect(steps[0]!.params).toEqual({ locator: 'getByTestId(\'email\')', value: '***' });
  });

  test('an assertion on a locator names the locator as subtitle', async () => {
    const { stepFn, steps } = recordingSteps();
    const locator = locatorFor({ kind: 'testId', value: 'email' });
    locator._stepFn = stepFn;

    await mwExpect(locator).toBeVisible();

    expect(steps).toEqual([{ title: 'Expect "toBeVisible"', subtitle: 'getByTestId(\'email\')' }]);
  });

  test('device actions name their target as subtitle', async () => {
    const { stepFn, steps } = recordingSteps();
    const device = new Device(driverShowing([]));
    device.setStepFn(stepFn);

    await device.openUrl('playground://network');
    await device.launchApp('com.example.app');
    await device.screen.tap(10, 20);
    await device.screen.pressButton('HOME');
    await device.screen.goBack();

    expect(steps).toEqual([
      { title: 'Open URL', subtitle: 'playground://network' },
      { title: 'Launch app', subtitle: 'com.example.app' },
      { title: 'Tap', subtitle: '(10, 20)' },
      { title: 'Press button', subtitle: 'HOME' },
      { title: 'Go back' },
    ]);
  });
});
