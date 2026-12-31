---
sidebar_position: 15
title: Migrate from Maestro
description: Move Maestro YAML flows to Mobilewright TypeScript tests, one flow at a time, with a table of the Maestro commands and a table of the selectors.
---

# Migrate from Maestro

This guide moves a suite of Maestro flows to Mobilewright. You convert one flow at a
time, and the two suites run next to each other until the last flow is converted.

The facts about Maestro on this page are from the
[Maestro documentation](https://docs.maestro.dev/) and from Maestro CLI 2.14.0.

:::note Mobilewright tests are TypeScript
A Maestro flow is a YAML file. A Mobilewright test is a TypeScript or JavaScript file.
Logic that a flow writes with `runFlow`, `when`, `repeat` and `evalScript` becomes
functions, `if` statements and loops.
:::

## How the migration works

You do not stop Maestro on the first day. You move one flow at a time:

1. Add Mobilewright to the repository, next to the Maestro flows.
2. Convert one flow to a Mobilewright test. Run it on a local device.
3. Run the new test in CI, next to the Maestro flows.
4. When the new test is stable, delete the Maestro flow. Keep a flow that a different
   Maestro flow still calls with `runFlow`.
5. Do steps 2 to 4 again for the next flow.

After each round, Maestro has one flow fewer and Mobilewright has one test more. CI
runs every test during the full migration.

Run the Mobilewright tests in their own CI job, not in the Maestro job. When a job
fails, you know which framework failed. Your team decides what "stable" is. For
example: the test passed in CI for one week, on all the platforms that the Maestro flow
runs on. When you convert the last flow, delete the Maestro job from CI.

Start with a small flow that calls no other flow, for example a login flow. Convert a
flow that other flows call with `runFlow` before you convert its callers.

## Before you start

- **Examine your machine.** Run `npx mobilewright doctor` and fix each failed check.
  It examines Node.js, Xcode, the JDK, the Android SDK and the devices that are online.
- **Start a device.** Boot a simulator or an emulator, or connect a device with USB.
  Mobilewright has no equivalent of `maestro start-device`.
- **Get a build of your app.** Use the builds that your Maestro flows run on: an `.apk`
  for Android and a simulator build for iOS. A real iPhone needs an `.ipa`. If a
  simulator build is a `.app` directory, put it in a `.zip` file first:
  `ditto -c -k --keepParent MyApp.app MyApp.zip`.
- **Read [what is not supported](#what-is-different-and-what-is-not-supported).** The
  list shows how much of your suite can move.
- **Add Mobilewright.** Install the packages in a new directory `mobilewright/`, at the
  root of your repository:

```bash
mkdir mobilewright && cd mobilewright
npm init -y
npm install --save-dev mobilewright @mobilewright/test
```

## The flow header and the Maestro CLI in Mobilewright

A flow header is the part of a flow above `---`. The flow header, the workspace
`config.yaml` and the `maestro` options have equivalents in `mobilewright.config.ts`, in
test code and in the `mobilewright` options.

| Maestro | Mobilewright |
| --- | --- |
| `appId: com.example.app` | `bundleId: 'com.example.app'` in the config |
| `appId: ${APP_ID}`, with a different id on each platform | One [project](../test/projects.md) for each platform, each with its own `bundleId` |
| `env:` in the flow header | A `const` in the test file |
| `maestro test -e USERNAME=ana` and `${USERNAME}` | `USERNAME=ana npx mobilewright test` and `process.env.USERNAME` |
| `tags: [smoke]` | `test('logs in', { tag: '@smoke' }, async ({ screen }) => { ... })` |
| `maestro test --include-tags=smoke` | `npx mobilewright test --grep '@smoke(?!\S)'`. Without `(?!\S)`, the filter also matches a tag such as `@smoke-ios`. |
| `maestro test --exclude-tags=wip` | `npx mobilewright test --grep-invert '@wip(?!\S)'` |
| `onFlowStart`, `onFlowComplete` | `test.beforeEach()`, `test.afterEach()` |
| `flows:` in `config.yaml` | `testDir`, `testMatch` and `testIgnore` in the config |
| `maestro test flows/login.yaml` | `npx mobilewright test tests/login.spec.ts` |
| `maestro --device <id> test` | `deviceId`, `deviceName` or `osVersion` in the config |
| `maestro test --shard-split 3` | `npx mobilewright test --workers 3`. Each worker uses one device. See [Parallelism](../test/parallelism.md). |
| `maestro test --format junit` | `reporter: [['list'], ['junit', { outputFile: 'report.xml' }]]` in the config |
| `maestro test --format html` | `npx mobilewright test --reporter html`, then `npx mobilewright show-report` |
| `maestro studio` | `npx mobilewright inspect` and `npx mobilewright codegen`. See [Inspector](./inspector.md) and [Codegen](./codegen.md). |
| `url: https://example.com` (web flows) | Not supported. Use [Playwright](https://playwright.dev) for websites. |

All the options are in [Configuration](../test/configuration.md).

This is a config for one iOS simulator and one Android emulator:

```ts title="mobilewright/mobilewright.config.ts"
import { defineConfig } from 'mobilewright';

export default defineConfig({
  testDir: './tests',
  projects: [
    {
      name: 'ios',
      use: {
        platform: 'ios',
        deviceType: 'simulator',
        bundleId: 'com.example.app',
        installApps: '../builds/app-simulator.zip',
      },
    },
    {
      name: 'android',
      use: {
        platform: 'android',
        deviceType: 'emulator',
        bundleId: 'com.example.app',
        installApps: '../builds/app.apk',
      },
    },
  ],
});
```

## Maestro selectors in Mobilewright

A Maestro command finds its element with a selector. In Mobilewright, you make a
[locator](./locators.md) from `screen`, and then you call an action on the locator.

| Maestro selector | Mobilewright |
| --- | --- |
| `tapOn: "Sign in"` or `text: "Sign in"` | `screen.getByText('Sign in')`. For a button, `screen.getByRole('button', { name: 'Sign in' })` is more specific. |
| `text: ".*Continue.*"` | `screen.getByText('Continue', { exact: false })` or `screen.getByText(/Continue/)` |
| `tapOn: "Username"` on a text field | `screen.getByLabel('Username')` or `screen.getByPlaceholder('Username')`. Maestro `text` also matches the label and the hint of a field. |
| `id: login_button` | `screen.getByTestId('login_button')` |
| `id: ".*login.*"` | Not supported. `getByTestId()` matches the full test id, or the part after `:id/` on Android. |
| `index: 2` | `locator.nth(2)`. Also `locator.first()` and `locator.last()`. |
| `point: "50%,50%"` | `await screen.tap(x, y)`. Calculate `x` and `y` from `await device.screenSize()`. If the command also has a selector, the point is relative to that element: use `await locator.boundingBox()`. |
| `enabled`, `checked`, `focused`, `selected` in an assertion | `toBeEnabled()`, `toBeDisabled()`, `toBeChecked()`, `toBeFocused()`, `toBeSelected()` |
| `childOf: { id: basket }` | `screen.getByTestId('basket').getByText('Delete')`. The chained locator finds descendants at any depth. |
| `containsChild`, `containsDescendants` | `locator.filter({ has: screen.getByText('Order 12345') })` or `locator.filter({ hasText: 'Order 12345' })`. The filter matches at any depth, but `containsChild` matches only a direct child. |
| `above`, `below`, `leftOf`, `rightOf` | Not supported. Use a test id or a role, or chain from a container that holds the two elements. |
| `traits: text`, `long-text`, `square` | Not supported. |
| `width`, `height`, `tolerance` | Not supported. |
| `css:` (web flows) | Not supported for websites. For a web view in an app, see [WebViews](./webviews.md). |

Maestro reads `text` as a regular expression that must match the full text.
`getByText('Sign in')` matches the full text exactly, so text with regular expression
characters, such as `$9.99`, needs no escape. Maestro ignores case
([source](https://github.com/mobile-dev-inc/maestro/blob/main/maestro-orchestra/src/main/java/maestro/orchestra/Orchestra.kt)).
`getByText()` with a string does not. Use the case that the app shows, or a regular
expression such as `/sign in/i`.

On Android and on iOS, `getByText()` reads the label when the element has no text. The
[Locators](./locators.md) page lists the native property that each locator reads.

## Maestro commands in Mobilewright

| Maestro command | Mobilewright |
| --- | --- |
| `launchApp` | Not necessary at the start of a test. The test runner stops the app and launches it again before each test. In the middle of a test: `await device.terminateApp(bundleId)`, then `await device.launchApp(bundleId)`. |
| `launchApp` with `stopApp: false` | `await device.launchApp(bundleId)`. `launchApp()` does not stop an app that is running. If this is the first command of the flow, also set `autoAppLaunch: false` for the file with `test.use()`. If not, the app starts again before the test. |
| `launchApp` with `clearState: true` | Set `autoAppLaunch: false`. Then, in `test.beforeEach`, call `await app.clearData()` and `await device.launchApp(app.bundleId)`. See [Fixtures](../test/fixtures.md). |
| `launchApp` with `arguments` | `use.appLaunchOptions: { args: { featureX: 'on' } }` in the config, or `device.launchApp(id, { args: { featureX: 'on' } })`. All values are strings. See [Launch arguments](./launch-arguments.md). |
| `launchApp` with `permissions`, `setPermissions` | Not supported. See [Permissions](#permissions). |
| `stopApp`, `killApp` | `await device.terminateApp(bundleId)`. Mobilewright has no separate command for the system-initiated process death of `killApp` on Android. |
| `clearState` | `await app.clearData()`, or `await device.clearAppData(bundleId)` for a different app. Clearing the data stops the app. |
| `clearKeychain` | Not supported. |
| `tapOn` | `await locator.tap()` |
| `tapOn` with `repeat: 3` | A `for` loop that calls `await locator.tap()` |
| `tapOn` with `retryTapIfNoChange` or `waitToSettleTimeoutMs` | Delete the option. Mobilewright does not tap again. Before the tap, `tap()` waits until the element is visible, enabled and stable. See [Auto-waiting](./auto-waiting.md). |
| `doubleTapOn`, `longPressOn` | `await locator.doubleTap()`, `await locator.longPress()`. A Maestro long press is 3 seconds. To keep that duration, use `longPress({ duration: 3_000 })`. |
| `tapOn` a field, then `inputText: "ana"` | `await locator.fill('ana')`. `fill()` taps the field and replaces its text. For a secret, use `fill(value, { mask: true })`. See [Actions](./actions.md). |
| `inputRandomEmail`, `inputRandomText` and the other `inputRandom` commands | Make the value in TypeScript, then `fill()` it. |
| `eraseText` | `await locator.clear()` |
| `eraseText: 10` | Not supported. Fill the full value that the field must have. |
| `copyTextFrom`, then `${maestro.copiedText}` | `const text = await locator.getText();` |
| `setClipboard`, then `pasteText` | A `const`, then `await locator.fill(value)`. The Maestro clipboard is a variable in Maestro, not the clipboard of the device. |
| `assertVisible` | `await expect(locator).toBeVisible()` |
| `assertNotVisible` | `await expect(locator).toBeHidden()` |
| `assertTrue: ${...}` | `expect(value).toBeTruthy()`, or a more specific matcher. See [Assertions](./assertions.md). |
| `extendedWaitUntil` with `visible` | `await expect(locator).toBeVisible({ timeout: 30_000 })` |
| `extendedWaitUntil` with `notVisible` | `await expect(locator).toBeHidden({ timeout: 30_000 })` |
| `waitForAnimationToEnd` | Usually not necessary. An action waits until the bounds of its element do not change. To stop system animations, set `use.animations: 'off'` in the config. |
| `scroll` | `await screen.swipe('up')` |
| `scrollUntilVisible` | `await locator.scrollIntoViewIfNeeded()`. Maestro names the scroll direction, and Mobilewright names the swipe direction: `direction: DOWN` is `{ direction: 'up' }`, the default. `LEFT` and `RIGHT` are not supported. The limit is `maxSwipes` (10 by default), not a timeout. |
| `swipe` with `direction: LEFT` | `await screen.swipe('left')` |
| `swipe` with `from:` and `direction:` | `await locator.swipe({ direction: 'left' })` |
| `swipe` with `start:` and `end:` | `await screen.swipe('left', { startX, startY, distance, duration })`, or `await screen.gesture()` for a path |
| `back` | Android: `await screen.goBack()`. iOS: tap the back button of the app. Maestro has the same limit. |
| `pressKey: Home` | `await screen.pressButton('HOME')`. Other buttons: `'BACK'`, `'ENTER'`, `'LOCK'`, `'POWER'`, `'VOLUME_UP'`, `'VOLUME_DOWN'`, `'APP_SWITCH'` and the five `'DPAD_'` buttons. There is no `backspace` and no `tab`. On iOS, `'BACK'`, `'APP_SWITCH'` and the `'DPAD_'` buttons are not supported. |
| `hideKeyboard` | `await screen.keyboard.hide()` |
| `openLink` | `await device.openUrl('myapp://settings')`. There is no `browser` option and no `autoVerify` option. See [Deep links](./deep-links.md). |
| `takeScreenshot: home` | `await screen.screenshot({ path: 'screenshots/home.png' })`. See [Screenshots](./screenshots.md). |
| `assertScreenshot` | Not supported. |
| `startRecording`, `stopRecording` | `await device.startRecording({ output: 'recordings/checkout.mp4' })`, `await device.stopRecording()` |
| `setLocation` | `await device.setGeolocation({ latitude, longitude })`. See [Geolocation](./geolocation.md). |
| `travel` | Not supported as one command. Call `setGeolocation()` for each point. |
| `setOrientation: LANDSCAPE_LEFT` | `await device.setOrientation('landscape')`. The values are `'portrait'` and `'landscape'`. |
| `setAirplaneMode`, `toggleAirplaneMode` | Not supported. |
| `setDarkMode`, `toggleDarkMode`, `assertDarkMode`, `assertLightMode` | Not supported. |
| `addMedia` | Not supported. |
| `assertWithAI`, `assertNoDefectsWithAI`, `extractTextWithAI` | Not supported. Write an `expect()` on a locator. |
| `runFlow: login.yaml` | A TypeScript function that you import, or a [fixture](../test/fixtures.md). See [the example below](#subflows-conditions-and-loops). |
| `runFlow` with `when: visible:` | `if (await locator.isVisible({ timeout: 7_000 })) { ... }` |
| `runFlow` with `when: platform: iOS` | `if (platform === 'ios') { ... }`, with the `platform` fixture. The fixture has a value only when `platform` is in `use`, as in the [config for two platforms](#the-flow-header-and-the-maestro-cli-in-mobilewright). |
| `optional: true` on a command | `if (await locator.isVisible({ timeout: 7_000 })) { await locator.tap(); }` |
| `label:` on a command | `await test.step('Confirm the purchase', async () => { ... })` |
| `repeat` with `times:` | A `for` loop |
| `repeat` with `while: visible:` | `while (await locator.isVisible({ timeout: 7_000 })) { ... }`. If the command also has `times:`, stop the loop after that number of runs. |
| `retry` | `npx mobilewright test --retries 2` runs a failed test again, a maximum of two times. See [Retries](../test/retries.md). There is no retry for one block. |
| `evalScript`, `runScript`, `output.*` | TypeScript in the test file: variables, imports and `fetch()` |

### Subflows, conditions and loops

A flow that other flows call with `runFlow` becomes a function. This is a login subflow
and a flow that calls it:

```yaml title="subflows/login.yaml"
appId: com.example.app
---
- tapOn: "Username"
- inputText: ${USERNAME}
- tapOn: "Password"
- inputText: ${PASSWORD}
- tapOn: "Sign in"
```

```yaml title="profile.yaml"
appId: com.example.app
---
- launchApp
- runFlow:
    file: subflows/login.yaml
    env:
      USERNAME: ana
      PASSWORD: ${PASSWORD}
- runFlow:
    when:
      visible: "Not now"
    commands:
      - tapOn: "Not now"
- tapOn: "Profile"
- assertVisible: "Name: ana"
```

This is the same subflow and the same flow in Mobilewright:

```ts title="mobilewright/tests/login.ts"
import type { Screen } from 'mobilewright';

export async function login(screen: Screen, username: string, password: string) {
  await screen.getByLabel('Username').fill(username);
  await screen.getByLabel('Password').fill(password, { mask: true });
  await screen.getByRole('button', { name: 'Sign in' }).tap();
}
```

```ts title="mobilewright/tests/profile.spec.ts"
import { test, expect } from '@mobilewright/test';
import { login } from './login';

test('profile shows the name', async ({ screen }) => {
  await login(screen, 'ana', process.env.PASSWORD!);

  const notNow = screen.getByText('Not now');
  if (await notNow.isVisible({ timeout: 7_000 })) {
    await notNow.tap();
  }

  await screen.getByText('Profile').tap();
  await expect(screen.getByText('Name: ana')).toBeVisible();
});
```

### Permissions

By default, Maestro grants all permissions when `launchApp` runs, so a flow does not
answer permission prompts. Mobilewright does not grant or deny permissions. The app
shows the prompt, and the test answers it:

```ts
test.beforeEach(async ({ screen }) => {
  screen.on('dialog', (dialog) => dialog.accept());
});
```

The handler acts only while an action or an `expect()` runs. To deny a permission, call
`dialog.dismiss()`. To get the prompt again in a later run, clear the data of the app
with `app.clearData()`. This does not work on real iOS devices. On an iOS simulator, the
notification prompt comes back only after you reinstall the app. See
[Dialogs](./dialogs.md).

## The same flow in Maestro and in Mobilewright

The flow and the test below are for
[Milliways](https://github.com/mobile-next/Milliways), the Mobile Next demo app, on
iOS. They add a dish to the order and apply a coupon that is not valid.

This is the flow in Maestro:

```yaml title=".maestro/coupon.yaml"
appId: com.mobilenext.Milliways
---
- launchApp
- tapOn: "New Order"
- scrollUntilVisible:
    element: "Ameglian Major Cow"
- tapOn: "Ameglian Major Cow"
- tapOn: "Add to Order"
- tapOn: "View Order"
- tapOn: "Coupon code"
- inputText: "ZAPHOD"
- tapOn: "Apply"
- assertVisible: "Invalid coupon code"
```

This is the same flow in Mobilewright:

```ts title="mobilewright/tests/coupon.spec.ts"
import { test, expect } from '@mobilewright/test';

test('unknown coupon is rejected', async ({ screen }) => {
  await screen.getByLabel('New Order').tap();
  await screen.getByText('Ameglian Major Cow').scrollIntoViewIfNeeded();
  await screen.getByText('Ameglian Major Cow').tap();
  await screen.getByLabel('Add to Order').tap();
  await screen.getByText('View Order').tap();

  await screen.getByLabel('Coupon code').fill('ZAPHOD');
  await screen.getByText('Apply').tap();

  await expect(screen.getByText('Invalid coupon code')).toBeVisible();
});
```

This is the config for the test:

```ts title="mobilewright/mobilewright.config.ts"
import { defineConfig } from 'mobilewright';

export default defineConfig({
  testDir: './tests',
  platform: 'ios',
  deviceType: 'simulator',
  bundleId: 'com.mobilenext.Milliways',
  installApps: '../builds/Milliways-simulator.zip',
});
```

These are the differences:

- The test runner installs the app and launches it. The test has no `launchApp`, and
  `appId` moves to the config as `bundleId`.
- `fill()` replaces `tapOn` and `inputText`. It taps the field first.
- `scrollIntoViewIfNeeded()` replaces `scrollUntilVisible`.
- `assertVisible`, `assertNotVisible` and commands such as `tapOn` wait up to 17
  seconds in Maestro 2.14. An `expect()` and an action wait 5 seconds by default in
  Mobilewright. To keep the waits of Maestro, set `expect.timeout` and
  `use.actionTimeout` to `17_000` in the config. See
  [Timeouts](../test/timeouts.md).
- `when: visible` and `optional: true` wait up to 7 seconds in Maestro. In
  Mobilewright, `isVisible()` does not wait without a `timeout`.
- Milliways has no test ids, so this test uses labels and text. If your app has test
  ids, use `getByTestId()`.

## Real iOS devices

Maestro runs iOS flows on simulators. Its
[README](https://github.com/mobile-dev-inc/maestro#readme) says that flows run on "any
emulator, simulator, browser, or physical Android device" and that "Physical iOS devices
are not yet supported".
Some device clouds run Maestro flows on real iPhones with their own tools, for example
[BrowserStack](https://www.browserstack.com/docs/app-automate/maestro).

Mobilewright runs the same test on an iOS simulator and on a real iPhone. To run a test
on an iPhone that is connected to your Mac, do these steps:

1. Find the id of the iPhone with `npx mobilewright devices`.
2. Install the device agent on the iPhone. You need a development provisioning profile
   that includes the iPhone, and the signing certificate of the profile in the keychain
   of your Mac:

   ```bash
   npx mobilewright install --device <device-id> --provisioning-profile /path/to/profile.mobileprovision
   ```

3. In the config, set `deviceType: 'real'`. Set `installApps` to an `.ipa` that is
   signed for the iPhone:

   ```ts
   use: {
     platform: 'ios',
     deviceType: 'real',
     installApps: '../builds/app.ipa',
   },
   ```

For the signing requirements, see
[iOS Real Devices in the mobilecli README](https://github.com/mobile-next/mobilecli#ios-real-devices). Real iPhones in a device cloud
do not need these steps. See the next section.

## Cloud providers

If your Maestro flows run in Maestro Cloud or on a different device cloud, Mobilewright
can run on a device cloud too. The tests do not change. In the config, the `driver` and
the device selection change.

| Provider | Driver package | Page |
| --- | --- | --- |
| Mobile Next Cloud | `@mobilewright/driver-mobilenext` (included in `mobilewright`) | [Mobile Next Cloud](../cloud-providers/mobile-next-cloud.md) |
| BrowserStack | `@browserstack/mobilewright` | [BrowserStack](../cloud-providers/browserstack.md) |
| Sauce Labs | `@saucelabs/mobilewright-driver` | [Sauce Labs](../cloud-providers/saucelabs.md) |
| TestingBot | `@testingbot/mobilewright-driver` | [TestingBot](../cloud-providers/testingbot.md) |
| TestMu AI | `@testmuai/mobilewright` | [TestMu AI](../cloud-providers/testmu.md) |

## What is different, and what is not supported

This list shows how much of your suite can move.

- **No YAML.** Mobilewright tests are TypeScript or JavaScript. A person who edits
  flows today must be able to edit a TypeScript file.
- **No tests for websites.** Maestro can run a flow in a desktop browser. Mobilewright
  tests iOS and Android apps, and web views in those apps.
- **No permission control.** There is no equivalent of `permissions:` and
  `setPermissions`. The test answers each prompt. See [Permissions](#permissions).
- **No positional selectors and no traits.** There is no `above`, `below`, `leftOf`,
  `rightOf` or `traits`. A test id is not a regular expression.
- **`tap()` does not scroll to the element.** Call `scrollIntoViewIfNeeded()` before
  you tap an element that is not on the screen.
- **No text input without a field.** `inputText` types on the keyboard, in the field
  that has the focus. `fill()` needs a locator, and it replaces the text. There is no
  command that erases a number of characters.
- **No screenshot comparison.** There is no equivalent of `assertScreenshot`. You can
  make screenshots, but you cannot compare them with a baseline.
- **No AI assertions.** There is no equivalent of `assertWithAI`,
  `assertNoDefectsWithAI` and `extractTextWithAI`.
- **No keychain, airplane mode, dark mode or media commands.** There is no equivalent
  of `clearKeychain`, `setAirplaneMode`, `setDarkMode` and `addMedia`.
- **`clearData()` does not work on real iOS devices.** On Android and on iOS
  simulators, it works.
- **Mobilewright does not start a device.** There is no equivalent of
  `maestro start-device`.

If a flow needs something that this list says is not supported, keep that flow in
Maestro and
[open an issue](https://github.com/mobile-next/mobilewright/issues).

## Next steps

- [Writing tests](../getting-started/writing-tests.md): locators, actions and assertions.
- [Running tests](../getting-started/running-tests.md) and [CI](../getting-started/ci.md):
  run the new tests on a local device and in a CI job.
- [Codegen](./codegen.md): record a test on a live device.
- [Migrate from Appium](./migrate-from-appium.md): the same procedure for an Appium
  suite.
- [Best practices](./best-practices.md): build once, shard simulators, add workers for
  cloud devices.
