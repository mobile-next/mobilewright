---
sidebar_position: 9
title: Dialogs
description: "Handle alerts and permission prompts in Mobilewright with screen.on('dialog'), like in Playwright: accept or dismiss them, and reset permissions."
---

# Dialogs

Use `screen.on('dialog')` to respond to alerts and permission prompts, the same way Playwright's `page.on('dialog')` works. Your test keeps tapping and asserting as usual, and whenever a dialog shows up, your handler accepts or dismisses it.

```typescript
screen.on('dialog', async (dialog) => {
  console.log(dialog.type(), dialog.message());
  await dialog.accept();
});

await screen.getByText('Find nearby stores').tap();  // the location prompt is accepted on the way
```

<iframe
  src="https://www.youtube-nocookie.com/embed/j7yi92PHBX8"
  title="Handling dialogs in Mobilewright with screen.on('dialog')"
  style={{ width: '100%', aspectRatio: '16 / 9', border: 0 }}
  loading="lazy"
  referrerPolicy="strict-origin-when-cross-origin"
  allow="accelerometer; autoplay; clipboard-write; encrypted-media; gyroscope; picture-in-picture; web-share"
  allowFullScreen
></iframe>

## How it works

Mobilewright reads the screen many times a second while an action or `expect()` is waiting. With a listener registered, each of those reads also checks for a dialog. A dialog that covers the element you're tapping is handled within one poll, well inside the action timeout.

- Each dialog fires the event once, not on every poll.
- Without a listener, dialogs are left alone, so you can still tap their buttons with locators.
- Action sheets and bottom sheets are not dialogs: your test opened them to pick an option, so pick it with a locator, like `screen.getByText('Red').tap()`.
- Dialogs are only noticed while an action or assertion is running.

## Responding

| Method | Does |
|---|---|
| `dialog.accept(promptText?)` | Presses the positive button: OK, Allow, While using the app. For a prompt, types `promptText` into its text field first. |
| `dialog.dismiss()` | Presses the negative button: Cancel, Don't Allow. On a single-button alert, presses that button. |
| `dialog.tap(name)` | Presses the button with this caption, ignoring case. `name` can also be a regular expression: it presses the first button, in on-screen order, whose caption matches. |

A string has to be the whole caption. A regular expression can match part of it, and is case-sensitive unless it has the `i` flag:

```typescript
screen.on('dialog', async (dialog) => {
  await dialog.tap(/^allow/i);  // Allow While Using App, or ALLOW
});
```

## Reading

| Method | Returns |
|---|---|
| `dialog.type()` | `'alert'`, `'confirm'`, `'prompt'` or `'permission'` |
| `dialog.isSystem()` | `true` for prompts shown by the OS, like runtime permission requests. On iOS this is recognized by the app name in curly quotes in the title (“MyApp” Would Like to…). |
| `dialog.title()` | The title, empty when there is none |
| `dialog.message()` | The message text |
| `dialog.buttons()` | The button captions, in on-screen order |

On iOS, which button is positive comes from where it sits, following Apple's layout: with two buttons side by side, accept presses the right one and dismiss the left one. With stacked buttons, dismiss presses the bottom one. Accept presses the top one, or on a permission prompt the one just above Don't Allow (Allow While Using App). Use `dialog.tap(name)` when you need a specific button.

On Android, Jetpack Compose's Material3 `AlertDialog` is recognized too. It has none of the ids a classic `AlertDialog` has, so Mobilewright finds it by the pane title Material3 gives it, `Dialog`. Its first text is the title, and the rest is the message. Material3 lays out the dismiss button before the confirm button, so accept presses the last button and dismiss the first. The pane title is localized, so for now this only works on a device set to English. A plain Compose `Dialog { }` has no pane title, and isn't detected.

Use `screen.once('dialog', handler)` to handle only the next dialog, and `screen.off('dialog', handler)` to stop listening.

## Waiting for a dialog

To assert that an action opens a dialog, start waiting before the action, like Playwright's `page.waitForEvent('dialog')`:

```typescript
const dialogPromise = screen.waitForEvent('dialog');
await screen.getByText('Scan a code').tap();
const dialog = await dialogPromise;
expect(dialog.type()).toBe('permission');
await dialog.dismiss();
```

The dialog is left for you to answer. Pass a predicate, or `{ predicate, timeout }`, to wait for a specific one. The default timeout is the action timeout. A device doesn't push dialog events the way a browser does, so `waitForEvent` polls the screen until a dialog shows up.

## Resetting permissions between runs

Once a permission is granted, the device stops asking. So does iOS after one denial, and Android after two. Clear the app's data before the test to get the prompt back:

```typescript
test.use({ bundleId: 'com.example.app' });

test.beforeEach(async ({ app, device }) => {
  await app.clearData();  // also resets permissions, and stops the app
  await device.launchApp(app.bundleId);
});
```

`app.clearData()` resets permissions on Android and on iOS simulators. Notifications on an iOS simulator are the exception: they only reset when you reinstall the app. On a real iOS device `clearData()` throws, because clearing app data is not supported there.
