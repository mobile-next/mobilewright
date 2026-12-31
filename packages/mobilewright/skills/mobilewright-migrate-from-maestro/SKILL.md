---
name: mobilewright-migrate-from-maestro
description: Use when asked to migrate, convert or port Maestro YAML flows to Mobilewright tests, to add Mobilewright next to an existing Maestro workspace, to run the converted tests in CI next to Maestro, or to delete Maestro flows that already have a Mobilewright version.
---

# Migrate from Maestro to Mobilewright

Every command and API name below matches the `mobilewright` version that ships this skill. Maestro flows are YAML. Mobilewright tests are TypeScript, so the migration also changes the format of the tests.

## 1. When to use this skill

The migration goes one flow, or one group of flows, at a time. Maestro keeps running until the last flow is converted. The migration has four stages:

| Stage | The user asks to | Section |
| --- | --- | --- |
| Set up | add Mobilewright to a repository that has Maestro flows | 3 |
| Convert | migrate one flow or one directory of flows | 4 to 8 |
| CI | run the Mobilewright tests in CI next to Maestro | 9 |
| Delete | remove Maestro flows that have a stable Mobilewright version | 10 |

Do only the stage the user asked for, then stop and report (section 12). If the user asks to convert a flow and `mobilewright/mobilewright.config.ts` doesn't exist, do the set-up stage first. If the user asks to migrate everything and the workspace has more than ten flows, convert one small group, report, and ask before the next one.

## 2. Rules for every stage

- Don't change or delete Maestro files. The only exception is the delete stage (section 10).
- If a command or test fails three times for the same reason, stop and show the user the error.
- Never make a test pass by removing an assertion, changing the app or deleting a project.
- Never drop a Maestro command without a replacement. If a command has no equivalent (section 11), keep the rest of the test, mark the place with a `// TODO(maestro):` comment that names the command, and report it.
- Never write credentials into a file. Read them from `process.env` (section 8), and tell the user which variables to set.
- Never commit or push. Leave the changes in the working tree.

## 3. Set up: add Mobilewright next to Maestro

1. Make a directory `mobilewright/` at the root of the repository. Run every later command from it.
2. Install without prompts. Don't use `npm init mobilewright`: it asks questions and needs a terminal.

   ```bash
   npm init -y
   npm pkg set name=<repository-name>-mobilewright-tests
   npm pkg set scripts.test="mobilewright test"
   npm install --save-dev mobilewright @mobilewright/test
   ```

   Write `mobilewright/.gitignore` with `node_modules/`, `test-results/`, `mobilewright-report/` and `.mobilewright-cli/`.

3. Read the Maestro workspace: the flows (usually in `.maestro/`), `config.yaml` if there is one, and the CI configuration. Find the `appId`, the platforms the flows run on, and where the app build comes from.
4. Write `mobilewright/mobilewright.config.ts`, with one project for each platform the flows run on:

   | Maestro | Mobilewright |
   | --- | --- |
   | `appId` in the flow header | `bundleId`. If the flows have different app ids, set the most common one in the config. In the test file of each other flow, add `test.use({ bundleId: '<its appId>' })` at the top level. If the id is different on each platform, set `bundleId` in the `use` of each project. |
   | The app that CI installs before `maestro test` | `installApps: '../builds/app.apk'`. Relative paths start from the directory of the config file. |
   | `maestro --device <id> test`, `--udid` | `deviceId` (local devices only), `deviceName` or `osVersion` |
   | `maestro --platform ios test` | `--project=ios` |
   | `launchApp` at the start of each flow | `autoAppLaunch`, which is on by default. It starts the app again before each test. |
   | `launchApp` with `arguments`, the same in every flow | `appLaunchOptions: { args: { featureX: 'on' } }`. All values are sent as strings. |
   | `flows`, `includeTags`, `excludeTags` in `config.yaml` | `testMatch`, `--grep` and `--grep-invert` (section 8) |
   | `executionOrder` in `config.yaml` | No equivalent. Tests in one file run in order. Don't make one test depend on another: tell the user. |

   ```ts title="mobilewright/mobilewright.config.ts"
   import { defineConfig } from 'mobilewright';

   export default defineConfig({
     testDir: './tests',
     bundleId: 'com.example.app',
     timeout: 60_000,
     projects: [
       {
         name: 'ios',
         use: {
           platform: 'ios',
           deviceType: 'simulator',
           installApps: '../builds/app-simulator.zip',
         },
       },
       {
         name: 'android',
         use: {
           platform: 'android',
           deviceType: 'emulator',
           installApps: '../builds/app.apk',
         },
       },
     ],
   });
   ```

   Mobilewright installs an iOS simulator build only from a `.zip` file. If the build is a `.app` directory, zip it first: `ditto -c -k --keepParent MyApp.app MyApp.zip`. A real iPhone needs an `.ipa`. If the app is already on the device, leave out `installApps` and keep `bundleId`.
