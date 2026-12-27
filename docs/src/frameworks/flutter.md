---
sidebar_position: 1
title: Flutter
description: "Test Flutter apps on Android and iOS with Mobilewright: debug and release builds, widget keys and Semantics identifiers, text fields, dialogs and known gaps."
---

# Flutter

Flutter draws every pixel of your app itself, so there are no native buttons or text fields for a test to find. Mobilewright still drives a Flutter app with the same locators and actions as a native one. How much it can see depends on the build: a **debug build** exposes Flutter's own widget tree, and a release build exposes only what Flutter publishes to the platform's accessibility tree.

```typescript
import { test, expect } from '@mobilewright/test';

test('placing an order shows a confirmation', async ({ screen }) => {
  await screen.getByTestId('submit-button').tap();

  await expect(screen.getByText('Order sent')).toBeVisible();
});
```

## Debug and release builds

Test a debug build when you can. In a debug build Mobilewright reads the widget tree from the running app, which gives it widget keys, roles for text and text fields, and the label of a text field. Build one with `flutter build apk --debug` or `flutter build ios --simulator --debug`.

A release build has none of that. Mobilewright falls back to the accessibility tree, the same one a screen reader uses. Most locators still work there, and tests run several times faster, but some lookups stop matching. The table below shows which.

## Test IDs

`getByTestId()` matches a widget's `Key`, or the `identifier` of a `Semantics` widget around it.

```dart
ElevatedButton(
  key: const Key('submit-button'),
  onPressed: _submit,
  child: const Text('Submit'),
)
```

```typescript
await screen.getByTestId('submit-button').tap();
```

A `Key` lives only in the widget tree, so it is found in debug builds only. If the same tests also run against a release build, wrap the widget in `Semantics` and use its identifier, which is found in both:

```dart
Semantics(
  identifier: 'submit-button',
  child: ElevatedButton(onPressed: _submit, child: const Text('Submit')),
)
```

A widget with both a `Key` and a `Semantics` identifier is found by either one in a debug build. The [Inspector](../guides/inspector.md) and [codegen](../guides/codegen.md) suggest the `Key` first, so a locator recorded on a debug build may not match on a release build.

## What works on each build

| Widget | Locator or action | Debug, Android | Debug, iOS | Release, Android |
| --- | --- | --- | --- | --- |
| `Text` | `getByText()` | Works | Works | Works |
| `Text` with a `semanticsLabel` | `getByLabel()` | Works | Works | Works |
| `Text` | `getByRole('text')` | Works | Works | Not found |
| `ElevatedButton` | `getByText()`, `getByRole('button', { name })` | Works | Works | Works |
| Any widget with a `Key` | `getByTestId()` | Works | Works | Not found |
| `Semantics(identifier:)` | `getByTestId()` | Works | Works | Works |
| `TextField` with a `labelText` | `fill()`, found by `getByLabel()` or `getByRole('textfield', { name })` | Works | Works | Not found |
| `TextField` | `fill()` over existing text, `clear()` | Works | See [text fields](#text-fields) | Not tested |
| `CheckboxListTile` | `tap()` by title, `getByRole('checkbox')`, `check()`, `toBeChecked()` | Works | Works | Works |
| `RadioListTile` | `getByRole('radio', { name })`, `toBeChecked()` | Works | Works | Works |
| `SwitchListTile` | `tap()` by title, `getByRole('switch')`, `check()`, `toBeChecked()` | Works | Works | Works |
| `SingleChildScrollView` | `scrollIntoViewIfNeeded()` | Works | Works | Works |
| `AlertDialog` | Locators on its title, content and buttons | Works | Works | Works |
| `AlertDialog` | `getByRole('alert')`, `screen.on('dialog')`, `waitForEvent('dialog')` | Not detected | Not detected | Not detected |

These results are from Mobilewright 1.4.0 with Flutter 3.50.4, on an Android emulator and an iOS 18 simulator. A release build can't run on the iOS simulator, so release builds on iOS are not covered here.

## Text fields

In a debug build, find a text field by its `labelText` and fill it as usual:

```typescript
await screen.getByLabel('Password').fill('towel42');
```

In a release build on Android the `labelText` is reported as the field's placeholder, not its label, so `getByLabel()` and `getByRole('textfield', { name })` don't find it. Give the field a `Semantics` identifier and use `getByTestId()`.

On iOS, a second `fill()` on a field that already has text adds to the text instead of replacing it. This was seen on a field with `obscureText: true`. Until it is fixed, call `clear()` first, or fill each field once.

## The keyboard on Android

In a debug build on Android, `screen.keyboard.isVisible()` returns `false` while the keyboard is on screen, and `screen.keyboard.hide()` does nothing. The keyboard stays up after `fill()`, and a tap on an element underneath it types a letter instead. Close the keyboard with the back button before you tap anything in the lower half of the screen:

```typescript
await screen.getByLabel('Password').fill('towel42');
await screen.goBack();  // Android: closes the keyboard
await screen.getByText('Submit').tap();
```

On iOS, `screen.keyboard.hide()` works as usual.

## Dialogs

A Flutter `AlertDialog` is drawn by your app, and nothing marks it as a dialog to Mobilewright. `screen.on('dialog')` never runs for it, and `waitForEvent('dialog')` times out. Its title, content and buttons are ordinary elements, so answer it with locators:

```typescript
await screen.getByText('Delete account').tap();
await expect(screen.getByText('This cannot be undone.')).toBeVisible();
await screen.getByText('Cancel').tap();
```

System dialogs, such as permission prompts, are not drawn by Flutter. They are reported through [`screen.on('dialog')`](../guides/dialogs.md) as usual.

## Notes and known gaps

- **Debug builds are slow on Android.** Reading the widget tree takes time: a test that takes 2 seconds on a release build can take 15 on a debug build. A longer test can pass the default 30 second timeout, so raise [`timeout`](../test/timeouts.md) in your config.
- **Elements below the fold need scrolling.** A `SingleChildScrollView` builds all of its children, so an element further down is in the tree but off screen. Call `scrollIntoViewIfNeeded()` before you tap it or assert that it is visible.
- **An icon-only widget has no name in a release build.** An `InkWell` around an `Icon`, with no label, arrives as an unnamed element that no text or label locator matches. Add a `Semantics` label or identifier to anything a test needs to find.

## See also

- [Locators](../guides/locators.md)
- [Dialogs](../guides/dialogs.md)
- [The Flutter example](https://github.com/mobile-next/mobilewright-examples/tree/main/flutter), the app and spec behind the table above
