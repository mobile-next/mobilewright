---
sidebar_position: 3
title: Screenshots
description: "Capture the device screen in Mobilewright tests with screen.screenshot(): get a Buffer, save it to a file, and choose PNG or JPEG and its quality."
---

# Screenshots

Mobilewright can capture screenshots of the device screen during test execution. This is useful for debugging, visual verification, and generating test artifacts.

## Capture a screenshot

Use `screen.screenshot()` to capture the current screen. It returns a `Buffer` containing the image data.

```typescript
const buffer = await screen.screenshot();
```

## Save to file

Pass a `path` option to save the screenshot to a file. The directory will be created automatically if it doesn't exist. The buffer is still returned.

```typescript
const buffer = await screen.screenshot({ path: 'screenshot.png' });
```

## Screenshot options

| Option    | Type               | Description                              |
|-----------|--------------------|------------------------------------------|
| `path`    | `string`           | File path to save the screenshot to.     |
| `format`  | `'png' \| 'jpeg'`  | Image format. Defaults to `'png'`.       |
| `quality` | `number`           | JPEG quality (0-100). Only applies when format is `'jpeg'`. |

## Examples

### Save a JPEG screenshot

```typescript
await screen.screenshot({
  path: 'screenshots/home.jpg',
  format: 'jpeg',
  quality: 80,
});
```

### Use the buffer directly

```typescript
const buffer = await screen.screenshot();
console.log(`Screenshot size: ${buffer.length} bytes`);
```

## Visual comparisons

