---
sidebar_position: 14
title: Migrate from Appium
description: Move an Appium test suite to Mobilewright with a coding agent, one test suite at a time.
---

# Migrate from Appium

This guide moves an Appium test suite to Mobilewright. A coding agent does the
conversion. You give the agent the prompts on this page, and you examine the result.

The examples use Appium with Python (`Appium-Python-Client` and `pytest`). You can
adapt the prompts for Appium suites in Java, JavaScript and C#.

:::note Mobilewright tests are TypeScript
Mobilewright does not have a Python API. If your Appium suite is in Python, the
migration also changes the language of your tests. The agent writes the TypeScript.
:::

## How the migration works

You do not stop Appium on the first day. You move one test suite at a time:

1. Add Mobilewright to the repository, next to the Appium suite.
2. Convert one test suite to Mobilewright. Run it on a local device.
3. Run the new suite in CI, next to the Appium suites.
4. When the new suite is stable, delete the Appium version of that suite.
5. Do steps 2 to 4 again for the next suite.

After each round, Appium has one suite fewer and Mobilewright has one suite more. CI
runs every test during the full migration.

## Before you start

- **Examine your machine.** Run `npx mobilewright doctor` and fix each failed check.
  It examines Node.js, Xcode, the JDK, the Android SDK and the devices that are online.
- **Start a device.** Boot a simulator or an emulator, or connect a device with USB.
  Mobilewright does not start a device for you.
- **Get a build of your app.** Use a simulator build (`.zip`) or an `.ipa` for iOS, and
  an `.apk` for Android. Use the builds that your Appium suite installs. A simulator
  needs a simulator build, and a real iPhone needs an `.ipa`. If a simulator build is
  a `.app` directory, put it in a `.zip` file first:
  `ditto -c -k --keepParent MyApp.app MyApp.zip`.
- **Use a coding agent that can run commands** in your repository, for example Claude
  Code, Codex or Cursor.
- **Optional: give the agent the Mobilewright CLI skill.** With the skill, the agent can
  read the screen of a live device and find a locator for each element.

  ```bash
  npm install -g @mobilewright/cli
  mobilewright-cli install                  # Claude Code: .claude/skills/
  mobilewright-cli install --skills agents  # other agents: .agents/skills/
  ```

  See [Mobilewright CLI for agents](../agent-cli/introduction.md).

The Mobilewright documentation is also available as Markdown for agents. Each prompt on
this page tells the agent to read it:

