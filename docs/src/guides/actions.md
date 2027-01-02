---
sidebar_position: 1
title: Actions
description: "Drive your app in Mobilewright tests: tap, long press, fill, check, swipe and scroll on locators, or use coordinates, hardware buttons and gestures."
---

# Actions

Actions are how your test drives the app: tapping, typing, swiping, pressing hardware buttons. Mobilewright exposes them in two places:

- **On a locator** — `screen.getByText('Sign In').tap()`. The locator resolves the element, [auto-waits](./auto-waiting.md) until it's actionable, then acts on its center. This is what you want almost all the time.
- **On the screen** — `screen.tap(200, 400)`. These take raw coordinates and do **not** auto-wait. Reach for them only when there's no element to target (a canvas, a game surface) or when driving hardware buttons and gestures.

## Locator actions

Every locator action accepts a `timeout` (in ms) that overrides the configured [action timeout](../test/timeouts.md) for that one call.

### Tap

```ts
await screen.getByRole('button', { name: 'Submit' }).tap();
await screen.getByText('Options').tap({ timeout: 10_000 });
```

### Double tap and long press

```ts
await screen.getByText('Photo').doubleTap();
await screen.getByText('Message').longPress();
await screen.getByText('Message').longPress({ duration: 1_500 });
```

`longPress` accepts an optional `duration` in milliseconds. Omit it to use the driver default.

### Fill and clear

`fill` focuses the field, clears any existing text, then types the new value. Use `clear` on its own to empty a field without typing.

```ts
await screen.getByRole('textfield', { name: 'Email' }).fill('user@example.com');
await screen.getByRole('textfield', { name: 'Email' }).clear();
```

`fill` clears first, so you don't need to call `clear` before it. If the field can't be emptied, `fill` and `clear` throw rather than silently appending to leftover text.

The typed text is part of the step title (`Fill "hello"`), so it shows in the HTML report and in results uploaded by a reporter. Pass `mask: true` for passwords and other secrets, and the step reads `Fill ***` instead. It only changes what the step reports: a screenshot, video or view tree attached on failure still shows whatever the field displays.

```ts
await screen.getByRole('textfield', { name: 'Password' }).fill(process.env.PASSWORD!, { mask: true });
```

### Check and uncheck

`check()`, `uncheck()` and `setChecked(value)` work like Playwright's: they resolve the checkable control (a checkbox, radio button or switch — for an iOS Toggle row, the switch inside it), tap it only when its state differs from what you asked for, and fail with "Clicking the checkbox did not change its state" if the tap had no effect. Calling them on anything else fails with "Not a checkbox, radio button or switch".

```ts
await screen.getByLabel('Remember me').check();
await screen.getByTestId('notifications').uncheck();
await screen.getByRole('switch').setChecked(wantNotifications);
```

### Swipe

Swipe in a direction starting from the element's center. `direction` is required.

```ts
await screen.getByText('Card').swipe({ direction: 'left' });
```

Direction is one of `'up'`, `'down'`, `'left'`, `'right'`.

### Scroll into view

Swipe repeatedly until the element enters the viewport, then stop. Useful before acting on something below the fold.

```ts
await screen.getByText('Delete account').scrollIntoViewIfNeeded();
await screen.getByText('Delete account').tap();
```

| Option | Default | Description |
| --- | --- | --- |
| `maxSwipes` | `10` | Give up after this many swipe attempts |
| `direction` | `'up'` | Swipe direction while the element is not in the view hierarchy — `'up'` scrolls content down, `'down'` scrolls content up |

While the element is not in the hierarchy, each swipe moves the page less than a screen, so the element can't cross the whole screen between two reads of the hierarchy. Once it is in the hierarchy, each swipe heads towards it: a fast swipe while it is more than two screens away, then a drag that holds still before lifting, so the page stops where the finger stops. The drags aim for the middle of the screen. If a swipe brought the element in at an edge, where a header or tab bar may cover it, one more drag centers it. An element already in view is left where it is. If a swipe carries the element off the far edge of the screen, the next one turns back.