5. Write one test, `mobilewright/tests/smoke.spec.ts`. It expects one element of the first screen to be visible.
6. Run `npx mobilewright test --project=<name>` for each project that has a device online. Mobilewright doesn't start a device. If none is online, run `npx mobilewright doctor` and ask the user to boot one.

## 4. Convert one flow

1. Write one test file for each flow: `.maestro/checkout.yaml` becomes `mobilewright/tests/checkout.spec.ts`. One flow is one `test()`. Use the flow's `name` as the test title, or the file name if the flow has no `name`.
2. Translate each command with the table in section 5, each selector with section 6 and each wait with section 7.
3. Move subflows, hooks, parameters and scripts as section 8 says. Don't add helpers that the tests don't use.
4. Don't guess a locator. Launch the app and read the screen with `mobilewright-cli snapshot`. The snapshot shows the role, the name and the test id of each element. If `mobilewright-cli` isn't installed, install it in `mobilewright/` with `npm install --no-save @mobilewright/cli` and run it with `npx mobilewright-cli`.
5. Fill passwords and other secrets with `fill(value, { mask: true })`. The mask hides the value only in the step title: a screenshot of a failed test can still show the field. List the tests that type a secret into a field that displays it.
6. Run `npx mobilewright test --project=<name> tests/<name>.spec.ts` for each project that has a device online.

This flow adds a dish to an order and applies a coupon that doesn't exist:

```yaml title=".maestro/coupon.yaml"
appId: com.mobilenext.Milliways
name: Unknown coupon is rejected
---
- launchApp
- tapOn: New Order
- scrollUntilVisible:
    element: Ameglian Major Cow
- tapOn: Ameglian Major Cow
- tapOn: Add to Order
- tapOn: View Order.*
- tapOn: Coupon code
- inputText: ZAPHOD
- tapOn: Apply
- assertVisible: Invalid coupon code
```

This is the same test in Mobilewright:

```ts title="mobilewright/tests/coupon.spec.ts"
import { test, expect } from '@mobilewright/test';

test('Unknown coupon is rejected', async ({ screen }) => {
  await screen.getByText('New Order').tap();
  await screen.getByText('Ameglian Major Cow').scrollIntoViewIfNeeded();
  await screen.getByText('Ameglian Major Cow').tap();
  await screen.getByText('Add to Order').tap();
  await screen.getByText(/^View Order.*$/).tap();
  await screen.getByLabel('Coupon code').fill('ZAPHOD');
  await screen.getByText('Apply').tap();
  await expect(screen.getByText('Invalid coupon code')).toBeVisible();
});
```

The test runner connects the device and launches the app, so the test has no `launchApp`. `tapOn` a field and `inputText` become one `fill()`.

## 5. Maestro commands in Mobilewright

`screen`, `device`, `app` and `platform` are test fixtures: `async ({ screen, device, app }) => { ... }`. `app.bundleId` is the `bundleId` of the config.