`toHaveScreenshot()` compares the screen with a screenshot stored next to the test, and fails when they differ. It follows [Playwright's `toHaveScreenshot()`](https://playwright.dev/docs/test-snapshots) in its name, its options and how snapshots are stored and updated, and it needs the test runner (`@mobilewright/test`).

```typescript
import { test, expect } from '@mobilewright/test';

test('the order screen looks right', async ({ screen }) => {
  await screen.getByRole('button', { name: 'View Order' }).tap();

  await expect(screen).toHaveScreenshot('order.png');
});
```

The first run has nothing to compare with. It stores the screenshot and fails the test with `A snapshot doesn't exist at …, writing actual.` Look at the stored image, commit it, and run again: from now on the test passes as long as the screen looks the same.

When the screen differs, the test fails and the report has three images: the expected one, the actual one, and a diff with the changed pixels in red.

```
ExpectError: expect(page).toHaveScreenshot(expected) failed

  317 pixels (ratio 0.01 of all image pixels) are different.

  Snapshot: order.png
```

### One element

Call it on a locator to compare only that element:

```typescript
await expect(screen.getByTestId('cart')).toHaveScreenshot('cart.png');
```

### Wait for the screen to settle

As in Playwright, the assertion passes as soon as a screenshot matches the snapshot. Until then it keeps taking screenshots, and once two in a row are identical it compares the last one, so a transition that is still running does not end up in the comparison. If the screen keeps changing for the whole timeout (5 seconds by default, or `{ timeout }`), the assertion fails with `Failed to take two consecutive stable screenshots.` Mask what never stops moving, such as a spinner or a video.

### Name

The name is optional. Without one, Playwright names the snapshot after the test, with a number for each unnamed snapshot in it. An array puts the snapshot in a folder:

```typescript
await expect(screen).toHaveScreenshot();                          // the-order-screen-looks-right-1-ios.png
await expect(screen).toHaveScreenshot(['checkout', 'order.png']); // checkout/order-ios.png
```

### Options

| Option | Description |
|--------|-------------|
| `maxDiffPixels` | How many pixels may differ. Default: `0`. |
| `maxDiffPixelRatio` | The share of pixels that may differ, between `0` and `1`. Default: `0`. |
| `threshold` | How different two colors may be and still count as the same pixel, between `0` (strict) and `1` (lax). Default: `0.2`. |
| `timeout` | How long the screen may take to settle, in milliseconds. Default: the `expect` timeout. |
| `mask` | Locators and rectangles to cover before comparing. Rectangles are a Mobilewright addition: Playwright's `mask` takes locators only. |
| `maskColor` | Color of the mask, as `#rgb` or `#rrggbb`. Default: `#FF00FF`. |
| `scale` | Pixel density, with Playwright's names. `'css'` takes one pixel per screen point, so an iPhone with a 3x screen gives a third of its pixels. `'device'` keeps every pixel. Default: `'css'`. |
| `clip` | Only this rectangle of the screen, in screen coordinates. Only on `expect(screen)`. |

Defaults for every call go under `expect.toHaveScreenshot` in the config, as in Playwright:

```typescript
export default defineConfig({
  expect: {
    toHaveScreenshot: { maxDiffPixelRatio: 0.01 },
  },
});
```

```typescript
await expect(screen).toHaveScreenshot('order.png', { maxDiffPixelRatio: 0.01 });
```

### Mask what changes

`mask` covers parts of the screen with a box in `maskColor`, in the stored screenshot and in every later one, so whatever is under it never causes a difference. Pass locators, rectangles, or both. A rectangle uses the same coordinates as `screen.tap()` and `locator.boundingBox()`. A locator that finds no visible element covers nothing.

```typescript
await expect(screen).toHaveScreenshot('order.png', {
  mask: [screen.getByTestId('order-time')],
});
```

### The status bar

The clock, battery and signal icons at the top of the screen change between runs, and they are not part of your app: on Android no locator finds them. Mask them with a rectangle that is as wide as the screen and as tall as the status bar:

```typescript
test('the order screen looks right', async ({ screen, device }) => {
  const { width } = await device.screenSize();
  const statusBar = { x: 0, y: 0, width, height: 62 };

  await expect(screen).toHaveScreenshot('order.png', { mask: [statusBar] });
});
```

Mobilewright does not know how tall the status bar is: it depends on the device and its OS version. As examples, we measured 62 on an iPhone 18 Pro simulator (iOS 27) and 142 on a Pixel 9 emulator. To find yours, look at an element of your app that sits right under the status bar: the `y` of its `boundingBox()` is where the status bar ends. If you measure a screenshot instead, remember that the rectangle is in screen coordinates, not screenshot pixels: an iPhone 18 Pro screenshot taken with `screen.screenshot()` is three times its screen size, so 186 pixels there are 62.

### One snapshot per device

A screenshot depends on the device: its model, its OS version and its screen size. By default, snapshots are stored in a folder next to the test file (`snapshotPathTemplate`, or `expect.toHaveScreenshot.pathTemplate`, in the config changes where). The file name carries the project name and the platform of the device (once, when the project is already named after its platform), and not the operating system of the machine that runs the test:

```
tests/
  order.test.ts
  order.test.ts-snapshots/
    order-ios.png              # project "ios"
    order-pixel-9-android.png  # project "pixel-9", an Android device
```

Give each device its own [project](../test/projects.md), and keep the device of a project fixed (the same model and OS version on your machine and in CI). A snapshot taken on one device does not match another: a different screen size fails with `Expected an image 402px by 874px, received 412px by 923px`.

### Update snapshots

When the app changed on purpose, store the new screenshots:

```bash
npx mobilewright test --update-snapshots
```

This rewrites the snapshots that no longer match. `--update-snapshots=all` rewrites every snapshot, `missing` only writes the ones that do not exist, `default` is the same as `missing`, and `none` never writes: use `none` in CI, so a missing snapshot is a failure and not a new file. The same values work as `updateSnapshots` in `mobilewright.config.ts`.

### Not supported

- A screenshot longer than the screen (scrolling to capture a whole list): `fullPage`.
- Web view pages: `expect(page).toHaveScreenshot()` and web locators. Take the screenshot of the screen or of the native web view element.
- Options that only make sense in a browser: `omitBackground`, `stylePath`, `animations` and `caret`. Turn animations off for the whole project with `use.animations` instead.
- `.webp` snapshots.
