---
slug: /
sidebar_position: 1
title: Installation
description: Install Mobilewright, check your iOS or Android toolchain with mobilewright doctor, scaffold a project, set your app and device, and run your first test.
---

# Installation

## Introduction

Mobilewright is an end-to-end testing framework for mobile applications. It provides a TypeScript API for automating iOS and Android devices, with built-in auto-waiting, assertions, and test reporting.

- **Cross-platform** — iOS and Android, simulators, emulators and real devices
- **Auto-waiting** — No manual waits or sleeps
- **TypeScript-first** — Full type safety and autocompletion
- **Agent-ready** — Built for AI agent integration

## Requirements

Mobilewright drives real simulators, emulators and devices, so it needs a working mobile toolchain on your machine before the first test can run.

**Everywhere**

- Node.js 22.12 or newer.
- A booted simulator or emulator, or a device connected over USB. Mobilewright does not start one for you.

**For iOS**

- macOS 13 or newer.
- Xcode, plus the Xcode Command Line Tools.

**For Android**

- A JDK, version 11 or newer.
- The Android SDK, with `ANDROID_HOME` set and `adb` on your `PATH`.
- Works on macOS and Windows 11. On Windows, follow [Setting up on Windows](./windows.md). On Linux, run Android tests through the [Docker image](../guides/docker.md).