| Maestro | Mobilewright |
| --- | --- |
| `launchApp` as the first command, for the app in the flow header and without options | Delete it. `autoAppLaunch` stops the app and starts it again before each test. Also delete such a `launchApp` at the start of a subflow, if each flow calls that subflow first. Maestro grants all permissions each time it launches the app, and Mobilewright grants none. If the app asks for a permission, the test must answer a prompt that the flow never showed: see the row for `permissions`. |
| `launchApp` as the first command, with options such as `arguments`, `clearState` or `stopApp: false` | Keep the launch, and convert it with the row for that option. Set `autoAppLaunch: false` for the file with `test.use()`, so that the app starts only once. If every flow has the same `arguments`, use `appLaunchOptions` in the config (section 3). |
| `launchApp` with a different `appId` | `await device.launchApp('com.example.other')`, with the id from the flow. `autoAppLaunch` starts only the app in the config's `bundleId`. To restart the other app, call `terminateAppIfRunning(device, 'com.example.other')` first. |
| `launchApp` later in the flow | `await terminateAppIfRunning(device, app.bundleId); await device.launchApp(app.bundleId);`. Import `terminateAppIfRunning` from `mobilewright`: on a real iPhone, `device.terminateApp()` fails when the app isn't running. |
| `launchApp` with `stopApp: false` | `await device.launchApp(app.bundleId)`. It brings the running app to the front. If this is the first command of the flow, also set `autoAppLaunch: false` for the file with `test.use()`. If not, the app starts again before the test. |
| `launchApp` with `clearState: true` as the first command | Set `autoAppLaunch: false` for the file with `test.use()`. In `test.beforeEach`, call `await app.clearData(); await device.launchApp(app.bundleId);`. `clearData()` doesn't work on real iOS devices: if the flow runs on them, add a `// TODO(maestro): clearState` comment, keep the flow for them, and tell the user. |
| `clearState` later in the flow | `await app.clearData()`, then `await device.launchApp(app.bundleId)` if the flow launches the app next. `clearData()` stops the app. It also resets the permissions on Android and on iOS simulators. It doesn't work on real iOS devices. |
| `launchApp` with `arguments` | `await device.launchApp(app.bundleId, { args: { featureX: 'on' } })`. All values are sent as strings. If the app is already running, call `device.terminateApp(app.bundleId)` first. |
| `launchApp` with `permissions`, `setPermissions` | No command grants or denies a permission. For `allow`, add `screen.on('dialog', d => d.accept())` before the action that asks for the permission. For `deny`, use `d.dismiss()`. For one specific button, use `d.tap('Allow Once')`. On an iOS location prompt, `accept()` presses **Allow While Using App**: there is no button for `always`. The handler acts only while an action or `expect()` runs. `screen.on()` answers each dialog in the test. To answer only the next dialog, use `screen.once()`. Tell the user. |
| `stopApp`, `killApp` | `await device.terminateApp(app.bundleId)`. There is no separate command for the process death that `killApp` causes on Android. |
| `tapOn` | `await locator.tap()`. It doesn't scroll: call `scrollIntoViewIfNeeded()` first for an element that is off the screen. |
| `tapOn` with `repeat: 3` | A `for` loop of `tap()` calls |
| `tapOn` with `retryTapIfNoChange: true` | No equivalent: Mobilewright taps once. Write the `tap()`, put a `// TODO(maestro): retryTapIfNoChange` comment on it, and tell the user. |
| `tapOn` with `retryTapIfNoChange: false` or `waitToSettleTimeoutMs` | Delete the option. |
| `tapOn` with `point: 50%,50%` and no selector | `const size = await device.screenSize(); await screen.tap(size.width / 2, size.height / 2);` |
| `tapOn` with a selector and `point: 90%,50%` | The point is relative to the element: `const box = await locator.boundingBox(); await screen.tap(box.x + box.width * 0.9, box.y + box.height * 0.5);` |
| `doubleTapOn` | `await locator.doubleTap()` |
| `longPressOn` | `await locator.longPress({ duration: 3_000 })`. A Maestro long press is 3 seconds. |
| `tapOn` a field, then `inputText: text` | `await locator.fill('text')` on the field. `fill()` replaces the text in the field. If the flow adds text to a field that has text, fill the full value. |
| `inputText` with no `tapOn` before it | Find the field that has the focus on that screen and call `fill()` on it. Mobilewright doesn't type without a locator. |
| `eraseText` | `await locator.clear()`. Delete it when a `fill()` on the same field comes next. |
| `eraseText: 10` | No equivalent. Fill the full value that the field must have after the command. |
| `inputRandomEmail`, `inputRandomText` and the other `inputRandom*` commands | Make the value in TypeScript, for example `` `user-${Date.now()}@example.com` ``, and `fill()` it. |
| `copyTextFrom`, then `${maestro.copiedText}` | `const text = await locator.getText();` |
| `copyTextFrom` or `setClipboard`, then `pasteText` | A `const` with the text, then `await field.fill(text)`. `fill()` replaces the text in the field: if the field has text, fill the full value. The Maestro clipboard is a variable in Maestro, not the clipboard of the device. |
| `assertVisible` | `await expect(locator).toBeVisible()` |
| `assertVisible` with `id` and `text` | `await expect(screen.getByTestId('id')).toHaveText('text')`. `toHaveText()` and `getText()` read the text, then the label, then the value, as `getByText()` does. |
| `assertVisible` with `enabled`, `checked`, `focused` or `selected` | `await expect(locator).toBeVisible()`, then `toBeEnabled()` or `toBeDisabled()`, `toBeChecked()`, `toBeFocused()` or `toBeSelected()` on the same locator. For `checked: false`, `focused: false` or `selected: false`, use `.not`, for example `await expect(locator).not.toBeChecked()`. The state assertions alone also pass on a hidden element. |
| `assertNotVisible` | `await expect(locator).toBeHidden()` |
| `assertTrue: ${expression}` | `expect(expression).toBeTruthy()`. For a comparison such as `${maestro.copiedText == '1'}`, use `expect(text).toBe('1')`: the error then shows the two values. |
| `extendedWaitUntil` with `visible` and `timeout` | `await expect(locator).toBeVisible({ timeout: 10_000 })` |
| `extendedWaitUntil` with `notVisible` | `await expect(locator).toBeHidden({ timeout: 10_000 })` |
| `waitForAnimationToEnd` | Delete it if an action comes next: an action waits until its element is stable. If a different element is the one that moves, first wait with an `expect()` for the state after the animation. If a screenshot comes next, first wait with an `expect()` for an element of the final screen, and tell the user. To stop system animations, set `use.animations: 'off'` in the config. |
| `scrollUntilVisible` with `direction: DOWN`, or no direction | `await locator.scrollIntoViewIfNeeded()` |
| `scrollUntilVisible` with `direction: UP` | `await locator.scrollIntoViewIfNeeded({ direction: 'down' })`. The Mobilewright direction is the direction of the swipe. |
| `scrollUntilVisible` with `timeout` | The limit is a number of swipes, not a time: `scrollIntoViewIfNeeded({ maxSwipes: 20 })`. The default is 10. Use a number that is enough for the list, and tell the user that the time limit is gone. |
| `scroll` | `await screen.swipe('up')` |
| `swipe` with `direction: LEFT` | `await screen.swipe('left')` |
| `swipe` with `from` and `direction` | `await locator.swipe({ direction: 'left' })` |
| `swipe` with `start` and `end` | `await screen.swipe(direction, { startX, startY, distance })`, in points. The direction is from the start to the end, for example `'left'` when the end is left of the start. Get the screen size from `device.screenSize()`. A swipe is horizontal or vertical: for a diagonal swipe, use `screen.gesture()`. |
| `back` | Android: `await screen.goBack()`. iOS: tap the back button of the app. |
| `hideKeyboard` | `await screen.keyboard.hide()` |
| `pressKey: Home`, `Lock`, `Enter`, `Back`, `Power`, `Volume Up`, `Volume Down` | `await screen.pressButton('HOME')`, `'LOCK'`, `'ENTER'`, `'BACK'`, `'POWER'`, `'VOLUME_UP'`, `'VOLUME_DOWN'` |
| `pressKey: Remote Dpad Up`, `Down`, `Left`, `Right`, `Center` | `await screen.pressButton('DPAD_UP')`, `'DPAD_DOWN'`, `'DPAD_LEFT'`, `'DPAD_RIGHT'`, `'DPAD_CENTER'` |
| `openLink` | `await device.openUrl('myapp://...')`. There is no `autoVerify` option and no `browser` option. |
| `setLocation` | `await device.setGeolocation({ latitude, longitude })`. The location stays after the test: add `test.afterEach(async ({ device }) => { await device.setGeolocation(null); })`. If the app reads the location when it starts, set `autoAppLaunch: false` for the file with `test.use()`. Then set the location and call `device.launchApp(app.bundleId)`. |
| `setOrientation: LANDSCAPE_LEFT` | `await device.setOrientation('landscape')`. Mobilewright has `'portrait'` and `'landscape'` only. |
| `takeScreenshot: name` | `await screen.screenshot({ path: 'screenshots/name.png' })`. The path starts from the directory where the test command runs. Add `screenshots/` to `.gitignore`. |
| `startRecording: name`, `stopRecording` | `await device.startRecording({ output: 'recordings/name.mp4' })`, `await device.stopRecording()` |
| `label` on a command | `await test.step('label', async () => { ... })` |

