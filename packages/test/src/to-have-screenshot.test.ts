import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { dirname } from 'node:path';
import { Screen } from '@mobilewright/core';
import type { MobilewrightDriver } from '@mobilewright/protocol';
import { expect } from './fixtures.js';
import { devicePlatformIn, inToHaveScreenshotWords, snapshotSuffixFor } from './fixture-helpers.js';
import { testWithoutDevice as test } from './test-without-device.js';

// 8x8 PNG screenshots of a pretend order screen. All white, except where the name says otherwise.
const ORDER_SCREEN = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAgAAAAICAYAAADED76LAAAAD0lEQVR4nGP4TwAwjAwFAIS1/wF0QtmAAAAAAElFTkSuQmCC', 'base64');
// a 2x2 black square in the middle
const ORDER_SCREEN_WITH_ANOTHER_QUANTITY = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAgAAAAICAYAAADED76LAAAAGUlEQVR4nGP4TwAwDIACBgYGMCZfAcluAAAO8/MNkmJK1QAAAABJRU5ErkJggg==', 'base64');
// the top row (the status bar) is black, then grey a minute later
const ORDER_SCREEN_AT_9_41 = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAgAAAAICAYAAADED76LAAAAFElEQVR4nGNgYGD4jxf/JwCGhwIAWpznGT/InrEAAAAASUVORK5CYII=', 'base64');
const ORDER_SCREEN_AT_9_42 = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAgAAAAICAYAAADED76LAAAAFUlEQVR4nGOIior6jw8z/CcAhocCAIeU74nzviqSAAAAAElFTkSuQmCC', 'base64');
const STATUS_BAR = { x: 0, y: 0, width: 8, height: 1 };

function screenShowing(screenshot: Buffer): Screen {
  const driver = {
    getViewHierarchy: async () => [],
    getScreenSize: async () => ({ width: 8, height: 8, scale: 1 }),
    screenshot: async () => screenshot,
  };
  // only the three calls above are reached by toHaveScreenshot()
  return new Screen(driver as unknown as MobilewrightDriver);
}

// The snapshot directory is the same on every run, so each test starts by removing its own snapshot.
function forgetSnapshot(name: string): string {
  const path = test.info().snapshotPath(name);
  rmSync(path, { force: true });
  return path;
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
    expect(errors[0]).toContain(`A snapshot doesn't exist at ${snapshotPath}, writing actual.`);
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

  test('the first run is reported at the line of the test, not inside Mobilewright', async () => {
    forgetSnapshot('reported.png');

    await expect(screenShowing(ORDER_SCREEN)).toHaveScreenshot('reported.png');

    const stacks = test.info().errors.map((error) => error.stack ?? '');
    takeRecordedErrors();
    expect(stacks).toHaveLength(1);
    expect(stacks[0]).toContain('to-have-screenshot.test.ts');
    expect(stacks[0]).not.toContain('fixtures.');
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

test.describe('inToHaveScreenshotWords', () => {
  test('leaves the rest of the message alone', () => {
    expect(inToHaveScreenshotWords('Screenshot comparison failed:\n\n  Snapshot: Buffer toMatchSnapshot.png'))
      .toBe('Screenshot comparison failed:\n\n  Snapshot: Buffer toMatchSnapshot.png');
  });

  test('names the assertion the test called', () => {
    expect(inToHaveScreenshotWords('expect(Buffer).toMatchSnapshot(expected) failed\n\n  4 pixels are different.'))
      .toBe('expect(screenshot).toHaveScreenshot(expected) failed\n\n  4 pixels are different.');
  });
});
