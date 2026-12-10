import type { Bounds, MobilewrightDriver } from '@mobilewright/protocol';
import { Locator, LocatorError } from './locator.js';
import type { Screen } from './screen.js';

/**
 * What to cover before comparing: a locator (every element it finds), or a rectangle in screen
 * coordinates, the same ones screen.tap() and locator.boundingBox() use.
 */
export type ScreenshotMask = Locator | Bounds;

/** Options of expect(locator).toHaveScreenshot(), as in Playwright. */
export interface LocatorAssertionsToHaveScreenshotOptions {
  /** How long the screen may take to stop changing, in ms. Default: the expect timeout. */
  timeout?: number;
  /** How many pixels may differ. Default: 0. */
  maxDiffPixels?: number;
  /** Share of pixels that may differ, between 0 and 1. Default: 0. */
  maxDiffPixelRatio?: number;
  /** How different two colors may be and still count as the same pixel, between 0 (strict) and 1 (lax). Default: 0.2. */
  threshold?: number;
  /**
   * Locators to cover with `maskColor` before comparing. Unlike Playwright, a mask can also be a
   * rectangle in screen coordinates, for what no locator finds, such as the status bar.
   */
  mask?: ScreenshotMask[];
  /** Color of the mask, as #rgb or #rrggbb. Default: '#FF00FF'. */
  maskColor?: string;
  /**
   * Playwright's names for the two pixel densities: 'css' (default) takes one pixel per screen point,
   * so a 3x iPhone gives a third of the pixels. 'device' keeps every pixel.
   */
  scale?: 'css' | 'device';
}

/** Options of expect(screen).toHaveScreenshot(), as in Playwright's PageAssertionsToHaveScreenshotOptions. */
export interface ScreenAssertionsToHaveScreenshotOptions extends LocatorAssertionsToHaveScreenshotOptions {
  /** Only this part of the screen, in screen coordinates. */
  clip?: Bounds;
}

/** Playwright's file name forms: 'order.png', or ['checkout', 'order.png'] for checkout/order.png. */
type SnapshotName = string | readonly string[];

/** @internal What toHaveScreenshot() hands to the test runner. */
export interface ScreenshotAssertion {
  target: Screen | Locator;
  /** Undefined when toHaveScreenshot() is called without a name: the name comes from the test's title. */
  name?: SnapshotName;
  options?: ScreenAssertionsToHaveScreenshotOptions;
  negated: boolean;
  /** The expect timeout, for when the options give none. */
  timeout: number;
  /** One screenshot of the target, with where its masks are right now. */
  capture(opts: SnapshotFrameOptions): Promise<SnapshotFrame>;
}

/**
 * Runs toHaveScreenshot(). Snapshots belong to the test run (where they are stored, whether to
 * update them, where the diff goes), so the test runner installs this.
 */
type ScreenshotMatcher = (assertion: ScreenshotAssertion) => Promise<void>;

// module-level hook, like the soft failure handler in expect.ts: the test runner installs it once per worker
let screenshotMatcher: ScreenshotMatcher = async () => {
  throw new Error('toHaveScreenshot() needs the Mobilewright test runner: import { test, expect } from \'@mobilewright/test\'');
};

/** @internal Installed by @mobilewright/test, which runs Playwright's own matcher. */
export function setScreenshotMatcher(matcher: ScreenshotMatcher): void {
  screenshotMatcher = matcher;
}

export function matchScreenshot(target: Screen | Locator, assertion: Omit<ScreenshotAssertion, 'target' | 'capture'>): Promise<void> {
  return screenshotMatcher({ ...assertion, target, capture: (opts) => captureSnapshotFrame(target, opts) });
}

/** A rectangle of screenshot pixels, right and bottom excluded. */
interface PixelArea {
  left: number;
  top: number;
  right: number;
  bottom: number;
}

export interface SnapshotFrame {
  png: Buffer;
  /** What to paint over, in the pixels of `png`. */
  masks: PixelArea[];
}

export interface SnapshotFrameOptions {
  clip?: Bounds;
  scale: 'css' | 'device';
  mask: ScreenshotMask[];
}

/**
 * One screenshot for toHaveScreenshot(), with where its masks are right now. Taken straight from the
 * driver, so the polling does not show up as screen.screenshot() steps. Throws a LocatorError while
 * a target locator finds no visible element.
 */
export async function captureSnapshotFrame(target: Screen | Locator, opts: SnapshotFrameOptions): Promise<SnapshotFrame> {
  const driver: MobilewrightDriver = target._driver;
  const screenSize = await driver.getScreenSize();
  const clip = target instanceof Locator ? await target.boundingBox({ timeout: 0 }) : opts.clip;
  const region = clip ?? { x: 0, y: 0, width: screenSize.width, height: screenSize.height };
  // masks first, so an element that is moving is covered where it was just before the capture
  const rectangles = await resolveMasks(opts.mask);
  if (rectangles.length > 0 && !(region.width > 0)) {
    throw new Error('toHaveScreenshot() cannot place a mask: the driver reported no screen size');
  }
  const png = await driver.screenshot({
    format: 'png',
    ...(clip && { clip }),
    ...(opts.scale === 'css' && screenSize.scale > 1 && { scale: 1 / screenSize.scale }),
  });
  const { width, height } = pngSize(png);
  // a screenshot can have more pixels than the screen has points (three times as many on most iPhones)
  const pixelsPerPoint = width / region.width;
  const masks = rectangles.map((rectangle) => ({
    left: Math.max(0, Math.floor((rectangle.x - region.x) * pixelsPerPoint)),
    top: Math.max(0, Math.floor((rectangle.y - region.y) * pixelsPerPoint)),
    right: Math.min(width, Math.ceil((rectangle.x - region.x + rectangle.width) * pixelsPerPoint)),
    bottom: Math.min(height, Math.ceil((rectangle.y - region.y + rectangle.height) * pixelsPerPoint)),
  }));
  return { png, masks };
}

// width and height from the IHDR chunk, which always comes first
function pngSize(png: Buffer): { width: number; height: number } {
  if (png.length < 24 || png.toString('latin1', 12, 16) !== 'IHDR') {
    throw new Error('toHaveScreenshot() expected a PNG screenshot from the driver');
  }
  return { width: png.readUInt32BE(16), height: png.readUInt32BE(20) };
}

// Every visible element a mask locator finds, as in Playwright. One that finds nothing masks nothing.
async function resolveMasks(masks: ScreenshotMask[]): Promise<Bounds[]> {
  const rectangles: Bounds[] = [];
  for (const mask of masks) {
    if (!(mask instanceof Locator)) {
      rectangles.push(validRectangle(mask));
      continue;
    }
    const elements = await mask.all();
    for (const element of elements) {
      try {
        const box = await element.boundingBox({ timeout: 0 });
        rectangles.push(box);
      } catch (e) {
        if (!(e instanceof LocatorError)) {
          throw e;
        }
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