For a command that isn't in the table or in section 11, read the page for that subject from `https://mobilewright.dev/docs/llms.txt`.

## 6. Selectors

| Maestro selector | Mobilewright locator |
| --- | --- |
| `tapOn: Sign in` or `text: Sign in` | `screen.getByText('Sign in')`. A flow doesn't say what kind of element the text is on. If the snapshot shows a button, `screen.getByRole('button', { name: 'Sign in' })` is more specific. |
| `id: login_button` | `screen.getByTestId('login_button')` |
| `text: View Order.*` (a regular expression) | `screen.getByText(/^View Order.*$/)` |
| `text: .*Continue.*` | `screen.getByText('Continue', { exact: false })`. Use `exact: false` only when `.*` is on the two sides. |
| `tapOn: Username` on a text field | `screen.getByLabel('Username')` or `screen.getByPlaceholder('Username')`. Maestro `text` also matches the label and the hint of a field. |
| `id: .*login.*` (a regular expression) | No equivalent. `getByTestId()` matches the full test id, or the part after `:id/` on Android. Use the full id. |
| `index: 2` | `locator.nth(2)`. Also `locator.first()` and `locator.last()`. Maestro counts the matches in screen order, from top to bottom and then from left to right. `nth()` counts them in the order of the view hierarchy. Check in the snapshot that `nth()` finds the same element. |
| `enabled`, `checked`, `focused`, `selected` in an assertion | The matching `expect()` (section 5) |
| `enabled`, `checked`, `focused`, `selected` in an action, such as `tapOn` | A locator can't select by state. Find a locator that matches only the element that the flow means, check its state with the matching `expect()`, then do the action. If only the state tells the elements apart, put a `// TODO(maestro):` comment that names the selector, and tell the user. |
| `below`, `above`, `leftOf`, `rightOf` | No equivalent. Find a test id, a role with a name, or `nth()`. If none identifies the element, tell the user. |
| `childOf` | A chained locator: `screen.getByTestId('row').getByText('Delete')`. The two match at any depth. |
| `containsDescendants` | `filter({ has })`, once for each descendant selector: `screen.getByRole('listitem').filter({ has: screen.getByText('Milk') })`. Don't use `hasText`: the string `'Milk'` also matches `Milkshake`, and the text of the element itself. |
| `containsChild` | The same `filter()`, but it isn't exact: `containsChild` matches only a direct child, and `filter()` matches at any depth. Check in the snapshot that the locator finds only the element that the flow means. If it finds more, use a test id. If there is none, put a `// TODO(maestro): containsChild` comment and tell the user. |
| `point: 50%,50%` | `screen.tap(x, y)` (section 5) |
| `traits`, `width`, `height`, `tolerance` | No equivalent. Tell the user. |

