import { createRequire } from 'node:module';
import {
  Locator,
  LocatorError,
  captureSnapshotFrame,
  sleep,
  type Screen,
  type ScreenshotMask,
  type SnapshotFrame,
} from '@mobilewright/core';
import type { Bounds } from '@mobilewright/protocol';

type PngImage = { width: number; height: number; data: Buffer };
type PngCodec = { sync: { read(png: Buffer): PngImage; write(image: PngImage): Buffer } };
type ComparisonOptions = { maxDiffPixels?: number; maxDiffPixelRatio?: number; threshold?: number };
type ComparatorResult = { errorMessage: string; diff?: Buffer } | null;
type ImageComparator = (actual: Buffer, expected: Buffer, options: ComparisonOptions) => ComparatorResult;

/** What Playwright's toHaveScreenshot() matcher hands to page._expectScreenshot(). */
interface ExpectScreenshotOptions extends ComparisonOptions {
  locator?: DeviceLocator;
  expected?: Buffer;
  isNot: boolean;
  timeout?: number;
  type: string;
  clip?: Bounds;
  mask?: ScreenshotMask[];
  maskColor?: string;
  scale: 'css' | 'device';
  fullPage?: boolean;
  omitBackground?: boolean;
  style?: string;
}

/** What page._expectScreenshot() returns to the matcher, as in Playwright's client. */
interface ExpectScreenshotResult {
  actual?: Buffer;
  previous?: Buffer;
  diff?: Buffer;
  errorMessage?: string;
  log?: string[];
  timedOut?: boolean;
}

// Playwright's own PNG codec and image comparison, from the playwright-core that @playwright/test runs on.
// Resolved through @playwright/test and playwright, so it also works where packages are not hoisted (pnpm).
function playwrightCore(): { PNG: PngCodec; getComparator(mimeType: string): ImageComparator } {
  const fromHere = createRequire(import.meta.url);
  const fromPlaywrightTest = createRequire(fromHere.resolve('@playwright/test'));
  const fromPlaywright = createRequire(fromPlaywrightTest.resolve('playwright'));
  return {
    PNG: fromPlaywright('playwright-core/lib/utilsBundle').PNG,
    getComparator: fromPlaywright('playwright-core/lib/coreBundle').utils.getComparator,
  };
}

const { PNG, getComparator } = playwrightCore();

// Playwright's waits between screenshots (page.ts expectScreenshot); the last one repeats.
const POLL_INTERVALS = [0, 100, 250, 500];
const LAST_POLL_INTERVAL = 1000;
const DEFAULT_MASK_COLOR = '#FF00FF';

class ScreenshotTimeoutError extends Error {}

/**
 * Playwright's toHaveScreenshot() matcher takes a Page: these two stand in for one, so the matcher
 * itself does the naming, the config defaults, --update-snapshots, the messages and the attachments.
 */
export class DevicePage {
  readonly _apiName = 'Page';
  // Playwright hides its screencast overlays while it captures; a device screen has none.
  readonly screencast = { hideOverlays: async (): Promise<void> => {}, showOverlays: async (): Promise<void> => {} };

  constructor(private readonly target: Screen | Locator) {}

  async _expectScreenshot(options: ExpectScreenshotOptions): Promise<ExpectScreenshotResult> {
    refuseBrowserOnlyOptions(options);
    const target = options.locator?.locator ?? this.target;
    const maskColor = maskColorBytes(options.maskColor ?? DEFAULT_MASK_COLOR);
    return expectStableScreenshot(async (log) => {
      try {
        const frame = await captureSnapshotFrame(target, { clip: options.clip, scale: options.scale, mask: options.mask ?? [] });
        return frame.masks.length === 0 ? frame.png : paintMasks(frame, maskColor);
      } catch (e) {
        // the element is not on the screen yet: try again, as Playwright does
        if (e instanceof LocatorError) {
          log.push(`failed to take screenshot - ${e.message}`);
          return undefined;
        }
        throw e;
      }
    }, options);
  }
}

export class DeviceLocator {
  readonly _apiName = 'Locator';

  constructor(readonly locator: Locator, private readonly devicePage: DevicePage) {}

  page(): DevicePage {
    return this.devicePage;
  }

  // Playwright prints this after "Locator:" in a failure. ponytail: Mobilewright locators cannot describe
  // themselves yet; print the selector here once they can.
  toString(): string {
    return 'locator';
  }
}

export function playwrightReceiverFor(target: Screen | Locator): DevicePage | DeviceLocator {
  const page = new DevicePage(target);
  return target instanceof Locator ? new DeviceLocator(target, page) : page;
}

