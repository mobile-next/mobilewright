---
name: mobilewright-write-tests
description: Use when asked to write smoke, acceptance or regression tests for an iOS or Android app, to add Mobilewright to a project (also one without a package.json, such as a native Xcode or Gradle app), to turn a flow explored with Mobile MCP into repeatable tests, or to run Mobilewright tests in GitHub Actions.
---

# Write Mobilewright tests

Follow the steps in order. Every command and API name below matches the `mobilewright` version that ships this skill.

## 1. When to use this skill

Use it when the user wants a flow turned into repeatable Mobilewright tests, optionally running in CI. The flow is one you explored on a device with Mobile MCP, or one the user describes.

The outcome:

- tests that match the project's existing conventions,
- tests that pass three runs in a row on a local device,
- a GitHub Actions workflow, only if the repository uses GitHub Actions,
- a final message to the user (section 10).

## 2. Detect the project state

Check the repository with your own file tools before writing anything.

1. **Existing Mobilewright suite.** Look for `mobilewright.config.ts`, `.js`, `.mts`, `.mjs`, `.cts` or `.cjs`, and for test files that import from `@mobilewright/test` or `mobilewright`. If you find either, go to section 4.
2. **Other UI test frameworks.** Look for:
   - XCUITest: `*UITests` targets or directories,
   - Espresso: `androidTest/` directories,
   - Maestro: a `.maestro/` directory or Maestro `*.yaml` flows,
   - Detox: `.detoxrc*`,
   - Appium: `wdio.conf.*` or `appium` in dependencies.

   Leave them untouched. Add Mobilewright next to them. Don't convert, move or delete any existing test.
3. **Nothing found.** This is a greenfield project. Go to section 3.

Choose where the tests live:

- If `package.json` exists at the repository root, use the root.
- If not (a native-only Xcode, Gradle or Flutter repository), create `mobile-tests/` with its own `package.json`, and run every command below from `mobile-tests/`. Use that name, not `tests/`: the folder is a Node.js project of its own, and `tests/` often exists already for something else.
- In a monorepo, use the package that owns the app. If more than one package could own it, ask the user.

## 3. Greenfield setup

### Node.js

Mobilewright needs Node.js 22.12 or newer. Check before you install anything:

```bash
node --version
```

If `node` is missing or older, stop and ask the user to install a current Node.js, from nodejs.org or with the version manager they already use (nvm, fnm, Volta, Homebrew). Don't install Node.js or switch its version yourself, and don't add a version manager to the project.

### A repository without `package.json`

Create the test project in `mobile-tests/`. Run this from the repository root, as one command, so that nothing runs if `mobile-tests/` can't be created:

```bash
mkdir mobile-tests && cd mobile-tests &&
  npm init -y &&
  npm pkg set private=true --json &&
  npm pkg set scripts.test="mobilewright test" &&
  npm i -D mobilewright @mobilewright/test &&
  npx mobilewright init
```

If `mobile-tests/` already exists, don't run it. Read what the folder holds: a Mobilewright project goes to section 4, and anything else is the user's call, so ask them.

`private` keeps the folder from being published to npm by mistake, and the `test` script replaces the failing placeholder that `npm init -y` writes. No `tsconfig.json` is needed, and `"type"` can stay as `npm init` set it: Mobilewright runs `.ts` tests that use `import` either way.

Add `mobile-tests/.gitignore`:

```text title="mobile-tests/.gitignore"
node_modules/
/test-results/
/playwright-report/
/mobilewright-report/
```

Keep `package-lock.json`: CI installs from it. Then go to "Set the config".

### A repository with `package.json`

Use the package manager the lockfile names: `package-lock.json` is npm, `pnpm-lock.yaml` is pnpm, `yarn.lock` is yarn, `bun.lock` or `bun.lockb` is bun. With npm:

```bash
npm i -D mobilewright @mobilewright/test
npx mobilewright init
```

Install both packages. Tests import from `@mobilewright/test`, and installing `mobilewright` alone doesn't bring it in.

`npx mobilewright init` writes `mobilewright.config.ts` and `example.test.ts`. It skips any file that already exists. Don't use `npm init mobilewright` or `create-mobilewright`: they are interactive and overwrite the config.

### Set the config

In both cases, set `platform` and `bundleId` in `mobilewright.config.ts`:

- iOS: `PRODUCT_BUNDLE_IDENTIFIER` in the Xcode project, or `CFBundleIdentifier` in `Info.plist`.
- Android: `applicationId` in `build.gradle` or `build.gradle.kts`.
- Or call `mobile_get_foreground_app` while the app is open on the device.

```ts title="mobilewright.config.ts"
import { defineConfig } from 'mobilewright';

export default defineConfig({
  platform: 'ios',
  bundleId: 'com.example.app',
  deviceName: /iPhone/,
  timeout: 30_000,
});
```

When the real tests exist, delete `example.test.ts`, but only if `npx mobilewright init` created it in this setup: it prints `created  example.test.ts`. An older file of that name is the user's.

## 4. Adapt to the existing suite

Before writing a test, read the config and two or three existing tests. Match what they do:

- directory and file naming (`.test.ts` or `.spec.ts`),
- fixtures, helpers and page objects; reuse them instead of writing new ones,
- `test.describe` structure,
- assertion style,
- config `projects` (platforms, devices).

Never restructure, rename or "clean up" existing tests.

## 5. Explore, then write

Walk the flow on the device with Mobile MCP first. Read each screen with `mobile_list_elements_on_screen`, not with screenshots.

### Without a local device

Without a local simulator, emulator or device (on Linux, or a Mac without Xcode), you can explore on a Mobile Next Cloud device instead. It uploads the app and uses the user's paid device minutes, so ask the user first, and name the app file you would upload.