Maestro reads `text` as a regular expression that must match the full text, and it ignores case. A Mobilewright string must match the full text exactly, in the same case. So:

- A Maestro text that is plain text stays a string. Use the case that the app shows. Text such as `Total: $9.99` or `I'm 18 or older.` is plain text, although `.` and `$` have a meaning in a regular expression: the author wrote the text that the app shows. Maestro also accepts a text that is equal to the pattern. If the app shows a different text, such as `A-B` for `A.B`, the text is a pattern.
- A Maestro text that is a pattern becomes a regular expression with `^` and `$`. Use the case that the app shows, or add the `i` flag. In the regular expression, escape the characters of the plain part that have a meaning in a regular expression, such as `.`, `?`, `(` and `+`.
- Maestro text that escapes a character, such as `\$9\.99`, becomes the plain string `'$9.99'`.

Maestro `text` reads the visible text or the accessibility label. `getByText()` reads the text, then the label, then the value. Maestro `id` reads the `accessibilityIdentifier` on iOS and the resource id on Android, as `getByTestId()` does.

## 7. Waits

Maestro waits for an element before each command, and so does Mobilewright. An action waits until its element is visible, enabled and stable. An `expect()` waits for its own condition.

- Actions and `expect()` stop after 5 seconds by default. Maestro waits longer. A command such as `tapOn` waits up to 17 seconds for its element, and `assertVisible` and `assertNotVisible` retry for up to 17 seconds. In the config, set `use.actionTimeout` and `expect.timeout` to `17_000`.
- If `extendedWaitUntil` has a longer timeout, pass `{ timeout }` to that `expect()`.
- Keep the test `timeout` longer than the full test, with all its waits, can take.
- `optional: true` on a command means that the flow continues when the element isn't there. Maestro waits up to 7 seconds for it. Use `if (await locator.isVisible({ timeout: 7_000 })) { ... }`. Without a `timeout`, `isVisible()` doesn't wait.

