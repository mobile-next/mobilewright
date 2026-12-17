import { test, expect } from '@playwright/test';
import type { Bounds, MobilewrightDriver, ScreenshotOptions, ScreenSize, ViewNode } from '@mobilewright/protocol';
import { Screen } from './screen.js';
import { expect as mwExpect, ExpectError, setSoftFailureHandler } from './expect.js';
import { captureSnapshotFrame, setScreenshotMatcher, type ScreenshotAssertion, type SnapshotFrameOptions } from './screenshot-snapshot.js';

interface FakeDevice {
  screen: Screen;
  /** The options of every screenshot the driver was asked for. */
  requests: (ScreenshotOptions | undefined)[];
}

type FakeDeviceSetup = {
  /** Size of the screenshot the driver returns, in pixels. */
  pixels?: { width: number; height: number };
  screenSize?: ScreenSize;
  elements?: ViewNode[];
};

// Just enough of a PNG for captureSnapshotFrame(), which reads only the size in its header.
function pngHeaderOf(width: number, height: number): Buffer {
  const png = Buffer.alloc(24);
  Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]).copy(png);
  png.writeUInt32BE(13, 8);
  png.write('IHDR', 12, 'latin1');
  png.writeUInt32BE(width, 16);
  png.writeUInt32BE(height, 20);
  return png;
}

// A 4x4 screen (in screen coordinates) whose screenshots are 4x4 pixels, unless told otherwise.
function deviceWith(setup: FakeDeviceSetup = {}): FakeDevice {
  const requests: (ScreenshotOptions | undefined)[] = [];
  const pixels = setup.pixels ?? { width: 4, height: 4 };
  const driver = {
    getViewHierarchy: async () => setup.elements ?? [],
    getScreenSize: async () => setup.screenSize ?? { width: 4, height: 4, scale: 1 },
    screenshot: async (opts?: ScreenshotOptions) => {
      requests.push(opts);
      return pngHeaderOf(pixels.width, pixels.height);
    },
  };
  // only the three calls above are reached by toHaveScreenshot()
  return { screen: new Screen(driver as unknown as MobilewrightDriver), requests };
}

function textElement(identifier: string, bounds: Bounds): ViewNode {
  return { type: 'Text', identifier, isVisible: true, isEnabled: true, bounds, children: [] };
}

function recordAssertions(): ScreenshotAssertion[] {
  const assertions: ScreenshotAssertion[] = [];
  setScreenshotMatcher(async (assertion) => { assertions.push(assertion); });
  return assertions;
}

async function failureOf(assertion: Promise<unknown>): Promise<Error> {
  try {
    await assertion;
  } catch (e) {
    if (e instanceof Error) {
      return e;
    }
  }
  throw new Error('expected the assertion to fail');
}

const WHOLE_SCREEN: SnapshotFrameOptions = { scale: 'device', mask: [] };

test.describe('toHaveScreenshot', () => {
  test('hands the name, the options, the negation and the expect timeout to the test runner', async () => {
    const device = deviceWith();
    const assertions = recordAssertions();

    await mwExpect(device.screen).not.toHaveScreenshot(['checkout', 'order.png'], { maxDiffPixels: 3 });

    expect(assertions).toHaveLength(1);
    expect(assertions[0].target).toBe(device.screen);
    expect(assertions[0].name).toEqual(['checkout', 'order.png']);
    expect(assertions[0].options).toEqual({ maxDiffPixels: 3 });
    expect(assertions[0].negated).toBe(true);
    expect(assertions[0].timeout).toBe(5000);
  });

  test('a name is optional, as in Playwright', async () => {
    const device = deviceWith();
    const assertions = recordAssertions();

    await mwExpect(device.screen).toHaveScreenshot();
    await mwExpect(device.screen).toHaveScreenshot({ maxDiffPixels: 1 });

    expect(assertions.map((assertion) => assertion.name)).toEqual([undefined, undefined]);
    expect(assertions.map((assertion) => assertion.options)).toEqual([undefined, { maxDiffPixels: 1 }]);
  });

  test('on a locator, the target is the locator', async () => {
    const device = deviceWith();
    const assertions = recordAssertions();
    const clock = device.screen.getByTestId('clock');

    await mwExpect(clock).toHaveScreenshot('clock.png');

    expect(assertions[0].target).toBe(clock);
  });

  test('a failed comparison fails the assertion with its message', async () => {
    const device = deviceWith();
    setScreenshotMatcher(async () => { throw new Error('12 pixels are different'); });

    const error = await failureOf(mwExpect(device.screen).toHaveScreenshot('order.png'));

    expect(error).toBeInstanceOf(ExpectError);
    expect(error.message).toBe('12 pixels are different');
  });

  test('expect.soft records a failed comparison and lets the test continue', async () => {
    const device = deviceWith();
    setScreenshotMatcher(async () => { throw new Error('12 pixels are different'); });
    const softFailures: string[] = [];
    setSoftFailureHandler((error) => { softFailures.push(error.message); });

    try {
      await mwExpect.soft(device.screen).toHaveScreenshot('order.png');
    } finally {
      setSoftFailureHandler((error) => { throw error; });
    }

    expect(softFailures).toEqual(['12 pixels are different']);
  });
});

