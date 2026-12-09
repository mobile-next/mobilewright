import { test, expect } from '@playwright/test';
import type { MobilewrightDriver, ScreenshotOptions, ViewNode } from '@mobilewright/protocol';
import { Screen } from './screen.js';
import { expect as mwExpect, ExpectError, setSoftFailureHandler } from './expect.js';
import { decodePng, encodePng } from './png.js';
import { setSnapshotComparator, type SnapshotComparison } from './screenshot-snapshot.js';

const WHITE = [255, 255, 255, 255];
const BLACK = [0, 0, 0, 255];
const MASKED = [255, 0, 255, 255];

type Pixel = { x: number; y: number };

interface FakeDevice {
  screen: Screen;
  /** The `clip` of every screenshot the driver was asked for. */
  clips: (ScreenshotOptions['clip'])[];
}

// A white screenshot of the given size, with some pixels painted black.
function screenshotOf(width: number, height: number, blackPixels: Pixel[] = []): Buffer {
  const data = Buffer.alloc(width * height * 4, 0xff);
  for (const { x, y } of blackPixels) {
    Buffer.from(BLACK).copy(data, (y * width + x) * 4);
  }
  return encodePng({ width, height, data });
}

function pixelAt(png: Buffer, x: number, y: number): number[] {
  const image = decodePng(png);
  const offset = (y * image.width + x) * 4;
  return [...image.data.subarray(offset, offset + 4)];
}

// A device that shows the given frames one after the other, then keeps showing the last one.
// Its screen is 4x4 in screen coordinates.
function deviceShowing(frames: Buffer[], hierarchy: ViewNode[] = []): FakeDevice {
  const clips: (ScreenshotOptions['clip'])[] = [];
  let shown = 0;
  const driver = {
    getViewHierarchy: async () => hierarchy,
    getScreenSize: async () => ({ width: 4, height: 4, scale: 1 }),
    screenshot: async (opts?: ScreenshotOptions) => {
      clips.push(opts?.clip);
      const frame = frames[Math.min(shown, frames.length - 1)];
      shown++;
      return frame;
    },
  };
  // only the three calls above are reached by toHaveScreenshot()
  return { screen: new Screen(driver as unknown as MobilewrightDriver), clips };
}

function clockElement(): ViewNode {
  return {
    type: 'Text',
    identifier: 'clock',
    isVisible: true,
    isEnabled: true,
    bounds: { x: 1, y: 0, width: 2, height: 1 },
    children: [],
  };
}

// Installs a snapshot comparison that accepts everything and remembers what it was given.
function recordComparisons(): SnapshotComparison[] {
  const comparisons: SnapshotComparison[] = [];
  setSnapshotComparator((comparison) => { comparisons.push(comparison); });
  return comparisons;
}

async function failureOf(assertion: Promise<void>): Promise<Error> {
  try {
    await assertion;
  } catch (e) {
    if (e instanceof Error) {
      return e;
    }
  }
  throw new Error('expected the assertion to fail');
}