## 8. Flow structure, parameters and scripts

| Maestro | Mobilewright |
| --- | --- |
| `name` in the flow header | The test title |
| `tags: [smoke]` in the flow header | `test('title', { tag: '@smoke' }, async ({ screen }) => { ... })` |
| `maestro test --include-tags smoke` | `npx mobilewright test --grep '@smoke(?!\S)'`. Without `(?!\S)`, the filter also matches a tag such as `@smoke-ios`. |
| `maestro test --exclude-tags slow` | `npx mobilewright test --grep-invert '@slow(?!\S)'` |
| `env` in the flow header | `const` values at the top of the test file. Don't copy a password, a token or a key: read it from `process.env` and tell the user. |
| `maestro test -e LOGIN_EMAIL=a@example.com`, `${LOGIN_EMAIL}` | `process.env.LOGIN_EMAIL`. The user must set it (see below). |
| `${LOGIN_EMAIL \|\| 'guest@example.com'}` | `process.env.LOGIN_EMAIL \|\| 'guest@example.com'` |
| `runFlow: subflows/login.yaml` | An `async` function in `mobilewright/tests/helpers.ts` that takes `screen` (see the example below). A subflow that every test starts with can be a `test.beforeEach`. |
| `runFlow` with `env` | Parameters of that function |
| `runFlow` with `when: visible` | `if (await locator.isVisible({ timeout: 7_000 })) { ... }` |
| `runFlow` with `when: platform: iOS` | `if (platform === 'ios') { ... }`, with the `platform` fixture. The fixture has a value only when `platform` is in `use`. |
| `onFlowStart`, `onFlowComplete` | `test.beforeEach`, `test.afterEach` |
| `repeat` with `times` | A `for` loop |
| `repeat` with `while: visible` | `while (await locator.isVisible({ timeout: 7_000 })) { ... }` |
| `repeat` with `while: notVisible` | `while (!(await locator.isVisible())) { ... }` |
| `repeat` with `while: true: ${...}` | A `while` loop with the same condition in TypeScript |
| `repeat` with `times` and `while` | A `for` loop with the `times` limit, and a `break` when the `while` condition is false |
| `retry` | There is no retry for one block. Keep the commands, and put a `// TODO(maestro): retry` comment in the place of the wrapper. `npx mobilewright test --retries 2` runs the whole test again, which is not the same. Tell the user. |
| `evalScript`, `runScript` | TypeScript in the test. `output.x` becomes a variable. `http.get()` becomes `fetch()`. |
| `maestro test --format junit` | `reporter: [['list'], ['junit', { outputFile: 'results.xml' }]]` in the config |
| `maestro test --shard-split 3` | `npx mobilewright test --workers 3`, with three devices online |