- [`https://mobilewright.dev/docs/llms.txt`](https://mobilewright.dev/docs/llms.txt): an index of all pages.
- [`https://mobilewright.dev/docs/llms-full.txt`](https://mobilewright.dev/docs/llms-full.txt): all pages in one file.
- [`https://mobilewright.dev/docs/guides/migrate-from-appium.md`](https://mobilewright.dev/docs/guides/migrate-from-appium.md): this page.

## Step 1: Add Mobilewright to the repository

Copy this prompt into your coding agent:

```text title="Prompt: add Mobilewright next to Appium"
Read https://mobilewright.dev/docs/guides/migrate-from-appium.md and
https://mobilewright.dev/docs/llms.txt. Then read the pages that llms.txt lists for
installation, configuration and projects.

This repository has an Appium test suite. Add Mobilewright next to it.
Do not change or delete Appium files.

1. Make a directory `mobilewright/` at the root of the repository.
2. In that directory, run `npm init -y`, then
   `npm pkg set name=<repository-name>-mobilewright-tests`, and then
   `npm install --save-dev mobilewright @mobilewright/test`.
   Do not use `npm init mobilewright`. It asks questions and needs a terminal.
3. Find the Appium capabilities. Look in conftest.py, in capability files and in the
   CI configuration.
4. Write `mobilewright/mobilewright.config.ts` from those capabilities. Use the table
   "Appium capabilities in mobilewright.config.ts" on the migration page.
   If the iOS build is a `.app` directory, put it in a `.zip` file. Mobilewright
   installs iOS simulator builds only from a `.zip` file.
5. Make one project for each platform that the Appium suite tests.
6. Write one test, `mobilewright/tests/smoke.spec.ts`. It launches the app and expects
   one element of the first screen to be visible.
7. In `mobilewright/`, run `npx mobilewright test --project=<name>` for each project
   that has a device online.
8. If the test fails three times for the same reason, stop and show me the error.

At the end, show me the config, the test and the output of the test run. Tell me
which capabilities have no equivalent in Mobilewright.
```

### Appium capabilities in `mobilewright.config.ts`

| Appium capability | Mobilewright |
| --- | --- |
| `platformName` | `platform: 'ios'` or `platform: 'android'` |
| `appium:deviceName` | `deviceName: /iPhone 16/` (a regular expression) |
| `appium:udid` | `deviceId` (local devices only) |
| `appium:platformVersion` | `osVersion: '17'` or a range such as `'>=17 <19'` |
| `appium:app` | `installApps: './builds/app.apk'`. For iOS simulators, use a `.zip` file, not a `.app` directory. |
| `appium:bundleId`, `appium:appPackage` | `bundleId` |
| `appium:appActivity` | Set `autoAppLaunch: false`. Then, in `test.beforeEach`, call `device.launchApp(bundleId, { activity: '.MainActivity' })`. |
| `appium:language`, `appium:locale` | Set `autoAppLaunch: false`. Then, in `test.beforeEach`, call `device.launchApp(bundleId, { locales: ['fr-FR'] })`. |
| `appium:automationName`, `appium:newCommandTimeout` | Not necessary. Delete them. |
| `appium:noReset`, `appium:fullReset` | `autoAppLaunch` starts the app again before each test. For clean app data, call `device.clearAppData(bundleId)` and then `device.launchApp(bundleId)`. Clearing the data stops the app. |
| The Appium server URL, or the cloud hub URL | `driver`. The default is a local device. See [Step 4](#step-4-run-the-suite-on-a-cloud-provider). |

All the options are in [Configuration](../test/configuration.md). For iOS and Android in
one config, see [Projects](../test/projects.md).

This is a config for one iOS simulator and one Android emulator:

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

## Step 2: Convert one test suite

Select a small suite with few dependencies, for example the login tests. Then copy this
prompt into your coding agent. Change the path in the first line.

```text title="Prompt: convert one Appium test suite"
Convert the Appium test suite in <path/to/test_login.py> to Mobilewright.

Read https://mobilewright.dev/docs/guides/migrate-from-appium.md, and the locators,
actions, assertions and auto-waiting pages from https://mobilewright.dev/docs/llms.txt.

Rules:
1. Write the new tests in mobilewright/tests/<name>.spec.ts. Keep the test names.
2. Do not change or delete the Appium suite.
3. Use the table "Appium calls in Mobilewright" on the migration page.
4. Use getByTestId() and getByRole() with a name before getByText(). Mobilewright
   has no XPath. Replace each XPath with a role, test id, label or text locator.
5. For each WebDriverWait and each sleep, find the condition that it waits for.
   An action waits only until its element is visible, enabled and stable. An expect()
   waits only for its own condition. If the next action or expect() checks the
   same condition, delete the wait. If not, replace the wait with an expect() or
   expect.poll() that checks that condition. For example, a wait until a spinner
   goes away becomes expect(spinner).toBeHidden(). Actions and expect() stop
   after 5 seconds by default. If most Appium waits use one time, set
   use.actionTimeout and expect.timeout in the config to that time. If one wait
   is longer, pass { timeout } to that action or expect(). Keep the test timeout
   longer than the longest wait in the test. If a sleep is part of what the
   test checks (for example, an element must not appear for 2 seconds), keep the
   wait and tell me.
6. For passwords and other secrets, use fill(value, { mask: true }). Read secrets
   from environment variables, as the Appium suite does. The mask hides the value
   only in the step title. A screenshot of a failed test can still show the field.
   Tell me which tests type a secret into a field that shows it.
7. Move page objects and pytest fixtures to TypeScript classes or Mobilewright
   fixtures. Do not add helpers that the tests do not use.
8. If mobilewright-cli is installed, launch the app and use `mobilewright-cli snapshot`
   to find a locator for each element. Do not guess a locator.
9. In mobilewright/, run `npx mobilewright test --project=<name> tests/<name>.spec.ts`
   for each project that has a device online.
10. If a test fails three times for the same reason, stop and show me the error.
    Do not change the app, delete a project or remove an assertion to make a test pass.

At the end, tell me:
- each Appium call that has no equivalent, and what you did with it,
- each test that you could not make pass, with the error,
- if the Appium suite can run on this machine: the time of the Appium suite and of
  the Mobilewright suite on the same device.
```

### Appium calls in Mobilewright

| Appium (Python) | Mobilewright |
| --- | --- |
| `driver = webdriver.Remote(url, options=...)` | The `screen` and `device` [fixtures](../test/fixtures.md). The test runner connects the device. |
| `find_element(AppiumBy.ACCESSIBILITY_ID, 'x')` on iOS | `screen.getByTestId('x')`. If the element has no identifier, use `screen.getByLabel('x')`. |
| `find_element(AppiumBy.ACCESSIBILITY_ID, 'x')` on Android | `screen.getByLabel('x')` (the `content-desc`) |
| `find_element(AppiumBy.ID, 'com.example.app:id/x')` on Android | `screen.getByTestId('x')` |
| `find_element(AppiumBy.XPATH, ...)` | `screen.getByRole('button', { name: 'Sign in' })`, `getByText()`, `filter()` |
| `find_element(AppiumBy.CLASS_NAME, ...)` | `screen.getByRole('textfield')` or `screen.getByType('android.widget.EditText')` |
| `IOS_PREDICATE`, `IOS_CLASS_CHAIN`, `ANDROID_UIAUTOMATOR` | A role, test id, label or text locator. Use `filter()`, `nth()` and chained locators for the other part. |
| `find_elements(...)` | `locator.all()`, `locator.count()`, `locator.nth(i)` |
| `element.click()` | `await locator.tap()` |
| `element.send_keys('text')` | `await locator.fill('text')`. `fill()` replaces the text in the field. If the Appium test adds text to a field that has text, fill the full value. For a secret, use `fill(value, { mask: true })`: the step title then shows `***`. A screenshot of a failed test can still show the field. See [Actions](./actions.md). |
| `element.clear()` | `await locator.clear()` |
| `element.text` | `await locator.getText()`, or `await expect(locator).toHaveText('...')` |
| `element.is_displayed()` | `await locator.isVisible()`, or `await expect(locator).toBeVisible()` |
| `WebDriverWait(driver, 10).until(...)` | If the next action or `expect()` checks the same condition, delete it. See [Auto-waiting](./auto-waiting.md). If not, use an `expect()` that checks the condition, for example `await expect(locator).toHaveText('Ready')` or `toBeHidden()`. For a condition that is not on the screen, use `await expect.poll(() => ...).toBe(...)`. See [Assertions](./assertions.md). |
| `time.sleep(2)` | Find what the sleep waits for, and use an `expect()` or `expect.poll()` for that condition. If the sleep is part of what the test checks, keep a wait, for example `await new Promise(r => setTimeout(r, 2_000))`. |
| `driver.activate_app(id)` | `await device.launchApp(id)` |
| `driver.terminate_app(id)` | `await device.terminateApp(id)` |
| `driver.install_app(path)`, `driver.remove_app(id)` | `await device.installApp(path)`, `await device.uninstallApp(id)` |
| `driver.get_screenshot_as_file(path)` | `await screen.screenshot({ path })` |
| `driver.orientation = 'LANDSCAPE'` | `await device.setOrientation('landscape')` |
| `driver.set_location(lat, lon, alt)` | `await device.setGeolocation({ latitude, longitude })`. There is no altitude. See [Geolocation](./geolocation.md). |
| `driver.back()` | Android: `await screen.goBack()`. iOS: tap the back button, for example `screen.getByRole('button', { name: 'Back' })`. |
| `driver.press_keycode(...)`, `mobile: pressButton` | `await screen.pressButton('HOME')`. Other buttons: `'BACK'`, `'ENTER'`, `'POWER'`, `'VOLUME_UP'`, `'VOLUME_DOWN'`. |
| Swipe and scroll with W3C actions | `await locator.swipe({ direction: 'up' })`, `await locator.scrollIntoViewIfNeeded()`, `await screen.swipe('up')`, `screen.gesture()` |
| `driver.switch_to.context('WEBVIEW_...')` | `const page = await screen.getByWebView().page();` Then use `page` as a Playwright page. The app must be a debug build. See [WebViews](./webviews.md). |
| `driver.switch_to.alert.accept()` | For one alert: `const dialog = await screen.waitForEvent('dialog'); await dialog.accept();`. For each alert in the test: `screen.on('dialog', d => d.accept())`, which acts only while an action or `expect()` runs. See [Dialogs](./dialogs.md). |
| `driver.get('myapp://...')`, `mobile: deepLink` | `await device.openUrl('myapp://...')`. See [Deep links](./deep-links.md). |
| pytest fixtures in `conftest.py` | Mobilewright [fixtures](../test/fixtures.md) |
| `pytest -k login` | `npx mobilewright test --grep login` |
| `pytest -n 4` (pytest-xdist) | `npx mobilewright test --workers 4`. See [Parallelism](../test/parallelism.md). |
| `pytest --reruns 2` | `npx mobilewright test --retries 2`. See [Retries](../test/retries.md). |

The [Locators](./locators.md) page tells which native property each locator reads, on
iOS and on Android.

### The same test in Appium and in Mobilewright

The two tests below are for [Milliways](https://github.com/mobile-next/Milliways), the
Mobile Next demo app, on iOS. The test adds a dish to the order and applies a coupon
that is not valid.

This is the test in Appium with Python:

```python title="tests/test_coupon.py"
from appium.webdriver.common.appiumby import AppiumBy
from selenium.webdriver.support.ui import WebDriverWait
from selenium.webdriver.support import expected_conditions as EC


def test_unknown_coupon_is_rejected(driver):
    wait = WebDriverWait(driver, 10)

    driver.find_element(AppiumBy.ACCESSIBILITY_ID, "New Order").click()
    driver.execute_script("mobile: scroll", {"predicateString": "label == 'Ameglian Major Cow'"})
    driver.find_element(AppiumBy.ACCESSIBILITY_ID, "Ameglian Major Cow").click()
    driver.find_element(AppiumBy.ACCESSIBILITY_ID, "Add to Order").click()
    wait.until(EC.element_to_be_clickable((AppiumBy.ACCESSIBILITY_ID, "View Order"))).click()

    coupon = wait.until(EC.visibility_of_element_located((AppiumBy.ACCESSIBILITY_ID, "Coupon code")))
    coupon.send_keys("ZAPHOD")
    driver.find_element(AppiumBy.XPATH, "//XCUIElementTypeButton[@name='Apply']").click()

    wait.until(EC.visibility_of_element_located((AppiumBy.ACCESSIBILITY_ID, "Invalid coupon code")))
```

This is the same test in Mobilewright:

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

These are the differences:

- The test runner connects the device and launches the app. The test has no `driver`.
- Each action and each `expect()` waits for its element. The test has no `WebDriverWait`.
  Mobilewright waits 5 seconds by default. To keep the 10 seconds of the Appium suite,
  set `use.actionTimeout` and `expect.timeout` to `10_000` in the config. See
  [Timeouts](../test/timeouts.md).
- `scrollIntoViewIfNeeded()` replaces the `mobile: scroll` script.
- `getByText('Apply')` replaces the XPath. It does not use the iOS element type.
- Milliways has no accessibility identifiers, so this test uses labels and text. If
  your app has identifiers, use `getByTestId()`.

## Step 3: Run the tests on a local device

Run all the tests in all the projects:

```bash
cd mobilewright
npx mobilewright test
```

Run one file on one platform:

```bash
npx mobilewright test --project=ios tests/login.spec.ts
```

Make an HTML report and open it:

```bash
npx mobilewright test --reporter html
npx mobilewright show-report
```

All the flags are in [Running tests](../getting-started/running-tests.md) and the
[CLI reference](../test/cli.md).

### Install the app

`installApps` installs the build before the tests start. Relative paths start from the
directory of the config file. If the app is already on the device, delete `installApps`
and keep `bundleId`.

To install a different build without a change to the config, read the path from an
environment variable:

```ts title="mobilewright/mobilewright.config.ts"
import { defineConfig } from 'mobilewright';

export default defineConfig({
  bundleId: 'com.example.app',
  projects: [
    {
      name: 'android',
      use: {
        platform: 'android',
        installApps: process.env.APP_APK ?? '../builds/app.apk',
      },
    },
  ],
});
```

```bash
APP_APK=/tmp/app-release.apk npx mobilewright test --project=android
```

## Step 4: Run the suite on a cloud provider

If your Appium suite runs on a device cloud, Mobilewright can use the same cloud. The
tests do not change. In the config, the `driver` and the device selection change.

| Provider | Driver package | Page |
| --- | --- | --- |
| Mobile Next Cloud | `@mobilewright/driver-mobilenext` (included in `mobilewright`) | [Mobile Next Cloud](../cloud-providers/mobile-next-cloud.md) |
| BrowserStack | `@browserstack/mobilewright` | [BrowserStack](../cloud-providers/browserstack.md) |
| Sauce Labs | `@saucelabs/mobilewright-driver` | [Sauce Labs](../cloud-providers/saucelabs.md) |
| TestingBot | `@testingbot/mobilewright-driver` | [TestingBot](../cloud-providers/testingbot.md) |
| TestMu AI | `@testmuai/mobilewright` | [TestMu AI](../cloud-providers/testmu.md) |

Copy this prompt into your coding agent:

```text title="Prompt: run the Mobilewright suite on a cloud provider"
Read https://mobilewright.dev/docs/llms.txt and the cloud provider page for
<provider>.

Change mobilewright/mobilewright.config.ts so that:
1. The local device stays the default.
2. When the environment variable PROVIDER is "<provider>", the config uses the
   driver of <provider>.
3. The credentials come from the same environment variables that the Appium suite
   uses for <provider>, if the driver accepts them. Do not write credentials in files.
4. The device selection (platform, deviceName, osVersion) matches the Appium
   capabilities for <provider>.

If the provider page tells you to install a driver package, install it. Run one test
file with PROVIDER=<provider>. If it fails three times for the same reason, stop and
show me the error. Show me the output, and the link to the session on the provider
dashboard.
```

## Step 5: Run both suites in CI

Run the Mobilewright suite in its own CI job, next to the Appium job. Do not combine
them in one job. When a job fails, you know which framework failed.

```text title="Prompt: add a Mobilewright job to CI"
Read https://mobilewright.dev/docs/getting-started/ci.md and
https://mobilewright.dev/docs/guides/best-practices.md.

Add a CI job that runs the Mobilewright suite in mobilewright/.
1. Do not change how the Appium job builds or tests the app.
2. Use the same app build as the Appium job. If a job uploads the build as an
   artifact, download it. If the Appium job builds the app and does not upload
   it, add an upload step to that job, and change nothing else in it. Put the
   upload step after the build and before the Appium tests. The Mobilewright job
   must also run when the Appium tests fail. Do not build the app two times. If
   you cannot get the build, stop and tell me.
3. Run `npm ci` and `npx mobilewright test --reporter html` in mobilewright/.
4. Upload mobilewright/mobilewright-report/ as an artifact, also when tests fail.
5. Use the same devices or the same cloud provider as the Appium job.

Show me the change to the CI configuration.
```

## Step 6: Delete the Appium version of the suite

When the Mobilewright suite is stable in CI, delete the Appium version of that suite.
Your team decides what "stable" is. For example: the suite passed in CI for one week,
on all the platforms that the Appium suite tests.

```text title="Prompt: delete the Appium version of a converted suite"
The Appium suite <path/to/test_login.py> has a Mobilewright version in
mobilewright/tests/<name>.spec.ts.

1. Compare the two suites. Make a list of each Appium test and its Mobilewright test.
   If an Appium test has no Mobilewright test, stop and tell me.
2. Make sure that each Mobilewright test in the list ran and passed in CI, on each
   platform that the Appium test runs on. A skipped test does not count. If a test
   did not run and pass, stop and tell me.
3. Delete the Appium suite.
4. Delete Appium page objects, fixtures and helpers that no other Appium test uses.
   Also search for each fixture by its name. pytest gives fixtures to tests by
   parameter name, so a fixture can have no import.
5. Run the Mobilewright suite. If Appium can run on this machine, run the other
   Appium suites. If it cannot, tell me.
6. Do not commit.

Show me the list from step 1, the list of deleted files and the result of each run.
```

Then go back to [Step 2](#step-2-convert-one-test-suite) with the next suite. When you
convert the last suite, delete the Appium job from CI. Then delete the Appium
dependencies.

## What is different, and what is not supported

Read this list before you start. Tell your agent about the items that apply to your
suite.

- **No Python API.** Mobilewright tests are TypeScript or JavaScript.
- **No XPath, predicate strings, class chains or UiAutomator selectors.** Use role, test
  id, label, text, placeholder and type locators. See [Locators](./locators.md).
- **Some properties are not available to locators.** XCUITest does not show
  `accessibilityHint` and `accessibilityTraits`. Android does not show `tooltipText` and
  `stateDescription`. On iOS, an element of type `Other` is found only when it has an
  `accessibilityIdentifier` (mobilecli 1.0.13 or later).
- **`tap()` does not scroll to the element.** Call `scrollIntoViewIfNeeded()` before you
  tap an element that is not on the screen.
- **No screenshot comparison.** Mobilewright does not have `toHaveScreenshot()`. You
  can make screenshots, but you cannot compare them with a baseline.
- **No saved login state.** Mobilewright does not save and restore a session from a
  file. To start a test as a user that is logged in, use a debug deep link or a fixture
  that logs in. See [Deep links](./deep-links.md#skipping-login-with-deep-links).
- **`clearAppData` does not work on real iOS devices.**
- **No `execute_script('mobile: ...')`.** Appium extension commands have no general
  equivalent. Find the `device` or `screen` method that does the same work. If there is
  no method, keep that test in Appium and
  [open an issue](https://github.com/mobile-next/mobilewright/issues).

## Next steps

- [Writing tests](../getting-started/writing-tests.md): locators, actions and assertions.
- [Codegen](./codegen.md): record a test on a live device.
- [Mobilewright CLI for agents](../agent-cli/introduction.md): let your agent read the
  screen and find locators.
- [Best practices](./best-practices.md): build once, shard simulators, add workers for
  cloud devices.