function refuseBrowserOnlyOptions(options: ExpectScreenshotOptions): void {
  if (options.type !== 'png') {
    throw new Error(`toHaveScreenshot() takes .png snapshots of a device screen, not .${options.type}`);
  }
  const browserOnly = { fullPage: options.fullPage, omitBackground: options.omitBackground, stylePath: options.style };
  for (const [name, value] of Object.entries(browserOnly)) {
    if (value) {
      throw new Error(`toHaveScreenshot() option ${name} works in a browser, not on a device screen`);
    }
  }
}

function maskColorBytes(color: string): Buffer {
  const hex = /^#([0-9a-f]{3}|[0-9a-f]{6})$/i.exec(color)?.[1];
  if (!hex) {
    throw new Error(`toHaveScreenshot() maskColor must be #rgb or #rrggbb, but received ${JSON.stringify(color)}`);
  }
  const sixDigits = hex.length === 3 ? [...hex].map((digit) => digit + digit).join('') : hex;
  return Buffer.from(`${sixDigits}ff`, 'hex');
}

function paintMasks(frame: SnapshotFrame, color: Buffer): Buffer {
  const image = PNG.sync.read(frame.png);
  for (const area of frame.masks) {
    for (let y = area.top; y < area.bottom; y++) {
      for (let x = area.left; x < area.right; x++) {
        color.copy(image.data, (y * image.width + x) * color.length);
      }
    }
  }
  return PNG.sync.write(image);
}

/**
 * Playwright's screenshot loop (expectScreenshot() in playwright-core's server/page.ts), for a device:
 * pass as soon as a screenshot matches the snapshot, otherwise wait for two identical screenshots in a
 * row and compare the last one.
 */
async function expectStableScreenshot(
  capture: (log: string[]) => Promise<Buffer | undefined>,
  options: ExpectScreenshotOptions,
): Promise<ExpectScreenshotResult> {
  const comparator = getComparator('image/png');
  const log: string[] = [];
  const deadline = options.timeout ? Date.now() + options.timeout : Infinity;
  let intermediateResult: ExpectScreenshotResult | undefined;
  const areEqualScreenshots = (actual: Buffer, expected: Buffer | undefined, previous: Buffer | undefined): boolean => {
    const comparatorResult = expected ? comparator(actual, expected, options) : undefined;
    if (comparatorResult !== undefined && !!comparatorResult === options.isNot) {
      return true;
    }
    if (comparatorResult) {
      intermediateResult = { errorMessage: comparatorResult.errorMessage, diff: comparatorResult.diff, actual, previous };
    }
    return false;
  };
  const throwIfPastDeadline = (wait: number): void => {
    if (Date.now() + wait > deadline) {
      throw new ScreenshotTimeoutError(`Timeout ${options.timeout}ms exceeded.`);
    }
  };

  try {
    log.push(options.expected ? '  verifying given screenshot expectation' : '  generating new stable screenshot expectation');
    const intervals = [...POLL_INTERVALS];
    let previous: Buffer | undefined;
    let actual: Buffer | undefined;
    let isFirstIteration = true;
    while (true) {
      const wait = intervals.shift() ?? LAST_POLL_INTERVAL;
      throwIfPastDeadline(wait);
      if (wait) {
        log.push(`waiting ${wait}ms before taking screenshot`);
        await sleep(wait);
      }
      const screenshot = await capture(log);
      throwIfPastDeadline(0);
      if (!screenshot) {
        continue;
      }
      previous = actual;
      actual = screenshot;
      const expectation = options.expected && isFirstIteration ? options.expected : previous;
      if (areEqualScreenshots(screenshot, expectation, previous)) {
        break;
      }
      if (intermediateResult?.errorMessage) {
        log.push(intermediateResult.errorMessage);
      }
      isFirstIteration = false;
    }
    if (!isFirstIteration) {
      log.push('captured a stable screenshot');
    }
    if (!options.expected) {
      return { actual };
    }
    if (isFirstIteration || areEqualScreenshots(actual, options.expected, undefined)) {
      log.push('screenshot matched expectation');
      return {};
    }
    throw new Error(intermediateResult?.errorMessage);
  } catch (e) {
    if (!(e instanceof Error)) {
      throw e;
    }
    const timedOut = e instanceof ScreenshotTimeoutError;
    return {
      ...intermediateResult,
      errorMessage: timedOut && intermediateResult?.previous ? 'Failed to take two consecutive stable screenshots.' : e.message,
      log: [...log, e.message],
      timedOut,
    };
  }
}