`maestro test -e` sets a parameter of Maestro, not an environment variable. The Mobilewright process doesn't see it. Maestro also reads shell variables that start with `MAESTRO_`: only those are already in the environment, and the test can read them with the same name. The exceptions are the values that Maestro sets itself, such as `MAESTRO_FILENAME` and `MAESTRO_DEVICE_UDID`.

For each `process.env` name that a converted test reads:

- Tell the user to set the variable in the shell before `npx mobilewright test`, for example with `export LOGIN_EMAIL=a@example.com`. In CI, the job sets it (section 9).
- If the variable has no default, stop with a clear error when it's empty: `if (!process.env.LOGIN_EMAIL) { throw new Error('Set LOGIN_EMAIL'); }`.
- Don't use a name that the operating system sets. Windows sets `USERNAME` to the name of the account. Rename such a parameter, for example to `LOGIN_USERNAME`, and tell the user.

This subflow adds a dish to the order. The flows call it with `runFlow` and `env: { DISH: Coffee }`:

```yaml title=".maestro/subflows/add-dish.yaml"
appId: com.mobilenext.Milliways
---
- scrollUntilVisible:
    element: ${DISH}
- tapOn: ${DISH}
- tapOn: Add to Order
```

This is the same subflow as a function. A test calls it with `await addDish(screen, 'Coffee')`:

```ts title="mobilewright/tests/helpers.ts"
import type { Screen } from 'mobilewright';

export async function addDish(screen: Screen, dish: string) {
  await screen.getByText(dish).scrollIntoViewIfNeeded();
  await screen.getByText(dish).tap();
  await screen.getByText('Add to Order').tap();
}
```

## 9. CI: run both suites

Add a separate CI job for the Mobilewright tests, in the CI system the Maestro job uses. Don't combine the two in one job: when a job fails, the user must see which framework failed.

- Don't change how the Maestro job builds or tests the app.
- Use the same app build as the Maestro job, and don't build the app twice. If you can't get the build, stop and tell the user.
- The new job needs its own device, because Mobilewright doesn't start one. Use the same steps as the Maestro job to start the simulator or emulator.
- The Mobilewright job must also run when the Maestro flows fail.
- Run `npm ci` and `npx mobilewright test` in `mobilewright/`. Set `reporter: [['list'], ['html']]` in the config, not `--reporter` on the command line: the flag replaces every configured reporter.
- Set each environment variable that the tests read (section 8) in the `env` of the Mobilewright job. Take the secrets from the secret store of the CI system, and don't write their values into the workflow file. The `-e` values of the Maestro job don't reach this job.
- Upload `mobilewright/mobilewright-report/` and `mobilewright/test-results/` as an artifact, also when tests fail.
- If the Maestro job runs on Maestro Cloud, ask the user where the Mobilewright tests must run. The provider pages are under `https://mobilewright.dev/docs/`.

## 10. Delete: remove the Maestro version of a flow

Do this only when the user says the Mobilewright version is stable.

