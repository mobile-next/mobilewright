import { existsSync, mkdirSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { basename, dirname, join } from 'node:path';
import { stripVTControlCharacters } from 'node:util';
import { Screen } from '@mobilewright/core';
import { createRequire } from 'node:module';
import type { MobilewrightDriver, ViewNode } from '@mobilewright/protocol';
import { expect } from './fixtures.js';
import { devicePlatformIn, snapshotSuffixFor } from './fixture-helpers.js';
import { testWithoutDevice as test } from './test-without-device.js';

type PngCodec = { sync: { read(png: Buffer): { width: number; height: number; data: Buffer } } };
// Playwright's bundled PNG codec, to look at the pixels of a stored snapshot
const { PNG }: { PNG: PngCodec } = createRequire(import.meta.url)('playwright-core/lib/utilsBundle');

// 8x8 PNG screenshots of a pretend order screen. All white, except where the name says otherwise.
const ORDER_SCREEN = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAgAAAAICAYAAADED76LAAAAD0lEQVR4nGP4TwAwjAwFAIS1/wF0QtmAAAAAAElFTkSuQmCC', 'base64');
// a 2x2 black square in the middle
const ORDER_SCREEN_WITH_ANOTHER_QUANTITY = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAgAAAAICAYAAADED76LAAAAGUlEQVR4nGP4TwAwDIACBgYGMCZfAcluAAAO8/MNkmJK1QAAAABJRU5ErkJggg==', 'base64');
// the top row (the status bar) is black, then grey a minute later
const ORDER_SCREEN_AT_9_41 = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAgAAAAICAYAAADED76LAAAAFElEQVR4nGNgYGD4jxf/JwCGhwIAWpznGT/InrEAAAAASUVORK5CYII=', 'base64');
const ORDER_SCREEN_AT_9_42 = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAgAAAAICAYAAADED76LAAAAFUlEQVR4nGOIior6jw8z/CcAhocCAIeU74nzviqSAAAAAElFTkSuQmCC', 'base64');
const STATUS_BAR = { x: 0, y: 0, width: 8, height: 1 };

// The order screen's quantity field: the 2x2 square in the middle.
const QUANTITY: ViewNode = { type: 'Text', identifier: 'quantity', isVisible: true, isEnabled: true, bounds: { x: 3, y: 3, width: 2, height: 2 }, children: [] };

// An 8x8 screen that shows the given screenshots one after the other, then keeps showing the last one.
function screenShowing(...screenshots: Buffer[]): Screen {
  let shown = 0;
  const driver = {
    getViewHierarchy: async () => [QUANTITY],
    getScreenSize: async () => ({ width: 8, height: 8, scale: 1 }),
    screenshot: async () => screenshots[Math.min(shown++, screenshots.length - 1)],
  };
  // only the three calls above are reached by toHaveScreenshot()
  return new Screen(driver as unknown as MobilewrightDriver);
}

// A screen that never shows the same thing twice in a row.
function screenThatKeepsChanging(): Screen {
  const frames = [ORDER_SCREEN, ORDER_SCREEN_WITH_ANOTHER_QUANTITY];
  return screenShowing(...Array.from({ length: 50 }, (_, i) => frames[i % 2]));
}

function pixelAt(png: Buffer, x: number, y: number): number[] {
  const image = PNG.sync.read(png);
  const offset = (y * image.width + x) * 4;
  return [...image.data.subarray(offset, offset + 4)];
}

// The snapshot directory is the same on every run, so each test starts by removing its own snapshot.
function forgetSnapshot(...name: string[]): string {
  const path = test.info().snapshotPath(...name);
  rmSync(path, { force: true });
  return path;
}

// For a snapshot whose name Playwright makes up, so the full name is not known in advance.
function forgetSnapshotsNamedAfter(part: string): void {
  const directory = dirname(test.info().snapshotPath('any.png'));
  for (const file of existsSync(directory) ? readdirSync(directory) : []) {
    if (file.includes(part)) {
      rmSync(join(directory, file));
    }
  }
}

// Writing a missing snapshot marks the test failed, so each test undoes that once it has
// inspected what the runner recorded.
function takeRecordedErrors(): string[] {
  const info = test.info();
  const messages = info.errors.map((error) => error.message ?? '');
  info.errors.length = 0;
  info.status = 'passed';
  return messages;
}

// What an earlier run would have left behind.
function storeSnapshot(name: string, screenshot: Buffer): string {
  const path = test.info().snapshotPath(name);
  mkdirSync(dirname(path), { recursive: true });
  writeFileSync(path, screenshot);
  return path;
}

async function failureOf(assertion: Promise<void>): Promise<string> {
  try {
    await assertion;
  } catch (e) {
    if (e instanceof Error) {
      return e.message;
    }
  }
  throw new Error('expected the assertion to fail');
}

function attachmentNames(): string[] {
  return test.info().attachments.map((attachment) => attachment.name);
}

test.describe('toHaveScreenshot with the Playwright runner', () => {
  test('the first run writes the snapshot and fails the test, saying so', async () => {
    const snapshotPath = forgetSnapshot('first-run.png');

    await expect(screenShowing(ORDER_SCREEN)).toHaveScreenshot('first-run.png');

    const errors = takeRecordedErrors();
    expect(errors).toHaveLength(1);
    // an ExpectError, like every failed assertion, so it is reported at the test's own line
    expect(errors[0]).toBe(`ExpectError: A snapshot doesn't exist at ${snapshotPath}, writing actual.`);
    expect(readFileSync(snapshotPath).equals(ORDER_SCREEN)).toBe(true);
  });

  test('passes when the screen looks like the snapshot', async () => {
    storeSnapshot('identical.png', ORDER_SCREEN);

    await expect(screenShowing(ORDER_SCREEN)).toHaveScreenshot('identical.png');

    expect(takeRecordedErrors()).toHaveLength(0);
  });

  test('fails when part of the screen changed, and attaches expected, actual and diff', async () => {
    const snapshotPath = storeSnapshot('changed.png', ORDER_SCREEN);

    const message = await failureOf(expect(screenShowing(ORDER_SCREEN_WITH_ANOTHER_QUANTITY)).toHaveScreenshot('changed.png'));

    expect(message).toContain('toHaveScreenshot');
    expect(message).not.toContain('toMatchSnapshot');
    expect(message).toContain('4 pixels (ratio 0.07 of all image pixels) are different');
    expect(message).toContain('Snapshot: changed.png');
    expect(attachmentNames()).toContain('changed-expected.png');
    expect(attachmentNames()).toContain('changed-actual.png');
    expect(attachmentNames()).toContain('changed-diff.png');
    expect(existsSync(test.info().outputPath('changed-diff.png'))).toBe(true);
    expect(readFileSync(test.info().outputPath('changed-actual.png')).equals(ORDER_SCREEN_WITH_ANOTHER_QUANTITY)).toBe(true);
    expect(readFileSync(snapshotPath).equals(ORDER_SCREEN)).toBe(true);
  });

  test('maxDiffPixels accepts a small difference', async () => {
    storeSnapshot('tolerated.png', ORDER_SCREEN);

    await expect(screenShowing(ORDER_SCREEN_WITH_ANOTHER_QUANTITY)).toHaveScreenshot('tolerated.png', { maxDiffPixels: 4 });

    expect(takeRecordedErrors()).toHaveLength(0);
  });

  test('a mask hides a difference', async () => {
    forgetSnapshot('masked.png');
    await expect(screenShowing(ORDER_SCREEN_AT_9_41)).toHaveScreenshot('masked.png', { mask: [STATUS_BAR] });
    const firstRunErrors = takeRecordedErrors();
    expect(firstRunErrors).toHaveLength(1);

    await expect(screenShowing(ORDER_SCREEN_AT_9_42)).toHaveScreenshot('masked.png', { mask: [STATUS_BAR] });

    expect(takeRecordedErrors()).toHaveLength(0);
  });

  test('without the mask, the same difference fails', async () => {
    storeSnapshot('unmasked.png', ORDER_SCREEN_AT_9_41);

    const message = await failureOf(expect(screenShowing(ORDER_SCREEN_AT_9_42)).toHaveScreenshot('unmasked.png'));

    expect(message).toContain('8 pixels');
  });

  test('.not passes when the screen changed and fails when it did not', async () => {
    storeSnapshot('negated.png', ORDER_SCREEN);

    await expect(screenShowing(ORDER_SCREEN_WITH_ANOTHER_QUANTITY)).not.toHaveScreenshot('negated.png');
    const message = await failureOf(expect(screenShowing(ORDER_SCREEN)).not.toHaveScreenshot('negated.png'));

    expect(message).toContain('Expected result should be different from the actual one.');
  });

  test('expect.soft records the difference and keeps running', async () => {
    storeSnapshot('soft.png', ORDER_SCREEN);

    await expect.soft(screenShowing(ORDER_SCREEN_WITH_ANOTHER_QUANTITY)).toHaveScreenshot('soft.png');

    const errors = takeRecordedErrors();
    expect(errors).toHaveLength(1);
    expect(errors[0]).toContain('4 pixels');
  });

  test('passes as soon as a screenshot matches the snapshot, even while the screen keeps changing', async () => {
    storeSnapshot('busy.png', ORDER_SCREEN);

    await expect(screenThatKeepsChanging()).toHaveScreenshot('busy.png', { timeout: 1000 });

    expect(takeRecordedErrors()).toHaveLength(0);
  });

  test('without a snapshot, waits for two identical screenshots in a row', async () => {
    forgetSnapshot('settled.png');

    await expect(screenShowing(ORDER_SCREEN_WITH_ANOTHER_QUANTITY, ORDER_SCREEN, ORDER_SCREEN)).toHaveScreenshot('settled.png');

    takeRecordedErrors();
    expect(readFileSync(test.info().snapshotPath('settled.png')).equals(ORDER_SCREEN)).toBe(true);
  });

  test('fails when the screen never settles within the timeout', async () => {
    forgetSnapshot('never-settles.png');

    const message = await failureOf(expect(screenThatKeepsChanging()).toHaveScreenshot('never-settles.png', { timeout: 500 }));

    expect(message).toContain('Failed to take two consecutive stable screenshots.');
    expect(message).toContain('Timeout 500ms exceeded');
  });

  test('without a name, the snapshot is named after the test, as in Playwright', async () => {
    forgetSnapshotsNamedAfter('-as-in-Playwright-1-');

    await expect(screenShowing(ORDER_SCREEN)).toHaveScreenshot();

    const [firstRun] = takeRecordedErrors();
    const snapshotPath = /doesn't exist at (.*), writing actual/.exec(firstRun)?.[1] ?? '';
    expect(basename(snapshotPath)).toMatch(/-as-in-Playwright-1-unit-\w+\.png$/);
    expect(existsSync(snapshotPath)).toBe(true);
    rmSync(snapshotPath);
  });

  test('a name array puts the snapshot in a folder, as in Playwright', async () => {
    const snapshotPath = forgetSnapshot('checkout', 'order.png');

    await expect(screenShowing(ORDER_SCREEN)).toHaveScreenshot(['checkout', 'order.png']);

    takeRecordedErrors();
    expect(existsSync(snapshotPath)).toBe(true);
  });

  test('maskColor paints the mask in that color', async () => {
    const snapshotPath = forgetSnapshot('mask-color.png');

    await expect(screenShowing(ORDER_SCREEN)).toHaveScreenshot('mask-color.png', { mask: [STATUS_BAR], maskColor: '#00f' });

    takeRecordedErrors();
    expect(pixelAt(readFileSync(snapshotPath), 0, 0)).toEqual([0, 0, 255, 255]);
    expect(pixelAt(readFileSync(snapshotPath), 0, 1)).toEqual([255, 255, 255, 255]);
  });

  test('the default mask color is Playwright\'s magenta', async () => {
    const snapshotPath = forgetSnapshot('mask-default-color.png');

    await expect(screenShowing(ORDER_SCREEN)).toHaveScreenshot('mask-default-color.png', { mask: [STATUS_BAR] });

    takeRecordedErrors();
    expect(pixelAt(readFileSync(snapshotPath), 0, 0)).toEqual([255, 0, 255, 255]);
  });

  test('on a locator, the failure names the locator and the difference', async () => {
    storeSnapshot('quantity.png', ORDER_SCREEN);
    const screen = screenShowing(ORDER_SCREEN_WITH_ANOTHER_QUANTITY);

    const message = await failureOf(expect(screen.getByTestId('quantity')).toHaveScreenshot('quantity.png'));

    expect(stripVTControlCharacters(message)).toContain('expect(locator).toHaveScreenshot(expected) failed');
    expect(message).toContain('4 pixels');
  });

  test('the snapshot file is named after the project and the device platform, not the platform of the host', async () => {
    test.info().annotations.push({ type: 'device.platform', description: 'ios' });
    const hostNamedPath = forgetSnapshot('named.png');
    const deviceNamedPath = hostNamedPath.replace(`-unit-${process.platform}.png`, '-unit-ios.png');
    rmSync(deviceNamedPath, { force: true });

    await expect(screenShowing(ORDER_SCREEN)).toHaveScreenshot('named.png');

    takeRecordedErrors();
    expect(existsSync(deviceNamedPath)).toBe(true);
    expect(existsSync(hostNamedPath)).toBe(false);
    expect(test.info().snapshotSuffix).toBe(process.platform);
  });
});

test.describe('devicePlatformIn', () => {
  test('reads the platform the device fixture recorded', () => {
    expect(devicePlatformIn([{ type: 'device.model', description: 'iPhone 18 Pro' }, { type: 'device.platform', description: 'android' }])).toBe('android');
  });

  test('is undefined for a test that has no device', () => {
    expect(devicePlatformIn([])).toBeUndefined();
  });
});

test.describe('snapshotSuffixFor', () => {
  test('adds the platform of the device to the project name', () => {
    expect(snapshotSuffixFor('pixel-9', 'android')).toBe('android');
  });

  test('adds nothing when the project is already named after the platform', () => {
    expect(snapshotSuffixFor('ios', 'ios')).toBe('');
    expect(snapshotSuffixFor('Android phones', 'android')).toBe('');
  });

  test('adds the platform when the project name only happens to contain its letters', () => {
    expect(snapshotSuffixFor('kiosk-radios', 'ios')).toBe('ios');
  });

  test('is undefined without a device, so the name stays as Playwright makes it', () => {
    expect(snapshotSuffixFor('unit', undefined)).toBeUndefined();
  });

  test('is undefined for anything that is not a platform, so it never reaches a file path', () => {
    expect(snapshotSuffixFor('unit', '../../elsewhere')).toBeUndefined();
  });
});
