---
sidebar_position: 14
title: Migrate from Appium
description: Move an Appium test suite to Mobilewright with a coding agent, one test suite at a time.
---

# Migrate from Appium

This guide moves an Appium test suite to Mobilewright. A coding agent does the
conversion with the `mobilewright-migrate-from-appium` skill, and you examine the result.

The examples use Appium with Python (`Appium-Python-Client` and `pytest`). The skill
also converts Appium suites in Java, JavaScript and C#.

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

Run the Mobilewright suite in its own CI job, not in the Appium job. When a job fails,
you know which framework failed. Your team decides what "stable" is. For example: the
suite passed in CI for one week, on all the platforms that the Appium suite tests.
When you convert the last suite, delete the Appium job from CI. Then delete the Appium
dependencies.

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

## Give the migration to a coding agent

The `mobilewright-migrate-from-appium` skill has the procedure, the two tables on this
page and the rules for the agent. Install it as a plugin:

```bash
# Claude Code
claude plugin marketplace add mobile-next/mobilewright
claude plugin install mobilewright@mobilewright

# Codex
codex plugin marketplace add mobile-next/mobilewright
codex plugin add mobilewright@mobilewright
```

In Cursor, copy `packages/mobilewright` from the
[repository](https://github.com/mobile-next/mobilewright) into
`~/.cursor/plugins/local/mobilewright`. Then run **Developer: Reload Window**.

Then ask the agent for one stage at a time. Change the paths and the provider:

| Stage | What you tell the agent |
| --- | --- |
| Set up | `Add Mobilewright next to our Appium suite.` |
| Convert | `Migrate tests/test_login.py from Appium to Mobilewright.` |
| Cloud | `Run the Mobilewright suite on BrowserStack when PROVIDER=browserstack.` |
| CI | `Add a CI job for the Mobilewright suite, next to the Appium job.` |
| Delete | `The Mobilewright version of tests/test_login.py is stable. Delete the Appium version.` |

Start with a small suite that has few dependencies, for example the login tests.

In each stage, the agent obeys these rules:

- It does not change or delete Appium files, until you ask for the delete stage.
- It stops and shows you the error when a test fails three times for the same reason.
- It does not remove an assertion, change the app or delete a project to make a test pass.
- It does not write credentials in files, and it does not commit.

At the end of each stage, the agent shows you the files that changed, the output of the
test runs, and the Appium capabilities and calls that have no equivalent.

**Optional: give the agent the Mobilewright CLI skill.** With this skill, the agent can
read the screen of a live device and find a locator for each element. See
[Mobilewright CLI for agents](../agent-cli/introduction.md#agent-skill).

**If your agent does not load skills,** the skill is also a file in the npm package.
Install the package in a new directory `mobilewright/`, at the root of your repository:

```bash
mkdir mobilewright && cd mobilewright
npm init -y
npm install --save-dev mobilewright @mobilewright/test
```

Then give the agent this prompt:

```text title="Prompt for an agent without skills"
Read mobilewright/node_modules/mobilewright/skills/mobilewright-migrate-from-appium/SKILL.md
and obey it. Then migrate <path/to/test_login.py> from Appium to Mobilewright.
```

## Appium capabilities in `mobilewright.config.ts`

| Appium capability | Mobilewright |
| --- | --- |
| `platformName` | `platform: 'ios'` or `platform: 'android'` |
| `appium:deviceName` | `deviceName: /iPhone 16/` (a regular expression). `/iPhone 16/` also matches "iPhone 16 Pro". For the exact name on a local device, use `/^iPhone 16$/`. A cloud provider can read the expression as plain text, so do not use `^` and `$` there. |
| `appium:udid` | `deviceId` (local devices only) |
| `appium:platformVersion` | `osVersion: '17'` or a range such as `'>=17 <19'` |
| `appium:app` | `installApps: './builds/app.apk'`. For iOS simulators, use a `.zip` file, not a `.app` directory. |
| `appium:bundleId`, `appium:appPackage` | `bundleId` |
| `appium:appActivity` | Set `autoAppLaunch: false`. Then, in `test.beforeEach`, call `device.launchApp(bundleId, { activity: '.MainActivity' })`. |
| `appium:language`, `appium:locale` | Set `autoAppLaunch: false`. Then, in `test.beforeEach`, call `device.launchApp(bundleId, { locales: ['fr-FR'] })`. |
| `appium:processArguments` (iOS) | `appLaunchOptions: { args: { featureX: 'on' }, env: { LOG_LEVEL: 'debug' } }`. The pair `'-featureX', 'on'` becomes one key and value, without the `-`. A flag with no value, such as `--uitesting`, is not supported. See [Launch arguments](./launch-arguments.md). |
| `appium:optionalIntentArguments` (Android) | `appLaunchOptions: { args: { featureX: 'on' } }` for `--es featureX on`. All values are sent as strings. Typed extras, such as `--ez` and `--ei`, are not supported. |
| `appium:automationName`, `appium:newCommandTimeout` | Not necessary. Delete them. |
| `appium:noReset`, `appium:fullReset` | `autoAppLaunch` stops the app and starts it again before each test. For clean app data, call `device.clearAppData(bundleId)` and then `device.launchApp(bundleId)`. Clearing the data stops the app. |
| The Appium server URL, or the cloud hub URL | `driver`. The default is a local device. See [Cloud providers](#cloud-providers). |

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

## Appium calls in Mobilewright

| Appium (Python) | Mobilewright |
| --- | --- |
| `driver = webdriver.Remote(url, options=...)` | The `screen` and `device` [fixtures](../test/fixtures.md). The test runner connects the device. |
| `find_element(AppiumBy.ACCESSIBILITY_ID, 'x')` on iOS | `screen.getByTestId('x')`. If the element has no identifier, use `screen.getByRole('button', { name: 'x' })` or `screen.getByLabel('x')`. Appium reads the identifier first and then the label. A SwiftUI icon button has the name of its SF Symbol as its identifier, for example `cart`. A label can also match an image that has the same label, so the role with a name is more specific. |
| `find_element(AppiumBy.ACCESSIBILITY_ID, 'x')` on Android | `screen.getByLabel('x')` (the `content-desc`) |
| `find_element(AppiumBy.ID, 'com.example.app:id/x')` on Android | `screen.getByTestId('x')` |
| `find_element(AppiumBy.XPATH, ...)` | `screen.getByRole('button', { name: 'Sign in' })`, `getByText()`, `filter()` |
| XPath `contains(@label, 'x')`, `starts-with(@label, 'x')` | A regular expression, with the role of the element: `screen.getByRole('text', { name: /x/ })`, `screen.getByRole('button', { name: /^x/ })`. A string name must match the full name. In the expression, escape the characters that have a meaning in a regular expression, such as `.`, `?` and `(`: the text `a.b` becomes `/a\.b/`. |
| XPath `following-sibling::`, `preceding-sibling::`, `parent::` | Not supported. Use a test id, or chain from a container. If there is none, add a test id to the app. The screen order is not a safe replacement, because a nested element can come between two siblings. |
| `find_element(AppiumBy.CLASS_NAME, ...)` | `screen.getByRole('textfield')` or `screen.getByType('android.widget.EditText')` |
| `IOS_PREDICATE`, `IOS_CLASS_CHAIN`, `ANDROID_UIAUTOMATOR` | A role, test id, label or text locator. Use `filter()`, `nth()` and chained locators for the other part. |
| `find_elements(...)` | `locator.all()`, `locator.count()`, `locator.nth(i)` |
| `element.click()` | `await locator.tap()` |
| `element.send_keys('text')` | `await locator.fill('text')`. `fill()` replaces the text in the field. If the Appium test adds text to a field that has text, fill the full value. For a secret, use `fill(value, { mask: true })`: the step title then shows `***`. A screenshot of a failed test can still show the field. See [Actions](./actions.md). |
| `element.clear()` | `await locator.clear()` |
| `element.text`, `element.get_attribute('label')` | `await locator.getText()`, or `await expect(locator).toHaveText('...')`. On iOS, the text of an element is its label. |
| `element.get_attribute('value')` | `await locator.getValue()`, or `await expect(locator).toHaveValue('...')` |
| `element.is_displayed()` | In `assert element.is_displayed()`: `await expect(locator).toBeVisible()`. In an `if`, or where the test expects `False`: `await locator.isVisible()`, which returns a boolean. It looks at the screen once and does not wait. To wait, pass `{ timeout }`. |
| `WebDriverWait(driver, 10).until(...)` | If the next action or `expect()` checks the same condition, delete it. See [Auto-waiting](./auto-waiting.md). If not, use an `expect()` that checks the condition, for example `await expect(locator).toHaveText('Ready')` or `toBeHidden()`. For a condition that is not on the screen, use `await expect.poll(() => ...).toBe(...)`. See [Assertions](./assertions.md). |
| `driver.implicitly_wait(...)` | Not necessary for actions and `expect()`, which wait 5 seconds by default: delete it. If the implicit wait is longer, set `use.actionTimeout` and `expect.timeout` in the config to it. `isVisible()` does not wait, so where an `if` depends on the implicit wait, pass the same time: `isVisible({ timeout: 2_000 })`. |
| `time.sleep(2)` | Find what the sleep waits for, and use an `expect()` or `expect.poll()` for that condition. To check that an element does not appear for 2 seconds, use `expect(await locator.isVisible({ timeout: 2_000 })).toBe(false)`, which looks at the screen about every 100 ms. If the element can show during the sleep and only the state after it matters, keep the sleep and use `expect(await locator.isVisible()).toBe(false)`. If the sleep is part of what the test checks for another reason, keep a wait, for example `await new Promise(r => setTimeout(r, 2_000))`. |
| `driver.activate_app(id)` | `await device.launchApp(id)` |
| `mobile: launchApp` with `arguments` or `environment` | `await device.launchApp(id, { args: { featureX: 'on' }, env: { LOG_LEVEL: 'debug' } })`. `env` is for iOS only. If the app is already running, call `device.terminateApp(id)` first. See [Launch arguments](./launch-arguments.md). |
| `driver.terminate_app(id)` | `await device.terminateApp(id)` |
| A fixture that calls `terminate_app` and `activate_app` before each test | Not necessary for the app in the config's `bundleId`: `autoAppLaunch` does this. If the fixture launches the app with arguments or environment variables, move them to `appLaunchOptions` in the config (`args`, `env`). If it needs `activity` or `locales`, keep the hook and set `autoAppLaunch: false`. If the fixture restarts a different app, or if the config sets `autoAppLaunch: false`, call `await terminateAppIfRunning(device, id)` and then `await device.launchApp(id)` in `test.beforeEach`. Launch each app only once in the hook, with the options that the suite needs, such as `{ activity }` or `{ locales }`. Import `terminateAppIfRunning` from `mobilewright`: on a real iPhone, `device.terminateApp()` fails when the app is not running. |
| `driver.background_app(3)` | There is no single call. `await screen.pressButton('HOME')`, wait 3 seconds, then `await device.launchApp(id)`. `launchApp()` does not stop an app that is running, so the app keeps its state. |
| `driver.install_app(path)`, `driver.remove_app(id)` | `await device.installApp(path)`, `await device.uninstallApp(id)` |
| `driver.get_screenshot_as_file(path)` | `await screen.screenshot({ path })` |
| A pytest hook that saves a screenshot when a test fails | Not necessary. The test runner attaches a screenshot of a failed test to the report. See [Fixtures](../test/fixtures.md). A test that uses only `device` gets no screenshot: add the `screen` fixture to it. If a CI step uploads the files of the hook, add the `html` reporter to the config and change the step to upload `mobilewright-report/`. |
| `driver.orientation = 'LANDSCAPE'` | `await device.setOrientation('landscape')` |
| `driver.set_location(lat, lon, alt)` | `await device.setGeolocation({ latitude, longitude })`. There is no altitude. See [Geolocation](./geolocation.md). |
| `driver.back()` | Android: `await screen.goBack()`. iOS: tap the back button, for example `screen.getByRole('button', { name: 'Back' })`. |
| `driver.press_keycode(...)`, `mobile: pressButton` | `await screen.pressButton('HOME')`. Other buttons: `'BACK'`, `'ENTER'`, `'POWER'`, `'VOLUME_UP'`, `'VOLUME_DOWN'`. |
| Swipe and scroll with W3C actions, `mobile: scroll` | `await locator.swipe({ direction: 'up' })`, `await locator.scrollIntoViewIfNeeded()`, `await screen.swipe('up')`, `screen.gesture()` |
| `driver.switch_to.context('WEBVIEW_...')` | `const page = await screen.getByWebView().page();` Then use `page` as a Playwright page. The app must be a debug build. See [WebViews](./webviews.md). |
| `alert.text` | `dialog.title()` and `dialog.message()`. On iOS, an alert with one text has it in the title, and the message is empty. |
| `driver.switch_to.alert.dismiss()` | `await dialog.dismiss()` |
| `driver.switch_to.alert.accept()` | For one alert: `const dialog = await screen.waitForEvent('dialog'); await dialog.accept();`. For each alert in the test: `screen.on('dialog', d => d.accept())`, which acts only while an action or `expect()` runs. See [Dialogs](./dialogs.md). |
| `driver.get('myapp://...')`, `mobile: deepLink` | `await device.openUrl('myapp://...')`. See [Deep links](./deep-links.md). |
| pytest fixtures in `conftest.py` | Mobilewright [fixtures](../test/fixtures.md) |
| `pytest -k login` | `npx mobilewright test --grep login` |
| `pytest -n 4` (pytest-xdist) | `npx mobilewright test --workers 4`. See [Parallelism](../test/parallelism.md). |
| `pytest --reruns 2` | `npx mobilewright test --retries 2`. See [Retries](../test/retries.md). |

The [Locators](./locators.md) page tells which native property each locator reads, on
iOS and on Android.

## The same test in Appium and in Mobilewright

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
  await screen.getByRole('button', { name: 'New Order' }).tap();
  await screen.getByRole('text', { name: 'Ameglian Major Cow' }).scrollIntoViewIfNeeded();
  await screen.getByRole('text', { name: 'Ameglian Major Cow' }).tap();
  await screen.getByRole('button', { name: 'Add to Order' }).tap();
  await screen.getByRole('button', { name: /^View Order/ }).tap();

  await screen.getByRole('textfield', { name: 'Coupon code' }).fill('ZAPHOD');
  await screen.getByRole('button', { name: 'Apply' }).tap();

  await expect(screen.getByRole('text', { name: 'Invalid coupon code' })).toBeVisible();
});
```

These are the differences:

- The test runner connects the device and launches the app. The test has no `driver`.
- Each action and each `expect()` waits for its element. The test has no `WebDriverWait`.
  Mobilewright waits 5 seconds by default. To keep the 10 seconds of the Appium suite,
  set `use.actionTimeout` and `expect.timeout` to `10_000` in the config. See
  [Timeouts](../test/timeouts.md).
- `scrollIntoViewIfNeeded()` replaces the `mobile: scroll` script.
- `getByRole('button', { name: 'Apply' })` replaces the XPath. It does not use the iOS element type.
- The elements in this test have no accessibility identifiers, so the test uses roles
  and names. If your app has identifiers, use `getByTestId()`.

## Cloud providers

If your Appium suite runs on a device cloud, Mobilewright can use the same cloud. The
tests do not change. In the config, the `driver` and the device selection change.

| Provider | Driver package | Page |
| --- | --- | --- |
| Mobile Next Cloud | `@mobilewright/driver-mobilenext` (included in `mobilewright`) | [Mobile Next Cloud](../cloud-providers/mobile-next-cloud.md) |
| BrowserStack | `@browserstack/mobilewright` | [BrowserStack](../cloud-providers/browserstack.md) |
| Sauce Labs | `@saucelabs/mobilewright-driver` | [Sauce Labs](../cloud-providers/saucelabs.md) |
| TestingBot | `@testingbot/mobilewright-driver` | [TestingBot](../cloud-providers/testingbot.md) |
| TestMu AI | `@testmuai/mobilewright` | [TestMu AI](../cloud-providers/testmu.md) |

## What is different, and what is not supported

Read this list before you start. It shows how much of your suite can move.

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
- [Running tests](../getting-started/running-tests.md) and [CI](../getting-started/ci.md):
  run the new suite on a local device and in a CI job.
- [Codegen](./codegen.md): record a test on a live device.
- [Mobilewright CLI for agents](../agent-cli/introduction.md): let your agent read the
  screen and find locators.
- [Best practices](./best-practices.md): build once, shard simulators, add workers for
  cloud devices.