1. List each Maestro flow that the user asked to delete, next to its Mobilewright test. If one of these flows has no Mobilewright test, stop and tell the user. Leave all other flows in place, except the unused subflows of step 6.
2. Check that each Mobilewright test in the list ran and passed in CI, on each platform the flow runs on. A skipped test doesn't count. If one didn't run and pass, stop and tell the user.
3. Look in each Mobilewright test, and in the helpers, fixtures and hooks that it uses, for `// TODO(maestro):` comments, `test.fixme()` and other checks that the Maestro flow has and the test doesn't, such as `assertScreenshot`. A test with a gap can pass in CI. List each gap and keep its flow, unless the user accepts the gap for that flow.
4. Search for the file name of each flow in the list, in the same places as in step 6. If a flow that stays still calls it, or if the CI configuration or a script runs it by name, keep the flow and tell the user what uses it.
5. Delete the flows in the list that nothing else uses, and that have no gap or whose gap the user accepts.
6. Find the subflows and scripts that only the deleted flows used. Search for each file name in `runFlow`, `runScript`, `onFlowStart` and `onFlowComplete`, and in `config.yaml`, the CI configuration and the package scripts, because a subflow can also run on its own. Delete a file only if nothing else uses it, and list it in the report. If you aren't sure, keep the file and ask the user.
7. Run the Mobilewright tests. If Maestro can run on this machine, run the remaining flows. If it can't, say so.

After the last flow, the user can remove the Maestro job from CI. Do that only when asked.

## 11. What Mobilewright doesn't support

These Maestro commands have no equivalent. Keep the rest of the test, put a `// TODO(maestro): <command>` comment in the place of the command, and tell the user. If the test can't pass without the command, mark it with `test.fixme()` and leave the flow in Maestro.

- **`assertWithAI`, `assertNoDefectsWithAI`, `extractTextWithAI`.** Write an `expect()` on the elements that the instruction describes, if the flow shows which they are.
- **`assertScreenshot`.** There is no screenshot comparison.
- **`clearKeychain`**, and `launchApp` with `clearKeychain: true`.
- **`setAirplaneMode`, `toggleAirplaneMode`.**
- **`setDarkMode`, `toggleDarkMode`, `assertDarkMode`, `assertLightMode`.**
- **`addMedia`.**
- **`travel`.** `device.setGeolocation()` sets one location. It doesn't move at a speed.
- **`setPermissions`**, and `launchApp` with `permissions`. The replacement is a handler that answers the permission dialog (section 5). Write the handler and the `// TODO(maestro):` comment.
- **`pressKey: Backspace`, `pressKey: Tab`, and the `Remote Media`, `Remote System Navigation`, `Remote Button`, `Remote Menu` and `TV Input` keys.**
- **`scrollUntilVisible` with `direction: LEFT` or `RIGHT`.** `scrollIntoViewIfNeeded()` swipes up or down.
- **`eraseText` with a number of characters, and `inputText` when no field can be found.**
- **`id` as a regular expression.**
- **`setOrientation: LANDSCAPE_RIGHT` and `UPSIDE_DOWN`** as separate orientations.
- **`below`, `above`, `leftOf`, `rightOf`, `traits`, `width`, `height`.**
- **`retryTapIfNoChange: true`.** Mobilewright taps once.
- **`executionOrder`.**
- **Web flows**, with `url` in the flow header. Mobilewright tests apps, and web views in apps.
- **`faker` and the other Maestro JavaScript helpers.**

## 12. Final message to the user

End each stage with:

- files created, modified and deleted,
- the output of each test run,
- each Maestro command, selector or setting that has no equivalent, and what you did with it,
- each test you couldn't make pass, with the error,
- tests that type a secret into a field that displays it,
- after a conversion, if Maestro can run on this machine: the run time of the flows and of the Mobilewright tests on the same device. If it can't, say so,
- the environment variables that the user must set, on the machine and in CI,
- after a delete: the list of matched flows from section 10, and the flows you kept because of a gap.