You do not need to install [mobilecli](https://github.com/mobile-next/mobilecli) — it ships with the `mobilewright` package as a per-platform binary.

### Check your setup

`mobilewright doctor` verifies all of the above and tells you how to fix whatever is missing. Run it before anything else:

```bash
npx mobilewright doctor
```

```
mobilewright doctor  v0.0.1
────────────────────────────────────────────────────────────

  System
    ✓  macOS  macOS 15.7.4  [Apple Silicon (arm64)]
    ✓  Git  2.50.1 (Apple Git-155)
    ✓  Node.js  v22.19.0
    ✓  npm  10.9.3
    ✓  mobilecli  mobilecli version 0.3.66
    ✓  mobilecli devices  2 online devices
       iPhone (00008030-000E1D892340802E)
       iPhone 17 Pro (6A557392-1480-4355-9EBC-B1D12A0F665D)

  iOS
    ✓  Xcode  26.0.1 (17A400)
    ✓  Xcode Command Line Tools  /Applications/Xcode.app/Contents/Developer
    ✓  iOS Simulators  62 available, 2 booted

  Android
    ✓  Java (JDK)  21.0.10
    ✓  JAVA_HOME  /Library/Java/JavaVirtualMachines/temurin-21.jdk/Contents/Home
    ✓  ANDROID_HOME  /Users/john/Library/Android/sdk
    ✓  ADB (Android Debug Bridge)  1.0.41
    ✓  ADB Devices  0 devices connected
    ✓  Android Emulator  36.1.9.0
    ✓  Android SDK Platforms  API 35 (latest)  [4 platforms installed]
    ✓  Android Build Tools  35.0.0 (latest)  [3 versions installed]

────────────────────────────────────────────────────────────
  Summary  17 ok
  ✓ Ready for mobile development!
```

Every failing check comes with the commands that resolve it. See [Troubleshooting](../guides/troubleshooting.md) for the full breakdown and for `--json` output.

## Installing Mobilewright

Scaffold a new project in an empty directory, or in the root directory of your app:

```bash
npm init mobilewright@latest
```

The first time, npm asks whether to install the `create-mobilewright` package. Answer `y`. The scaffold then asks four questions, one at a time:

```
? Do you want to use TypeScript or JavaScript? › - Use arrow-keys. Return to submit.
❯   TypeScript
    JavaScript
? Which platform do you want to test? › - Use arrow-keys. Return to submit.
❯   iOS
    Android
? What is the app bundle ID to test? (leave empty to skip) ›
? Directory name for test files? › tests
```

The bundle ID is the bundle identifier of your iOS app or the package name of your Android app. The scaffold looks for an Xcode project, an `app/build.gradle` or `app/build.gradle.kts` file, and an Expo `app.json` file. It looks in the current directory and in the `ios` and `android` subdirectories. If the scaffold finds a bundle ID, it pre-fills the answer.

After the last answer, the scaffold installs `mobilewright` and `@mobilewright/test` with `npm install` and writes the project files. A TypeScript project also gets `typescript` and `@types/node`. The scaffold then prints the commands that you can run next:

```
Success! Created mobilewright project.

From this directory, you can run:
  npx mobilewright test
    Runs your tests. Needs a booted simulator/emulator or a connected device.
  npx mobilewright test --list
    Lists the tests without running them.
  npx mobilewright doctor
    Checks your setup.

Visit https://mobilewright.dev for more information.
```

To add Mobilewright to a project that already has a `package.json`, install it directly instead:

```bash
npm install --save-dev mobilewright @mobilewright/test
```

## Directory layout

After scaffolding, a TypeScript project looks like this:

```
.gitignore
mobilewright.config.ts
node_modules/
package.json
package-lock.json
tsconfig.json
tests/
  example.spec.ts
```

A JavaScript project has `mobilewright.config.js` and `tests/example.spec.js`, and no `tsconfig.json`.

The generated `mobilewright.config.ts` sets the test directory, the target platform, the app bundle ID, and the HTML reporter. `platform` is required — tests fail to start without it:

```typescript
import { defineConfig } from 'mobilewright';

export default defineConfig({
  testDir: "./tests",
  platform: "ios",
  bundleId: "com.example.myapp",
  reporter: [['html', { open: 'never' }]],
});
```

If you left the bundle ID empty, the config has no `bundleId` line. Mobilewright then does not launch an app, and the test runs against the screen that the device shows at that moment. To launch your app before each test, add the `bundleId` line to the config.

And `tests/example.spec.ts` contains a starter test:

```typescript
// this is a skeleton test for mobilewright (see https://github.com/mobile-next/mobilewright/blob/main/README.md)
// for documentation see: https://mobilewright.dev/docs/
// for agent skill see: https://github.com/mobile-next/mobilewright-skill
import { test, expect } from '@mobilewright/test';

test('app launches and shows home screen', async ({ screen }) => {
  await expect(screen.getByText('Welcome')).toBeVisible();
});
```

This test asserts on the text `Welcome`, which almost certainly is not on your app's first screen — change it to something your app actually shows before running it.

## Try it without your own app

If you have no app to test, use [Milliways](https://github.com/mobile-next/Milliways). Milliways is the Mobilewright demo app: a restaurant menu where you build an order. It runs on iOS and Android, and its bundle ID is `com.mobilenext.Milliways` on both platforms.

1. Run `npm init mobilewright@latest`. When the scaffold asks for the bundle ID, enter `com.mobilenext.Milliways`.

2. Download the build for your platform into the project directory.

   For an iOS simulator:

   ```bash
   curl -L -O https://github.com/mobile-next/Milliways/releases/latest/download/Milliways-simulator.zip
   ```

   For an Android emulator or an Android device:

   ```bash
   curl -L -O https://github.com/mobile-next/Milliways/releases/latest/download/Milliways.apk
   ```

3. Set `installApps` in `mobilewright.config.ts`. Mobilewright then installs the app before the tests start. On iOS, also set `deviceType` to `'simulator'`, because the `.zip` build runs on simulators only:

   ```typescript
   import { defineConfig } from 'mobilewright';

   export default defineConfig({
     testDir: './tests',
     platform: 'ios',
     bundleId: 'com.mobilenext.Milliways',
     deviceType: 'simulator',
     installApps: './Milliways-simulator.zip',
     reporter: [['html', { open: 'never' }]],
   });
   ```

   On Android, set `installApps: './Milliways.apk'` and leave out `deviceType`.

4. Change the text in `tests/example.spec.ts`. The generated test looks for the text `Welcome`, and `getByText()` matches the whole text of an element. The Milliways home screen says "Welcome to Milliways":

   ```typescript
   await expect(screen.getByText('Welcome to Milliways')).toBeVisible();
   ```

5. Boot a simulator or an emulator, or connect an Android device. Then run the test:

   ```bash
   npx mobilewright test
   ```

   The test passes, and the output ends with this line:

   ```
     1 passed (20.3s)
   ```

The [mobilewright-examples](https://github.com/mobile-next/mobilewright-examples) repository has more projects that are ready to run, for Milliways and for other apps.

## Choosing a device and installing your app

Set `bundleId` to your app's bundle identifier. To choose a device, add `deviceName` and `deviceType`. To install a build before the test runs, add `installApps`. This example adds the three options to the generated config, and installs a simulator build on an iPhone simulator:

```typescript
import { defineConfig } from 'mobilewright';

export default defineConfig({
  testDir: "./tests",
  platform: "ios",
  bundleId: "com.example.myapp",
  deviceName: /iPhone 17/,
  deviceType: "simulator",
  installApps: "./builds/MyApp.zip",
  reporter: [['html', { open: 'never' }]],
});
```

`installApps` takes one path or an array of paths. Mobilewright installs each file on the device before the app launches. A relative path starts from the directory of the config file. If your app is already installed, leave `installApps` out and set only `bundleId`. [Configuration](../test/configuration.md) documents every option.

### Use the file type that your device accepts

On a local device, the file type depends on the device:

| Device | File |
| --- | --- |
| iOS simulator | A `.zip` file that contains the `.app` bundle |
| Real iPhone or iPad | An `.ipa` file |
| Android emulator or real device | An `.apk` file |

Any other file type fails before the install starts. For example, an `.ipa` file on a simulator fails with an error that says `requires a .zip of the .app bundle`. An `.app` directory also fails, so put the directory in a `.zip` file first. A local device needs a file on your machine: a URL fails with `App file not found`.

Cloud providers have their own rules. Some providers also accept a URL or the ID of an uploaded file. Read the page for your provider under [Cloud Providers](../cloud-providers/index.md).

### Build your app for an iOS simulator

Run these commands in the directory of your Xcode project. Replace `MyApp` with the name of your scheme. If the name of the `.app` bundle is different, use that name in the `zip` command:

```bash
xcodebuild -scheme MyApp -configuration Debug \
  -destination 'generic/platform=iOS Simulator' \
  -derivedDataPath build build
cd build/Build/Products/Debug-iphonesimulator
zip -r MyApp.zip MyApp.app
```

If your app builds from a workspace, add `-workspace MyApp.xcworkspace` to the `xcodebuild` command.

The commands write `build/Build/Products/Debug-iphonesimulator/MyApp.zip` in the directory of your Xcode project. Set `installApps` to the path of this file.

### Build your app for Android

Run this command in the directory of your Android project:

```bash
./gradlew assembleDebug
```

If the app module is named `app`, Gradle writes the file to `app/build/outputs/apk/debug/app-debug.apk`. Set `platform: 'android'`, and set `installApps` to the path of the `.apk` file.

## Running tests

Run the example test:

```bash
npx mobilewright test
```

During the run, one line shows the current step. When the test passes, the terminal shows this result:

```
Running 1 test using 1 worker
  1 passed (20.7s)

To open last HTML report run:

  npx playwright show-report mobilewright-report
```

To list the tests without running them, run `npx mobilewright test --list`.

## HTML test reports

The generated config already sets the HTML reporter, so each test run writes a report to the `mobilewright-report` directory. If you wrote the config yourself, run `npx mobilewright test --reporter html` to get the report. After the test run, open the report:

```bash
npx mobilewright show-report
```

This starts a local server at `localhost:9323` with an interactive report where you can filter results, inspect errors, and view screenshots. The `npx playwright show-report mobilewright-report` command from the test output opens the same report.

![HTML test report](../images/html-report.png)

## What's next

- [Setting up on Windows](./windows.md) — Node, Android SDK and hardware acceleration on Windows 11.
- [Writing Tests](./writing-tests.md) — locators, actions and assertions.
- [Running Tests](./running-tests.md) — filtering, reporters and exit codes.
- [Configuration](../test/configuration.md) — every config option.
- [Inspector](../guides/inspector.md) — explore a live screen and find locators.
- [Setting up CI](./ci.md) — run the suite on every push.
- [Write tests with a coding agent](../guides/coding-agents.md) — install the plugin that teaches Claude Code, Codex or Cursor to write Mobilewright tests.