test.describe('toHaveScreenshot', () => {
  test('compares the screenshot once two captures in a row are identical', async () => {
    const midAnimation = screenshotOf(4, 4, [{ x: 0, y: 0 }]);
    const settled = screenshotOf(4, 4);
    const device = deviceShowing([midAnimation, settled]);
    const comparisons = recordComparisons();

    await mwExpect(device.screen).toHaveScreenshot('order.png');

    expect(comparisons).toHaveLength(1);
    expect(comparisons[0].name).toBe('order.png');
    expect(comparisons[0].negated).toBe(false);
    expect(comparisons[0].image.equals(settled)).toBe(true);
    expect(device.clips).toHaveLength(3);
  });

  test('fails when the screen keeps changing until the timeout', async () => {
    const frames = [0, 1, 2, 3].map((x) => screenshotOf(4, 4, [{ x, y: 0 }]));
    const device = deviceShowing([...frames, ...frames, ...frames]);
    const comparisons = recordComparisons();

    const error = await failureOf(mwExpect(device.screen).toHaveScreenshot('order.png', { timeout: 150 }));

    expect(error).toBeInstanceOf(ExpectError);
    expect(error.message).toContain('Timeout 150ms exceeded while waiting for two identical screenshots in a row');
    expect(comparisons).toHaveLength(0);
  });

  test('passes the comparison options and the negation to the comparison', async () => {
    const device = deviceShowing([screenshotOf(4, 4)]);
    const comparisons = recordComparisons();

    await mwExpect(device.screen).not.toHaveScreenshot('order.png', { maxDiffPixels: 3, maxDiffPixelRatio: 0.1, threshold: 0.3 });

    expect(comparisons[0].negated).toBe(true);
    expect(comparisons[0].options).toEqual({ maxDiffPixels: 3, maxDiffPixelRatio: 0.1, threshold: 0.3 });
  });

  test('a failed comparison fails the assertion with its message', async () => {
    const device = deviceShowing([screenshotOf(4, 4)]);
    setSnapshotComparator(() => { throw new Error('12 pixels are different'); });

    const error = await failureOf(mwExpect(device.screen).toHaveScreenshot('order.png'));

    expect(error).toBeInstanceOf(ExpectError);
    expect(error.message).toBe('12 pixels are different');
  });

  test('expect.soft records a failed comparison and lets the test continue', async () => {
    const device = deviceShowing([screenshotOf(4, 4)]);
    setSnapshotComparator(() => { throw new Error('12 pixels are different'); });
    const softFailures: string[] = [];
    setSoftFailureHandler((error) => { softFailures.push(error.message); });

    try {
      await mwExpect.soft(device.screen).toHaveScreenshot('order.png');
    } finally {
      setSoftFailureHandler((error) => { throw error; });
    }

    expect(softFailures).toEqual(['12 pixels are different']);
  });

  test('a mask rectangle covers that part of the screenshot', async () => {
    const statusBar = { x: 0, y: 0, width: 4, height: 1 };
    const device = deviceShowing([screenshotOf(4, 4, [{ x: 2, y: 0 }, { x: 2, y: 2 }])]);
    const comparisons = recordComparisons();

    await mwExpect(device.screen).toHaveScreenshot('order.png', { mask: [statusBar] });

    const compared = comparisons[0].image;
    expect(pixelAt(compared, 0, 0)).toEqual(MASKED);
    expect(pixelAt(compared, 3, 0)).toEqual(MASKED);
    expect(pixelAt(compared, 0, 1)).toEqual(WHITE);
    expect(pixelAt(compared, 2, 2)).toEqual(BLACK);
  });

  test('what changes under a mask does not keep the screen from settling', async () => {
    const statusBar = { x: 0, y: 0, width: 4, height: 1 };
    const frames = [0, 1, 2, 3].map((x) => screenshotOf(4, 4, [{ x, y: 0 }]));
    const device = deviceShowing(frames);
    const comparisons = recordComparisons();

    await mwExpect(device.screen).toHaveScreenshot('order.png', { mask: [statusBar] });

    expect(comparisons).toHaveLength(1);
    expect(device.clips).toHaveLength(2);
  });

  test('a mask is scaled to a screenshot that has more pixels than the screen has points', async () => {
    const twoPixelsPerPoint = screenshotOf(8, 8);
    const device = deviceShowing([twoPixelsPerPoint]);
    const comparisons = recordComparisons();

    await mwExpect(device.screen).toHaveScreenshot('order.png', { mask: [{ x: 1, y: 1, width: 1, height: 1 }] });

    const compared = comparisons[0].image;
    expect(pixelAt(compared, 2, 2)).toEqual(MASKED);
    expect(pixelAt(compared, 3, 3)).toEqual(MASKED);
    expect(pixelAt(compared, 1, 1)).toEqual(WHITE);
    expect(pixelAt(compared, 4, 4)).toEqual(WHITE);
  });

  test('a mask with a fractional size covers every pixel it touches', async () => {
    const threePixelsPerPoint = screenshotOf(12, 12);
    const device = deviceShowing([threePixelsPerPoint]);
    const comparisons = recordComparisons();

    await mwExpect(device.screen).toHaveScreenshot('order.png', { mask: [{ x: 0.5, y: 0, width: 0.5, height: 1 }] });

    const compared = comparisons[0].image;
    expect(pixelAt(compared, 0, 0)).toEqual(WHITE);
    expect(pixelAt(compared, 1, 0)).toEqual(MASKED);
    expect(pixelAt(compared, 2, 0)).toEqual(MASKED);
    expect(pixelAt(compared, 3, 0)).toEqual(WHITE);
  });

  test('refuses a mask that is neither a locator nor a rectangle', async () => {
    const device = deviceShowing([screenshotOf(4, 4)]);
    recordComparisons();
    const notARectangle = { x: 0, y: 0, width: Number.NaN, height: 1 };

    const error = await failureOf(mwExpect(device.screen).toHaveScreenshot('order.png', { mask: [notARectangle] }));

    expect(error.message).toContain('mask must be a locator from screen.getBy...() or a rectangle { x, y, width, height }');
  });

  test('a mask locator covers the element it finds', async () => {
    const device = deviceShowing([screenshotOf(4, 4)], [clockElement()]);
    const comparisons = recordComparisons();

    await mwExpect(device.screen).toHaveScreenshot('order.png', { mask: [device.screen.getByTestId('clock')] });

    const compared = comparisons[0].image;
    expect(pixelAt(compared, 0, 0)).toEqual(WHITE);
    expect(pixelAt(compared, 1, 0)).toEqual(MASKED);
    expect(pixelAt(compared, 2, 0)).toEqual(MASKED);
    expect(pixelAt(compared, 3, 0)).toEqual(WHITE);
  });

  test('a mask locator that finds nothing covers nothing', async () => {
    const device = deviceShowing([screenshotOf(4, 4)]);
    const comparisons = recordComparisons();

    await mwExpect(device.screen).toHaveScreenshot('order.png', { mask: [device.screen.getByTestId('clock')] });

    const compared = decodePng(comparisons[0].image);
    expect(compared.data.every((byte) => byte === 255)).toBe(true);
  });

  test('on a locator, captures only the element', async () => {
    const device = deviceShowing([screenshotOf(2, 1)], [clockElement()]);
    const comparisons = recordComparisons();

    await mwExpect(device.screen.getByTestId('clock')).toHaveScreenshot('clock.png');

    expect(comparisons[0].name).toBe('clock.png');
    expect(device.clips).toEqual([
      { x: 1, y: 0, width: 2, height: 1 },
      { x: 1, y: 0, width: 2, height: 1 },
    ]);
  });

  for (const name of ['../order.png', '/tmp/order.png', 'screens/order.png', 'screens\\order.png', 'order.jpg', 'order', '.png', 'or\0der.png', `${'o'.repeat(101)}.png`]) {
    const shown = name.length > 50 ? 'a very long name' : JSON.stringify(name);
    test(`refuses the snapshot name ${shown} without taking a screenshot`, async () => {
      const device = deviceShowing([screenshotOf(4, 4)]);
      const comparisons = recordComparisons();

      const error = await failureOf(mwExpect(device.screen).toHaveScreenshot(name));

      expect(error.message).toContain('needs a file name ending in .png, with no directories');
      expect(device.clips).toHaveLength(0);
      expect(comparisons).toHaveLength(0);
    });
  }
});
