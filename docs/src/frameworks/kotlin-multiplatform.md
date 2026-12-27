---
sidebar_position: 2
title: Kotlin Multiplatform
description: "Test Kotlin Multiplatform and Compose Multiplatform apps on Android and iOS with Mobilewright: test tags, locators, text fields, lists, dialogs and known gaps."
---

# Kotlin Multiplatform

A Kotlin Multiplatform app that shares its UI with **Compose Multiplatform** runs the same screens on Android and iOS, and one Mobilewright test can drive both. Text, buttons, text fields, lazy lists and `testTag` lookups work on both platforms. Role lookups for a few controls, and dialog handling on iOS, do not work yet. This page lists what to expect.

```typescript
import { test, expect } from '@mobilewright/test';

test('greets the guest by name', async ({ screen }) => {
  await screen.getByTestId('name-field').fill('Zaphod');
  await screen.getByRole('button', { name: 'Increment' }).tap();

  await expect(screen.getByTestId('greeting')).toHaveText('Hello, Zaphod');
  await expect(screen.getByText('Count: 1')).toBeVisible();
});
```

If your app shares only its logic and builds its UI with SwiftUI, UIKit or Android Views, it is a native app as far as Mobilewright is concerned, and nothing on this page applies.

## How Mobilewright sees a Compose screen

On Android, a Compose Multiplatform app is a Jetpack Compose app. Everything in [Jetpack Compose (Android)](../guides/locators.md#jetpack-compose-android) applies as it is.

On iOS, Compose draws the whole screen itself into one native view, and publishes its own accessibility tree to iOS. Mobilewright reads that tree, so it sees what Compose publishes there and nothing else. A node with no semantics, such as a `Canvas` drawing, is not in the tree on either platform.

## Test tags

Give the elements you test a `testTag`, and find them with `getByTestId()`. It is the one locator that needs no text or label, and it stays the same when the copy changes.

```kotlin
Text("Count: $count", modifier = Modifier.testTag("count"))
```

```typescript
await expect(screen.getByTestId('count')).toHaveText('Count: 0');
```

On iOS a `testTag` becomes the element's `accessibilityIdentifier` with no extra code. On Android, Compose only publishes test tags when `testTagsAsResourceId` is set on a parent, and without it `getByTestId()` finds nothing. That property is Android-only, so set it through an `expect` function at the root of your UI:

```kotlin
// commonMain
expect fun Modifier.exposeTestTags(): Modifier

// androidMain
@OptIn(ExperimentalComposeUiApi::class)
actual fun Modifier.exposeTestTags(): Modifier = semantics { testTagsAsResourceId = true }

// iosMain
actual fun Modifier.exposeTestTags(): Modifier = this
```

```kotlin
Scaffold(modifier = Modifier.exposeTestTags()) { /* your screens */ }
```

## What works on each platform

| Compose element | Locator or action | Android | iOS |
| --- | --- | --- | --- |
| `Text` | `getByText()`, `getByRole('text')`, `getByTestId()` | Works | Works |
| `Button { Text("Save") }` | `getByText()`, `getByRole('button', { name })` | Works | Works |
| `IconButton` with a `contentDescription` | `getByLabel()`, `getByRole('button', { name })` | Works | Works |
| `IconButton` with only a `testTag` | `getByTestId()` | Works | Works |
| `TextField`, `OutlinedTextField` | `fill()`, `clear()`, `toHaveValue()`, found by `getByTestId()` or `getByLabel()` | Works | Works |
| `TextField`, `OutlinedTextField` | `getByRole('textfield', { name })` | Works | Not found |
| `Checkbox` | `tap()`, found by `getByTestId()` | Works | Works |
| `Checkbox` | `getByRole('checkbox')`, `check()`, `toBeChecked()` | Works | Not found |
| `Switch` | `tap()`, found by `getByTestId()` | Works | Works |
| `Switch` | `getByRole('switch')`, `check()`, `toBeChecked()` | Not found | Found, but its state can't be read |
| `LazyColumn` | `tap()` on an item, `scrollIntoViewIfNeeded()`, `getByTestId()` | Works | Works |
| `LazyColumn` | `getByRole('list')` | Not found | Not found |
| Material3 `AlertDialog` | Locators on its title, text and buttons | Works | Works |
| Material3 `AlertDialog` | `getByRole('alert')`, `screen.on('dialog')`, `waitForEvent('dialog')` | Works | Not detected |

These results are from Mobilewright 1.4.0 with Compose Multiplatform 1.11.1, on an Android emulator and an iOS 18 simulator.

## Checkboxes and switches

Tapping a checkbox or switch works everywhere. Reading its state does not: on iOS neither reports whether it is checked, and on Android a `Switch` arrives as a plain view. Until that changes, find the control by its `testTag`, tap it, and assert on something the screen shows as a result.

```typescript
await screen.getByTestId('notifications').tap();
await expect(screen.getByText('Notifications on')).toBeVisible();
```

`check()` and `uncheck()` read the state before and after the tap, so they fail on these controls. Use `tap()`.

## Lazy lists

A `LazyColumn` or `LazyRow` only composes the items near the viewport, so an item further down is not in the tree until you scroll to it. `scrollIntoViewIfNeeded()` swipes until the item appears, on both platforms.

```typescript
const item = screen.getByText('Item 35', { exact: true });
await item.scrollIntoViewIfNeeded();
await item.tap();
```

## Dialogs

A Compose dialog is drawn by your app, so its title, text and buttons are ordinary elements. Answering it with locators works on both platforms:

```typescript
await screen.getByText('Delete account').tap();
await expect(screen.getByText('This cannot be undone.')).toBeVisible();
await screen.getByText('Cancel').tap();
```

On Android, a Material3 `AlertDialog` is also reported through [`screen.on('dialog')`](../guides/dialogs.md), with the limits described in that guide. On iOS it is not: nothing in the tree marks the dialog as a dialog, so the handler never runs and `waitForEvent('dialog')` times out. A test that runs on both platforms should answer Compose dialogs with locators.

System dialogs, such as permission prompts, are not drawn by Compose. They are reported through `screen.on('dialog')` on both platforms as usual.

## Notes and known gaps

- **`dialog.accept()` can press the dismiss button on Android.** With Material3 1.11.0-alpha07, an `AlertDialog` lists its confirm button first, and `accept()` and `dismiss()` are swapped. Use `dialog.tap('Delete')` with the button's caption, or a locator, which does not depend on the order.
- **A text field has the role `text` on iOS.** `getByRole('textfield')` does not find a Compose text field there. `getByTestId()` and `getByLabel()` with the floating label find it on both platforms.
- **A list item is a button on iOS.** A clickable row is reported as a button there, and as text on Android. `getByText()` finds it on both.

## See also

- [Locators](../guides/locators.md)
- [Dialogs](../guides/dialogs.md)
- [The Compose Multiplatform example](https://github.com/mobile-next/mobilewright-examples/tree/main/compose-multiplatform), the app and spec behind the table above