iOS lists nothing above the screen, so pass `direction: 'down'` for an element above the screen that has not been seen yet. A list that has rows only for what is on screen, such as a UIKit table, is therefore searched less than a screen per swipe: raise `maxSwipes` for a row far down a long list.

## Screen actions

These act on raw coordinates or the device itself. They don't resolve or wait for any element.

### Coordinate taps

```ts
await screen.tap(200, 400);
await screen.doubleTap(200, 400);
await screen.longPress(200, 400, 1_500); // optional duration in ms
```

### Swipe

Swipe across the screen. Defaults to starting at the screen center and covering half the relevant dimension.

```ts
await screen.swipe('up');
await screen.swipe('down', { distance: 300 });
await screen.swipe('left', { startX: 300, startY: 500, duration: 400 });
```

| Option | Description |
| --- | --- |
| `distance` | Swipe distance in points (default: 50% of the screen dimension) |
| `duration` | Swipe duration in ms |
| `startX`, `startY` | Starting point (default: center of screen) |

### Hardware buttons

```ts
await screen.pressButton('HOME');
await screen.goBack(); // Android — shorthand for pressButton('BACK')
```

Available buttons: `HOME`, `BACK`, `POWER`, `VOLUME_UP`, `VOLUME_DOWN`, `ENTER`, `DPAD_UP`, `DPAD_DOWN`, `DPAD_LEFT`, `DPAD_RIGHT`, `DPAD_CENTER`, `APP_SWITCH`, `LOCK`.

### On-screen keyboard

```ts
if (await screen.keyboard.isVisible()) {
  await screen.keyboard.hide();
}
```

`isVisible()` tracks the software keyboard only, so it is `false` when a hardware keyboard is in use. `hide()` waits until the keyboard has closed, does nothing if none is showing, and throws if the keyboard stays up. On Android it never navigates back when the keyboard is already closed.

On real iOS devices `hide()` only works in debuggable apps, so it throws for system apps, App Store apps and release builds. On iOS simulators it only works in apps you installed. On iOS the first call for an app can take several seconds, because Mobilewright attaches to the app.

### Custom gestures

For multi-touch or precisely-timed paths, `gesture` takes one or more pointer paths. Each pointer is an array of points; `time` is the offset in ms from the start of the gesture.

```ts
// Pinch to zoom out — two fingers moving toward each other
await screen.gesture({
  pointers: [
    [{ x: 100, y: 400, time: 0 }, { x: 200, y: 400, time: 300 }],
    [{ x: 500, y: 400, time: 0 }, { x: 400, y: 400, time: 300 }],
  ],
});
```

## Which to use

Prefer locator actions. They auto-wait, so tests stay stable when the UI is still loading or animating, and they read as intent (`getByText('Sign In').tap()`) rather than magic numbers. Drop to screen actions only when there's genuinely no element to target, or for device-level input like hardware buttons and gestures.

## Steps in reports

Every action and assertion is a step in the test report. A step has a short title and, next to it, what it acted on:

| Call | Title | Subtitle |
| --- | --- | --- |
| `screen.getByText('Sign in').tap()` | `Tap` | `getByText('Sign in')` |
| `screen.getByLabel('Email').fill('ann@example.com')` | `Fill "ann@example.com"` | `getByLabel('Email')` |
| `device.launchApp('com.example.app')` | `Launch app` | `com.example.app` |
| `device.openUrl('myapp://settings')` | `Open URL` | `myapp://settings` |
| `expect(screen.getByText('Welcome')).toBeVisible()` | `Expect "toBeVisible"` | `getByText('Welcome')` |

Title and subtitle are Playwright's own step fields, so Playwright's HTML report and trace viewer show both. A reporter that reads only the title shows `Tap` without the locator.

The subtitle is the locator as the test wrote it, not the element that was found. Locators inside a webview are the exception: their subtitle is the selector Playwright resolves, such as `internal:role=button[name="OK"i]`, not the `getByRole()` call. URLs and bundle ids are reported as given, so keep secrets and tokens out of deep links: whatever the URL contains is in the report, however the test built it.

`locator.toString()` returns the same text as the subtitle, for webview locators too.