test.describe('captureSnapshotFrame', () => {
  test('a mask rectangle becomes the pixels it covers', async () => {
    const device = deviceWith();

    const frame = await captureSnapshotFrame(device.screen, { ...WHOLE_SCREEN, mask: [{ x: 0, y: 0, width: 4, height: 1 }] });

    expect(frame.masks).toEqual([{ left: 0, top: 0, right: 4, bottom: 1 }]);
  });

  test('a mask is scaled to a screenshot that has more pixels than the screen has points', async () => {
    const device = deviceWith({ pixels: { width: 8, height: 8 } });

    const frame = await captureSnapshotFrame(device.screen, { ...WHOLE_SCREEN, mask: [{ x: 1, y: 1, width: 1, height: 1 }] });

    expect(frame.masks).toEqual([{ left: 2, top: 2, right: 4, bottom: 4 }]);
  });

  test('a mask with a fractional size covers every pixel it touches', async () => {
    const device = deviceWith({ pixels: { width: 12, height: 12 } });

    const frame = await captureSnapshotFrame(device.screen, { ...WHOLE_SCREEN, mask: [{ x: 0.5, y: 0, width: 0.5, height: 1 }] });

    expect(frame.masks).toEqual([{ left: 1, top: 0, right: 3, bottom: 3 }]);
  });

  test('a mask locator covers every element it finds', async () => {
    const device = deviceWith({ elements: [textElement('badge', { x: 0, y: 0, width: 1, height: 1 }), textElement('badge', { x: 2, y: 2, width: 1, height: 1 })] });

    const frame = await captureSnapshotFrame(device.screen, { ...WHOLE_SCREEN, mask: [device.screen.getByTestId('badge')] });

    expect(frame.masks).toEqual([{ left: 0, top: 0, right: 1, bottom: 1 }, { left: 2, top: 2, right: 3, bottom: 3 }]);
  });

  test('a mask locator that finds nothing covers nothing', async () => {
    const device = deviceWith();

    const frame = await captureSnapshotFrame(device.screen, { ...WHOLE_SCREEN, mask: [device.screen.getByTestId('clock')] });

    expect(frame.masks).toEqual([]);
  });

  test('refuses a mask that is neither a locator nor a rectangle', async () => {
    const device = deviceWith();
    const notARectangle = { x: 0, y: 0 } as Bounds;

    const error = await failureOf(captureSnapshotFrame(device.screen, { ...WHOLE_SCREEN, mask: [notARectangle] }));

    expect(error.message).toContain('mask must be a locator from screen.getBy...() or a rectangle { x, y, width, height }');
  });

  test('refuses to place a mask when the driver reports no screen size', async () => {
    const device = deviceWith({ screenSize: { width: 0, height: 0, scale: 1 } });

    const error = await failureOf(captureSnapshotFrame(device.screen, { ...WHOLE_SCREEN, mask: [{ x: 0, y: 0, width: 1, height: 1 }] }));

    expect(error.message).toContain('cannot place a mask: the driver reported no screen size');
  });

  test('on a locator, captures only the element and places masks inside it', async () => {
    const device = deviceWith({ pixels: { width: 2, height: 1 }, elements: [textElement('clock', { x: 1, y: 0, width: 2, height: 1 })] });

    const frame = await captureSnapshotFrame(device.screen.getByTestId('clock'), { ...WHOLE_SCREEN, mask: [{ x: 2, y: 0, width: 1, height: 1 }] });

    expect(device.requests[0]?.clip).toEqual({ x: 1, y: 0, width: 2, height: 1 });
    expect(frame.masks).toEqual([{ left: 1, top: 0, right: 2, bottom: 1 }]);
  });

  test('clip captures only that part of the screen', async () => {
    const device = deviceWith({ pixels: { width: 2, height: 2 } });

    const frame = await captureSnapshotFrame(device.screen, { ...WHOLE_SCREEN, clip: { x: 2, y: 2, width: 2, height: 2 }, mask: [{ x: 0, y: 0, width: 3, height: 3 }] });

    expect(device.requests[0]?.clip).toEqual({ x: 2, y: 2, width: 2, height: 2 });
    expect(frame.masks).toEqual([{ left: 0, top: 0, right: 1, bottom: 1 }]);
  });

  test('scale css asks the driver for one pixel per screen point', async () => {
    const device = deviceWith({ screenSize: { width: 4, height: 4, scale: 3 } });

    await captureSnapshotFrame(device.screen, { ...WHOLE_SCREEN, scale: 'css' });

    expect(device.requests[0]?.scale).toBeCloseTo(1 / 3);
  });

  test('scale device keeps every pixel', async () => {
    const device = deviceWith({ screenSize: { width: 4, height: 4, scale: 3 } });

    await captureSnapshotFrame(device.screen, WHOLE_SCREEN);

    expect(device.requests[0]?.scale).toBeUndefined();
  });
});
