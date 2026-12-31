---
name: mobilewright-migrate-from-appium
description: Use when asked to migrate, convert or port an Appium test suite (Python, Java, JavaScript or C#) to Mobilewright, to add Mobilewright next to an existing Appium suite, to run a converted suite on a cloud provider or in CI next to Appium, or to delete an Appium suite that already has a Mobilewright version.
---

# Migrate from Appium to Mobilewright

Every command and API name below matches the `mobilewright` version that ships this skill. The examples use Appium with Python (`Appium-Python-Client` and `pytest`). Apply the same mapping to Java, JavaScript and C# suites.

## 1. When to use this skill

The migration goes one test suite at a time, and Appium keeps running until the last suite is converted. The migration has five stages:

| Stage | The user asks to | Section |
| --- | --- | --- |
| Set up | add Mobilewright to a repository that has an Appium suite | 3 |
| Convert | migrate one Appium suite | 4 to 6 |
| Cloud | run the Mobilewright suite on the cloud provider the Appium suite uses | 7 |
| CI | run the Mobilewright suite in CI next to Appium | 8 |
| Delete | remove an Appium suite that has a stable Mobilewright version | 9 |

Do only the stage the user asked for, then stop and report (section 11). If the user asks to convert a suite and `mobilewright/mobilewright.config.ts` doesn't exist, do the set-up stage first. If the user asks to migrate everything, convert one small suite, report, and ask before the next one.

Mobilewright tests are TypeScript or JavaScript. There is no Python, Java or C# API, so the migration also changes the language of the tests.

## 2. Rules for every stage

- Don't change or delete Appium files. The only exceptions are the delete stage (section 9) and the one upload step in section 8.
- If a command or test fails three times for the same reason, stop and show the user the error.
- Never make a test pass by removing an assertion, changing the app or deleting a project.
- Never write credentials into a file. Read them from the environment variables the Appium suite already uses.
- Never commit or push. Leave the changes in the working tree.

## 3. Set up: add Mobilewright next to Appium

1. Make a directory `mobilewright/` at the root of the repository. Run every later command from it.
2. Install without prompts. Don't use `npm init mobilewright`: it asks questions and needs a terminal.

   ```bash
   npm init -y
   npm pkg set name=<repository-name>-mobilewright-tests
   npm pkg set scripts.test="mobilewright test"
   npm install --save-dev mobilewright @mobilewright/test
   ```

   Write `mobilewright/.gitignore` with `node_modules/`, `test-results/`, `mobilewright-report/` and `.mobilewright-cli/`.
3. Find the Appium capabilities. Look in `conftest.py`, in capability files and in the CI configuration.
4. Write `mobilewright/mobilewright.config.ts` from them, with one project for each platform the Appium suite tests:

   | Appium capability | Mobilewright |
   | --- | --- |
   | `platformName` | `platform: 'ios'` or `platform: 'android'` |
   | `appium:deviceName` | `deviceName: /iPhone 16/` (a regular expression). `/iPhone 16/` also matches "iPhone 16 Pro". For the exact name on a local device, use `/^iPhone 16$/`. A cloud provider can read the expression as plain text, so don't use `^` and `$` there. |
   | `appium:udid` | `deviceId` (local devices only) |
   | `appium:platformVersion` | `osVersion: '17'` or a range such as `'>=17 <19'` |
   | `appium:app` | `installApps: './builds/app.apk'`. Relative paths start from the directory of the config file. |
   | `appium:bundleId`, `appium:appPackage` | `bundleId` |
   | `appium:appActivity` | Set `autoAppLaunch: false`. In `test.beforeEach`, call `device.launchApp(bundleId, { activity: '.MainActivity' })`. |
   | `appium:language`, `appium:locale` | Set `autoAppLaunch: false`. In `test.beforeEach`, call `device.launchApp(bundleId, { locales: ['fr-FR'] })`. |
   | `appium:processArguments` (iOS) | `appLaunchOptions: { args: { featureX: 'on' }, env: { LOG_LEVEL: 'debug' } }`. The pair `'-featureX', 'on'` becomes one key and value, without the `-`. A flag with no value, such as `--uitesting`, has no equivalent: tell the user. |
   | `appium:optionalIntentArguments` (Android) | `appLaunchOptions: { args: { featureX: 'on' } }` for `--es featureX on`. All values are sent as strings. Typed extras such as `--ez` and `--ei` have no equivalent: tell the user. |
   | `appium:automationName`, `appium:newCommandTimeout` | Not needed. Leave them out. |
   | `appium:noReset`, `appium:fullReset` | `autoAppLaunch` stops the app and starts it again before each test. For clean app data, call `device.clearAppData(bundleId)` and then `device.launchApp(bundleId)`. Clearing the data stops the app. |
   | The Appium server URL, or the cloud hub URL | `driver`. The default is a local device (section 7). |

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

   If the Appium suite reads a device name, an OS version or an app path from an environment variable, read the same variable in the config.

   Mobilewright installs an iOS simulator build only from a `.zip` file. If the build is a `.app` directory, zip it first: `ditto -c -k --keepParent MyApp.app MyApp.zip`. A real iPhone needs an `.ipa`. If the app is already on the device, leave out `installApps` and keep `bundleId`.
5. Write one test, `mobilewright/tests/smoke.spec.ts`. It launches the app and expects one element of the first screen to be visible.
6. Run `npx mobilewright test --project=<name>` for each project that has a device online. Mobilewright doesn't start a device. If none is online, run `npx mobilewright doctor` and ask the user to boot one.

## 4. Convert one suite

1. Write the new tests in `mobilewright/tests/<name>.spec.ts`. Keep the test names.
2. Translate each Appium call with the table in section 5, and each wait with section 6.
3. Prefer `getByTestId()` and `getByRole()` with a name over `getByText()`. Mobilewright has no XPath: replace each XPath with a role, test id, label or text locator.
4. Don't guess a locator. Launch the app and read the screen with `mobilewright-cli snapshot`. The snapshot shows the role, the name and the test id of each element. If `mobilewright-cli` isn't installed, install it in `mobilewright/` with `npm install --no-save @mobilewright/cli` and run it with `npx mobilewright-cli`.
5. Move page objects and pytest fixtures to TypeScript classes or Mobilewright fixtures. Don't add helpers that the tests don't use.
6. Fill passwords and other secrets with `fill(value, { mask: true })`. The mask hides the value only in the step title: a screenshot of a failed test can still show the field. List the tests that type a secret into a field that displays it.
7. Run `npx mobilewright test --project=<name> tests/<name>.spec.ts` for each project that has a device online.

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

The test runner connects the device and launches the app, so the test has no `driver` and no set-up code.

## 5. Appium calls in Mobilewright

| Appium (Python) | Mobilewright |
| --- | --- |
| `driver = webdriver.Remote(url, options=...)` | The `screen` and `device` fixtures. |
| `find_element(AppiumBy.ACCESSIBILITY_ID, 'x')` on iOS | `screen.getByTestId('x')`. If the element has no identifier, `screen.getByRole('button', { name: 'x' })` or `screen.getByLabel('x')`. Appium reads the identifier first and then the label, so the Appium code doesn't show which one `'x'` is: read the snapshot. A SwiftUI icon button has the name of its SF Symbol as its identifier, for example `cart`. A label can also match an image that has the same label, so prefer the role with a name. |
| `find_element(AppiumBy.ACCESSIBILITY_ID, 'x')` on Android | `screen.getByLabel('x')` (the `content-desc`) |
| `find_element(AppiumBy.ID, 'com.example.app:id/x')` on Android | `screen.getByTestId('x')` |
| `find_element(AppiumBy.XPATH, ...)` | `screen.getByRole('button', { name: 'Sign in' })`, `getByText()`, `filter()` |
| XPath `contains(@label, 'x')`, `starts-with(@label, 'x')` | A regular expression, with the role of the element: `screen.getByRole('text', { name: /x/ })`, `screen.getByRole('button', { name: /^x/ })`. A string name must match the full name. In the expression, escape the characters that have a meaning in a regular expression, such as `.`, `?` and `(`: the text `a.b` becomes `/a\.b/`. |
| XPath `following-sibling::`, `preceding-sibling::`, `parent::` | No equivalent. First look for a test id, or a container to chain from. If there is none, ask the user to add a test id. Don't use the screen order as a replacement: a nested element can come between two siblings, and then the test checks the wrong element. |
| `find_element(AppiumBy.CLASS_NAME, ...)` | `screen.getByRole('textfield')` or `screen.getByType('android.widget.EditText')` |
| `IOS_PREDICATE`, `IOS_CLASS_CHAIN`, `ANDROID_UIAUTOMATOR` | A role, test id, label or text locator, narrowed with `filter()`, `nth()` and chained locators. |
| `find_elements(...)` | `locator.all()`, `locator.count()`, `locator.nth(i)` |
| `element.click()` | `await locator.tap()`. It doesn't scroll: call `scrollIntoViewIfNeeded()` first for an element that is off the screen. |
| `element.send_keys('text')` | `await locator.fill('text')`. `fill()` replaces the text in the field. If the Appium test appends to a field that has text, fill the full value. |
| `element.clear()` | `await locator.clear()` |
| `element.text`, `element.get_attribute('label')` | `await locator.getText()`, or `await expect(locator).toHaveText('...')`. On iOS, the text of an element is its label. |
| `element.get_attribute('value')` | `await locator.getValue()`, or `await expect(locator).toHaveValue('...')` |
| `element.is_displayed()` | In `assert element.is_displayed()`: `await expect(locator).toBeVisible()`. In an `if`, or where the test expects `False`: `await locator.isVisible()`, which returns a boolean. It looks at the screen once and doesn't wait: to wait, pass `{ timeout }`. |
| `WebDriverWait(driver, 10).until(...)` | Delete it, or replace it with an `expect()` on the condition (section 6). |
| `time.sleep(2)` | An `expect()` or `expect.poll()` on what the sleep waits for (section 6). |
| `driver.implicitly_wait(...)` | Delete it. Actions and `expect()` wait, 5 seconds by default. If the implicit wait is longer, set `use.actionTimeout` and `expect.timeout` in the config to it. `isVisible()` doesn't wait: where an `if` depends on the implicit wait, pass the same time, such as `isVisible({ timeout: 2_000 })` for `implicitly_wait(2)`. |
| `driver.activate_app(id)` | `await device.launchApp(id)` |
| `mobile: launchApp` with `arguments` or `environment` | `await device.launchApp(id, { args: { featureX: 'on' }, env: { LOG_LEVEL: 'debug' } })`. `env` is for iOS only. If the app is already running, call `device.terminateApp(id)` first. |
| `driver.terminate_app(id)` | `await device.terminateApp(id)` |
| A fixture that calls `terminate_app` and `activate_app` before each test | Delete it if it restarts the app in the config's `bundleId`: `autoAppLaunch` does this. If it launches the app with arguments or environment variables, first move them to `appLaunchOptions` in the config (`args`, `env`). If it needs `activity` or `locales`, keep it as a hook and set `autoAppLaunch: false`. Keep it as a `test.beforeEach` if it restarts a different app, or if the config sets `autoAppLaunch: false`: `await terminateAppIfRunning(device, id)`, then `await device.launchApp(id)`. Launch each app only once in the hook, with the options that the suite needs, such as `{ activity }` or `{ locales }` (section 3). Import `terminateAppIfRunning` from `mobilewright`: on a real iPhone, `device.terminateApp()` fails when the app isn't running. |
| `driver.background_app(3)` | No single call. `await screen.pressButton('HOME')`, wait 3 seconds, then `await device.launchApp(id)`. `launchApp()` doesn't stop an app that is running, so the app keeps its state. |
| `driver.install_app(path)`, `driver.remove_app(id)` | `await device.installApp(path)`, `await device.uninstallApp(id)` |
| `driver.get_screenshot_as_file(path)` | `await screen.screenshot({ path })` |
| A pytest hook that saves a screenshot when a test fails | Delete it. The test runner attaches a screenshot of a failed test to the report (`screenshot: 'only-on-failure'` is the default). A test that uses only `device` gets no screenshot: add the `screen` fixture to it. If something else reads the files of the hook, such as a CI upload step, add the `html` reporter to the config and change that step to read `mobilewright-report/`, or save the screenshot to the same path in a `test.afterEach`. |
| `driver.orientation = 'LANDSCAPE'` | `await device.setOrientation('landscape')` |
| `driver.set_location(lat, lon, alt)` | `await device.setGeolocation({ latitude, longitude })`. There is no altitude. |
| `driver.back()` | Android: `await screen.goBack()`. iOS: tap the back button, for example `screen.getByRole('button', { name: 'Back' })`. |
| `driver.press_keycode(...)`, `mobile: pressButton` | `await screen.pressButton('HOME')`. Other buttons: `'BACK'`, `'ENTER'`, `'POWER'`, `'VOLUME_UP'`, `'VOLUME_DOWN'`. |
| Swipe and scroll with W3C actions, `mobile: scroll` | `await locator.swipe({ direction: 'up' })`, `await locator.scrollIntoViewIfNeeded()`, `await screen.swipe('up')`, `screen.gesture()` |
| `driver.switch_to.context('WEBVIEW_...')` | `const page = await screen.getByWebView().page();` Then use `page` as a Playwright page. The app must be a debug build. |
| `alert.text` | `dialog.title()` and `dialog.message()`. On iOS, an alert with one text has it in the title, and the message is empty. |
| `driver.switch_to.alert.dismiss()` | `await dialog.dismiss()` |
| `driver.switch_to.alert.accept()` | One alert: `const dialog = await screen.waitForEvent('dialog'); await dialog.accept();`. Every alert in the test: `screen.on('dialog', d => d.accept())`, which acts only while an action or `expect()` runs. |
| `driver.get('myapp://...')`, `mobile: deepLink` | `await device.openUrl('myapp://...')` |
| pytest fixtures in `conftest.py` | Mobilewright fixtures |
| `pytest -k login` | `npx mobilewright test --grep login` |
| `pytest -n 4` (pytest-xdist) | `npx mobilewright test --workers 4` |
| `pytest --reruns 2` | `npx mobilewright test --retries 2` |

For a call that isn't in the table, read the page for that subject from `https://mobilewright.dev/docs/llms.txt`.

## 6. Waits and sleeps

An action waits until its element is visible, enabled and stable. An `expect()` waits for its own condition. For each `WebDriverWait` and each `time.sleep()`, find the condition it waits for:

- The next action or `expect()` checks the same condition: delete the wait.
- It doesn't: replace the wait with an `expect()` on that condition. A wait until a spinner goes away becomes `await expect(spinner).toBeHidden()`.
- The condition isn't on the screen: `await expect.poll(() => ...).toBe(...)`.
- The test checks that an element doesn't appear during a time, for example with a short wait that it expects to fail, such as `assert not is_visible(locator, timeout=2)`: use `expect(await locator.isVisible({ timeout: 2_000 })).toBe(false)`. It looks for the element about every 100 ms during the full 2 seconds. `toBeHidden()` alone passes at once, and a sleep before it misses an element that appears and goes away.
- The test sleeps and then checks once that an element isn't there, and the element can show during the sleep, such as a spinner: the check above would fail. If the element must show first, wait for it with `toBeVisible()`, then use `toBeHidden()`. If not, keep the sleep and check once after it: `expect(await locator.isVisible()).toBe(false)`.
- The sleep is part of what the test checks for another reason, such as the time that the app stays in the background: keep it as `await new Promise(r => setTimeout(r, 2_000))` and tell the user.

Actions and `expect()` stop after 5 seconds by default. If most Appium waits use one duration, set `use.actionTimeout` and `expect.timeout` in the config to it. If one wait is longer, pass `{ timeout }` to that action or `expect()`. `expect.poll()` stops after 5 seconds, and `expect.timeout` doesn't change it: pass `{ timeout }` to `expect.poll()`. Keep the test `timeout` longer than the full test, with all its waits, can take.

## 7. Cloud: run on a cloud provider

The tests don't change. In the config, the `driver` and the device selection change.

| Provider | Driver package | Docs page |
| --- | --- | --- |
| Mobile Next Cloud | `@mobilewright/driver-mobilenext` (included in `mobilewright`) | `cloud-providers/mobile-next-cloud.md` |
| BrowserStack | `@browserstack/mobilewright` | `cloud-providers/browserstack.md` |
| Sauce Labs | `@saucelabs/mobilewright-driver` | `cloud-providers/saucelabs.md` |
| TestingBot | `@testingbot/mobilewright-driver` | `cloud-providers/testingbot.md` |
| TestMu AI | `@testmuai/mobilewright` | `cloud-providers/testmu.md` |

1. Read the provider's page under `https://mobilewright.dev/docs/`. Install the driver package if the page says to.
2. Keep the local device as the default. Use the provider's driver only when the environment variable `PROVIDER` names it.
3. Take the credentials from the environment variables the Appium suite uses for that provider, if the driver accepts them.
4. Match `platform`, `deviceName` and `osVersion` to the Appium capabilities for that provider.
5. Run one test file with `PROVIDER=<provider>`. Show the output and the link to the session on the provider's dashboard.

## 8. CI: run both suites

Add a separate CI job for the Mobilewright suite, in the CI system the Appium job uses. Don't combine the two in one job: when a job fails, the user must see which framework failed.

- Don't change how the Appium job builds or tests the app.
- Use the same app build as the Appium job, and don't build the app twice. If a job uploads the build as an artifact, download it. If the Appium job builds the app without uploading it, add one upload step to that job, after the build and before the Appium tests, and change nothing else in it. If you can't get the build, stop and tell the user.
- The Mobilewright job must also run when the Appium tests fail.
- Run `npm ci` and `npx mobilewright test` in `mobilewright/`. Set `reporter: [['list'], ['html']]` in the config, not `--reporter` on the command line: the flag replaces every configured reporter.
- Upload `mobilewright/mobilewright-report/` and `mobilewright/test-results/` as an artifact, also when tests fail.
- Use the same devices or the same cloud provider as the Appium job.

## 9. Delete: remove the Appium version of a suite

Do this only when the user says the Mobilewright version is stable.

1. List each Appium test in the suite next to its Mobilewright test. If an Appium test has no Mobilewright test, stop and tell the user.
2. Check that each Mobilewright test in the list ran and passed in CI, on each platform the Appium test runs on. A skipped test doesn't count. If one didn't run and pass, stop and tell the user.
3. Delete the Appium suite.
4. Delete Appium page objects, fixtures and helpers that no other Appium test uses. Search for each fixture by name: pytest passes fixtures by parameter name, so a fixture in use can have no import.
5. Run the Mobilewright suite. If Appium can run on this machine, run the remaining Appium suites. If it can't, say so.

After the last suite, the user can remove the Appium job from CI and the Appium dependencies. Do that only when asked.

## 10. What Mobilewright doesn't support

- **XPath, predicate strings, class chains and UiAutomator selectors.** Use role, test id, label, text, placeholder and type locators.
- **Some properties.** XCUITest doesn't expose `accessibilityHint` or `accessibilityTraits`. Android doesn't expose `tooltipText` or `stateDescription`. On iOS, an element of type `Other` is found only when it has an `accessibilityIdentifier`.
- **Screenshot comparison.** There is no `toHaveScreenshot()`.
- **Saved login state.** Log in with a fixture or a debug deep link.
- **`clearAppData` on real iOS devices.**
- **`execute_script('mobile: ...')`.** Find the `device` or `screen` method that does the same work. If there is none, leave that test in Appium and tell the user.

## 11. Final message to the user

End each stage with:

- files created, modified and deleted,
- the output of each test run,
- each Appium capability or call that has no equivalent, and what you did with it,
- each test you couldn't make pass, with the error,
- tests that type a secret into a field that displays it,
- after a conversion, if the Appium suite can run on this machine: the run time of the Appium suite and of the Mobilewright suite on the same device. If it can't, say so,
- after a delete: the list of matched tests from section 9.
