import type { Bounds } from '@mobilewright/protocol';
import { Locator, LocatorError } from './locator.js';
import { decodePng, type RgbaImage } from './png.js';
import { sleep } from './sleep.js';

/**
 * What to cover before comparing: a locator, or a rectangle in screen coordinates,
 * the same ones screen.tap() and locator.boundingBox() use.
 */
export type ScreenshotMask = Locator | Bounds;

/** How much two screenshots may differ, as in Playwright's toHaveScreenshot(). */
export interface ScreenshotComparisonOptions {
  /** How many pixels may differ. Default: 0. */
  maxDiffPixels?: number;
  /** Share of pixels that may differ, between 0 and 1. Default: 0. */
  maxDiffPixelRatio?: number;
  /** How different two colors may be and still count as the same pixel, between 0 (strict) and 1 (lax). Default: 0.2. */
  threshold?: number;
}

// Screenshot pixels, right and bottom excluded.
interface PixelArea {
  left: number;
  top: number;
  right: number;
  bottom: number;
}

export interface SnapshotComparison {
  /** The PNG that was captured. */
  image: Buffer;
  /** The snapshot's file name, for example 'order.png'. */
  name: string;
  /** True for expect(...).not.toHaveScreenshot(). */
  negated: boolean;
  options: ScreenshotComparisonOptions;
}

/**
 * Compares a captured screenshot with the stored snapshot and throws when the assertion fails.
 * Snapshots belong to the test run (where they are stored, whether to update them, where the
 * diff goes), so the test runner installs this.
 */
export type SnapshotComparator = (comparison: SnapshotComparison) => void;

// module-level hook, like the soft failure handler in expect.ts: the test runner installs it once per worker
let snapshotComparator: SnapshotComparator = () => {
  throw new Error('toHaveScreenshot() needs the Mobilewright test runner: import { test, expect } from \'@mobilewright/test\'');
};

export function setSnapshotComparator(comparator: SnapshotComparator): void {
  snapshotComparator = comparator;
}

export function compareWithSnapshot(comparison: SnapshotComparison): void {
  snapshotComparator(comparison);
}

// Playwright's default mask color.
const MASK_COLOR = Buffer.from([0xff, 0x00, 0xff, 0xff]);

const STABILITY_POLL_INTERVAL = 100;

// no directories, no control characters, and short enough for any file system
const SNAPSHOT_NAME = /^[^/\\\x00-\x1f]{1,100}\.png$/;

// A snapshot name is a file name inside the test's snapshot directory, never a path out of it.
export function assertSnapshotName(name: string): void {
  if (typeof name !== 'string' || !SNAPSHOT_NAME.test(name)) {
    throw new Error(`toHaveScreenshot() needs a file name ending in .png, with no directories, such as 'order.png', but received ${JSON.stringify(name)}`);
  }
}

/**
 * Where each mask is on the screen right now. A locator that finds no visible element masks nothing,
 * as in Playwright.
 */
export async function resolveMasks(masks: ScreenshotMask[]): Promise<Bounds[]> {
  const rectangles: Bounds[] = [];
  for (const mask of masks) {
    if (!(mask instanceof Locator)) {
      rectangles.push(validRectangle(mask));
      continue;
    }
    try {
      const box = await mask.boundingBox({ timeout: 0 });
      rectangles.push(box);
    } catch (e) {
      if (!(e instanceof LocatorError)) {
        throw e;
      }
    }
  }
  return rectangles;
}

function validRectangle(mask: Bounds): Bounds {
  const numbers = [mask.x, mask.y, mask.width, mask.height];
  if (!numbers.every((n) => Number.isFinite(n))) {
    throw new Error('toHaveScreenshot() mask must be a locator from screen.getBy...() or a rectangle { x, y, width, height }');
  }
  return mask;
}

/**
 * Decode a screenshot of the whole screen and paint the rectangles over it. `screenWidth` is the screen's
 * width in screen coordinates: a screenshot can have more pixels than that (three times as many on most iPhones).
 */
export function maskedPixels(png: Buffer, rectangles: Bounds[], screenWidth: number): RgbaImage {
  const image = decodePng(png);
  const pixelsPerPoint = image.width / screenWidth;
  for (const rectangle of rectangles) {
    fillPixels(image, {
      left: Math.max(0, Math.floor(rectangle.x * pixelsPerPoint)),
      top: Math.max(0, Math.floor(rectangle.y * pixelsPerPoint)),
      right: Math.min(image.width, Math.ceil((rectangle.x + rectangle.width) * pixelsPerPoint)),
      bottom: Math.min(image.height, Math.ceil((rectangle.y + rectangle.height) * pixelsPerPoint)),
    });
  }
  return image;
}

function fillPixels(image: RgbaImage, area: PixelArea): void {
  for (let y = area.top; y < area.bottom; y++) {
    for (let x = area.left; x < area.right; x++) {
      MASK_COLOR.copy(image.data, (y * image.width + x) * MASK_COLOR.length);
    }
  }
}

/**
 * Capture until two frames in a row are the same, so an animation that is still
 * running does not end up in the comparison. Throws when the screen never settles.
 */
export async function captureStableFrame<Frame>(
  capture: () => Promise<Frame>,
  isSame: (previous: Frame, current: Frame) => boolean,
  timeout: number,
): Promise<Frame> {
  const deadline = Date.now() + timeout;
  let previous = await capture();
  while (true) {
    await sleep(STABILITY_POLL_INTERVAL);
    const current = await capture();
    if (isSame(previous, current)) {
      return current;
    }
    if (Date.now() >= deadline) {
      throw new Error(`Timeout ${timeout}ms exceeded while waiting for two identical screenshots in a row: the screen keeps changing. Mask what changes, or wait for the animation to end`);
    }
    previous = current;
  }
}