It needs the `mobilenext` command line ([install](https://github.com/mobile-next/mobilenext-cli#install): `curl -fsSL https://mobilenext.ai/install.sh | sh`), and the user logged in with `mobilenext auth login`, which they approve in a browser. The command line uses that login. `MOBILENEXT_API_KEY` is only for Mobilewright test runs (section 8).

```bash
mobilenext device allocate --platform android --app <path to .apk> --launch
mobilenext device allocate --platform ios --app <path to .ipa> --launch
```

Keep the `id` that `allocate` prints, and pass `--device <id>` to every command after it. Read the screen with `mobilenext device snapshot --device <id>`. Its lines show an element's identifier after `#`, for example `@e7 [Button] "Add" #add-button`: pass `add-button` to `getByTestId`. When you finish, and also if anything fails, release it: `mobilenext device release --device <id>`.

### Write the test

Map each element to a locator, in this order:

| Element has | Locator |
| --- | --- |
| an identifier (`id=` in text output, `identifier` in JSON) | `screen.getByTestId('<identifier>')` |
| visible text or a label | `screen.getByText('<text>')` or `screen.getByLabel('<label>')` |
| text that isn't unique on the screen | `screen.getByRole('button', { name: '<text>' })` |

`getByTestId` matches the iOS accessibility identifier and the Android resource-id. For Android, pass the part after `:id/`. `getByText` and `getByLabel` match exactly; pass `{ exact: false }` for a substring match. Roles include `button`, `textfield`, `text`, `switch`, `checkbox`, `tab`, `link`, `header`, `list` and `listitem`.

Never use coordinates. Never use Mobile MCP `ref` values; they last only for the current session.

If an element the test needs has no identifier and no stable text, don't write a brittle locator. Tell the user which element needs an accessibility identifier.

How to structure the tests is your call. Use the user's words ("smoke", "acceptance", "regression") and the project's conventions. There is no required directory layout. A test for a known bug has its own rules, below.

Assert on what the user sees, not on implementation details:

```ts title="login.test.ts"
import { test, expect } from '@mobilewright/test';

test('signs in with email', async ({ screen }) => {
  await screen.getByTestId('email').fill(process.env.TEST_USER_EMAIL!);
  await screen.getByTestId('password').fill(process.env.TEST_USER_PASSWORD!, { mask: true });
  await screen.getByRole('button', { name: 'Sign in' }).tap();
  await expect(screen.getByText('Welcome back')).toBeVisible();
});
```

Locator actions: `tap()`, `doubleTap()`, `longPress()`, `fill(text)`, `fill(secret, { mask: true })`, `clear()`, `check()`, `uncheck()`, `swipe({ direction })`, `scrollIntoViewIfNeeded()`. Assertions: `toBeVisible()`, `toBeHidden()`, `toBeEnabled()`, `toHaveText()`, `toContainText()`, `toHaveValue()`.

### Keep tests readable

A test should read like the steps a person takes in the app, top to bottom, so that someone new to the project understands it without looking anything up:

```ts title="checkout.test.ts"
import { test, expect } from '@mobilewright/test';

test('checkout shows the order total', async ({ screen }) => {
  await screen.getByText('Coffee').tap();
  await screen.getByRole('button', { name: 'Add to cart' }).tap();
  await screen.getByText('Croissant').tap();
  await screen.getByRole('button', { name: 'Add to cart' }).tap();

  await screen.getByRole('button', { name: 'View cart' }).tap();
  await screen.getByRole('button', { name: 'Check out' }).tap();

  await expect(screen.getByText('Order total: $7.50')).toBeVisible();
});
```

- Write every step inline. Don't write helper functions or page objects to save a few lines: a reader would have to look each one up, and repeating a `tap()` in several tests is fine. Reuse the helpers an existing suite already has (section 4).
- Don't wait with `sleep` or `setTimeout`, and don't raise a timeout to make a test pass. Actions wait for their element, and `expect` retries until it passes. When the app needs time, assert what shows it is ready, such as `await expect(screen.getByText('Order placed')).toBeVisible()`.
- End with one assertion of the exact thing the user should see. Don't accept several possible screens with `.or()`, and don't add `.first()` to hide a locator that matches more than one element. If you don't know what the app should show, find out on the device or in the app's source, and assert that.
- Group the steps with blank lines. Use `test.step()` only when the user wants named steps in the report.

### Tests for known bugs

When the user wants a test for a bug you found, or that they reported, the test asserts the behavior the app should have, so it fails until the bug is fixed:

```ts title="checkout.test.ts"
test('closing the order confirmation returns to the menu', { tag: '@regression' }, async ({ screen }) => {
  await screen.getByText('Coffee').tap();
  await screen.getByRole('button', { name: 'Add to cart' }).tap();
  await screen.getByRole('button', { name: 'View cart' }).tap();
  await screen.getByRole('button', { name: 'Check out' }).tap();
  await screen.getByRole('button', { name: 'Close' }).tap();

  // Fails: the app crashes to the home screen.
  // Seen 2026-12-17 on a Pixel 9, Android 16, app 2.4.0 (112):
  // java.lang.IndexOutOfBoundsException: index: 0, size: 0
  // https://app.mobilenext.ai/dashboard/sessions/<session id>
  await expect(screen.getByText('Menu')).toBeVisible();
});
```

- Name the test after the behavior the app should have, not after the bug, its number or its severity.
- Tag it `@regression`. `npx mobilewright test --grep @regression` runs only these tests.
- Above the assertion that fails, write a comment that says what happens instead, and where it was seen: the date, the device model, the OS version and the app version. Add the evidence: a line from the log or the path of a screenshot, and the link to the session when the device was a Mobile Next Cloud device. Leave out tokens and personal data.
- Don't change the assertion to make the test pass. Remove the comment once the bug is fixed and the test passes.

## 6. App state

Tests assume each device starts the run with no app data. In CI on Mobile Next Cloud this holds: every run gets a cleaned device, and the app is installed from `installApps`. On a local device it doesn't hold: the device you explored with keeps the app's data, so the user must prepare it (section 8). Don't call `app.clearData()` or `device.clearAppData()`, and don't uninstall or reinstall the app yourself.

Known limitation: Mobilewright reuses a device for several tests in a run and installs the app only once. Only the first test on each device starts with no app data, and only if the device started the run without it. A first-launch flow (onboarding, permission prompts, a first-run tutorial) is reliable only as the first test a device runs. Decide how to structure the tests around this. If the tests cover a first-launch flow, tell the user about the limitation in your final message.

## 7. Secrets and logins

- Read credentials from `process.env` in tests or in the config. Never hardcode them, and never write them into any file.
- Log in through the UI, as the user would. There is no stored-session mechanism.
- Fill every password, token or other secret with `fill(value, { mask: true })`. Without `mask`, the typed text appears in the test report and in the results uploaded to Mobile Next. `mask` needs a Mobilewright release after 0.0.70; if the project has an older one, tell the user to upgrade.
- Use a dedicated test account, never a real person's. `mask` hides the text only in step titles: a screenshot or view tree saved on failure still shows whatever the field displays.
- Keep a list of every environment variable the tests read. The final message needs it.

## 8. Verify locally

Run each new test file three times in a row, on the local device you explored with:

```bash
npx mobilewright test login.test.ts
npx mobilewright test login.test.ts
npx mobilewright test login.test.ts
```

All three runs must pass. A test that passes only sometimes isn't done.

If you explored on a Mobile Next Cloud device (section 5), verify there instead. Add the cloud driver to the config now, the way section 9 shows, with `installApps` pointing at the app file, whether or not you add CI. Run each file three times with the user's login, which the command line passes without printing it:

```bash
MOBILENEXT_API_KEY="$(mobilenext auth token)" npx mobilewright test login.test.ts --project android
```

Each run allocates a device and uses paid minutes, which the user agreed to in section 5. With more than one project, run one `--project` at a time: Mobilewright keeps a device until its run ends, and on a plan with one device at a time the next project waits for it until it times out.

A first-launch test (section 6) needs a device without app data on every run, and you must not clear it yourself. Before each of its three runs, ask the user to delete the app from the device and install it again without opening it, and wait until they confirm. The local config has no `installApps`, so Mobilewright launches the installed app and fails if it is missing. Run first-launch test files on their own, not together with other test files.

If a test fails because the app behaves wrongly, don't change the assertion to match the app. Report it to the user as a probable bug, with the step, the expected result and the actual result. If the user wants a test for it, write it as section 5's tests for known bugs.

Never commit or push. Leave the changes in the working tree for the user.

## 9. CI

**Only if `.github/workflows/` contains at least one workflow file.** If `.github/` exists without workflows, ask the user whether to add one. If there is no `.github/`, give the user the run command, `npx mobilewright test`, and stop. Don't write GitLab, Bitrise or CircleCI config.

If a workflow already runs `mobilewright`, extend it. Otherwise create `.github/workflows/mobilewright.yml`.

CI devices come from Mobile Next Cloud. Install the driver:

```bash
npm i -D @mobilewright/driver-mobilenext
```

Switch to it in the config only when `MOBILENEXT_API_KEY` is set, so local runs don't change:

```ts title="mobilewright.config.ts"
import { defineConfig, type MobilewrightConfig } from 'mobilewright';
import { MobileNextDriver } from '@mobilewright/driver-mobilenext';

const config: MobilewrightConfig = {
  platform: 'ios',
  bundleId: 'com.example.app',
  deviceName: /iPhone/,
  viewTree: 'on-failure',
};

if (process.env.MOBILENEXT_API_KEY) {
  config.driver = new MobileNextDriver();
  config.deviceType = 'real';
  config.installApps = ['./build/app.ipa'];
  config.reporter = [['list'], ['html']];
}

export default defineConfig(config);
```

The app comes from the repository's existing build: a workflow job, a Fastlane lane, a script or a Gradle task. Real iOS devices need an `.ipa`. Android needs an `.apk`. Point `installApps` at the file that build produces. If you can't find a build, ask the user for the artifact path. Never invent signing, certificate or provisioning steps.

Use two jobs: build the app, then test on `ubuntu-latest`. Pin action major versions:

```yaml title=".github/workflows/mobilewright.yml"
name: Mobilewright Tests
on:
  push:
    branches: [main]
  pull_request:
    branches: [main]

permissions:
  contents: read

jobs:
  build:
    # Pull requests from forks and Dependabot get no secrets, so there is no device to test on.
    if: github.event_name != 'pull_request' || (github.event.pull_request.head.repo.full_name == github.repository && github.actor != 'dependabot[bot]')
    runs-on: macos-latest
    steps:
      - uses: actions/checkout@v4
      - run: ./scripts/build-app.sh  # the repository's existing build; produces build/app.ipa
      - uses: actions/upload-artifact@v4
        with:
          name: app
          path: build/

  test:
    needs: build
    if: github.event_name != 'pull_request' || (github.event.pull_request.head.repo.full_name == github.repository && github.actor != 'dependabot[bot]')
    runs-on: ubuntu-latest
    timeout-minutes: 30
    env:
      MOBILENEXT_API_KEY: ${{ secrets.MOBILENEXT_API_KEY }}
    steps:
      - uses: actions/checkout@v4
      - uses: actions/download-artifact@v4
        with:
          name: app
          path: build/
      - uses: actions/setup-node@v4
        with:
          node-version: 24
      - run: npm ci
      - run: npx mobilewright test
      - uses: actions/upload-artifact@v4
        if: ${{ !cancelled() }}
        with:
          name: mobilewright-report
          path: |
            mobilewright-report/
            test-results/
          retention-days: 30
```

Adjust it to the project:

- Install with the package manager the lockfile names, as in section 3:

  | Lockfile | Setup step | Install command |
  | --- | --- | --- |
  | `package-lock.json` | `actions/setup-node@v4` | `npm ci` |
  | `pnpm-lock.yaml` | `pnpm/action-setup@v4`, then `actions/setup-node@v4` | `pnpm install --frozen-lockfile` |
  | `yarn.lock` | `actions/setup-node@v4` | `yarn install --immutable` (Yarn 2+) or `yarn install --frozen-lockfile` (Yarn 1) |
  | `bun.lock` or `bun.lockb` | `oven-sh/setup-bun@v2` | `bun install --frozen-lockfile` |

  Run the tests with the same manager: `pnpm exec mobilewright test`, `yarn mobilewright test` or `bunx mobilewright test`.
- Replace the build step with the repository's real build. If a workflow already builds the app, reuse its artifact instead of building again.
- Tests in `mobile-tests/`: set `defaults.run.working-directory: mobile-tests` on the test job. Paths in the config resolve from the config's directory, so `installApps` becomes `'../build/app.ipa'`, and the report paths to upload become `mobile-tests/mobilewright-report/` and `mobile-tests/test-results/`.
- Add every login variable from section 7 to the test job's `env`, from `secrets`.
- Don't turn on video recording. Failure screenshots are always captured.

There is no emulator fallback. The workflow requires `MOBILENEXT_API_KEY`. GitHub doesn't pass secrets to pull requests from forks or from Dependabot, so keep the `if:` on both jobs, or on the test job when you reuse an existing build: it skips the tests on those pull requests instead of failing them. Tell the user to create an API key at mobilenext.ai and add it as a repository secret named `MOBILENEXT_API_KEY`.

Set reporters in the config, never with `--reporter` on the command line. The command-line flag replaces every configured reporter, including the one that uploads results to Mobile Next.

## 10. Final message to the user

End with this checklist:

- files created and modified,
- how to run the tests locally (`npx mobilewright test`),
- secrets to add to the repository: `MOBILENEXT_API_KEY` and every login variable,
- the first-launch limitation from section 6, if the tests cover a first-launch flow,
- probable app bugs you found, each with the step, the expected result and the actual result,
- elements that need an accessibility identifier.

## 11. Common mistakes

| Mistake | Do instead |
| --- | --- |
| Tapping coordinates, or using a Mobile MCP `ref` | `getByTestId`, then `getByText` / `getByLabel`, then `getByRole` (section 5) |
| Changing an assertion until the test passes | Report a probable app bug (section 8) |
| `sleep`, `setTimeout` or a longer timeout to wait for the app | Assert what shows the app is ready (section 5) |
| Helper functions or page objects in a new suite | Write every step inline (section 5) |
| `.or()` to accept several screens, or `.first()` to hide an ambiguous locator | One assertion of the exact thing the user should see (section 5) |
| A test for a bug named after the bug, its number or its severity | Name it after the expected behavior, tag it `@regression` and say where the bug was seen (section 5) |
| Calling `app.clearData()` or `clearAppData()`, uninstalling or reinstalling the app | Ask the user to delete the app and install it again (section 8) |
| Hardcoding a password, or writing it to `.env` | Read it from `process.env` (section 7) |
| `fill(password)` without `mask` | `fill(password, { mask: true })` (section 7) |
| `npx mobilewright test --reporter ...` in CI | Set `reporter` in the config; the flag drops the Mobile Next upload |
| `npm ci` in a pnpm, Yarn or Bun repository | The lockfile's install command (section 9) |
| `npm init mobilewright` or `create-mobilewright` | The setup in section 3 |
| Allocating a cloud device without asking, or not releasing it | Ask first, and release it even when exploring fails (section 5) |
| Installing Node.js, or switching its version | Ask the user (section 3) |
| Tests in `tests/` of a repository without `package.json` | A separate `mobile-tests/` project (section 2) |
| Removing the `if:` from the CI jobs | Keep it; fork and Dependabot pull requests get no secrets |
| Committing or pushing | Leave changes in the working tree |
