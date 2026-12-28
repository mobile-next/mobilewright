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
- A booted simulator or emulator, or a device connected over USB. Mobilewright does not start one for you. [Start a device](#start-a-device) shows the commands.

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
mobilewright doctor  v1.5.0
────────────────────────────────────────────────────────────

  System
    ✓  macOS  macOS 27.2.1  [Apple Silicon (arm64)]
    ✓  Git  2.49.0
    ✓  Node.js  v24.24.0
    ✓  npm  12.2.3
    ✓  mobilecli  mobilecli version 1.0.30
    ✓  mobilecli devices  2 online devices
       Pixel 7 Pro (Pixel_7_Pro) — agent: not needed on Android
       iPhone 17 (A1B2C3D4-E5F6-4A7B-8C9D-0E1F2A3B4C5D) — agent: unknown

  iOS
    ✓  Xcode  27.3 (27C47)
    ✓  Xcode Command Line Tools  /Applications/Xcode.app/Contents/Developer
    ✓  iOS Simulators  38 available, 1 booted
       iPhone 17 (A1B2C3D4-E5F6-4A7B-8C9D-0E1F2A3B4C5D)

  Android
    ✓  Java (JDK)  11.0.6
    ✓  JAVA_HOME  /Library/Java/JavaVirtualMachines/jdk-11.0.6.jdk/Contents/Home
    ✓  ANDROID_HOME  /Users/you/Library/Android/sdk
    ✓  ADB (Android Debug Bridge)  1.0.41
    ✓  ADB Devices  1 device connected
       ["emulator-5554"]
    ✓  Android Emulator  37.3.10.0
    ✓  Android SDK Platforms  API 37 (latest)  [3 platforms installed]
    ✓  Android Build Tools  36.0.0 (latest)  [4 versions installed]

────────────────────────────────────────────────────────────
  Summary  17 ok
  ✓ Ready for mobile development!
```

Every failing check comes with the commands that resolve it. See [Troubleshooting](../guides/troubleshooting.md) for the full breakdown and for `--json` output.

## Start a device

Start one device before you run a test. When no device is running, `mobilewright doctor` shows a warning on the `mobilecli devices` line. The commands in this section are for macOS. On Windows, follow [Setting up on Windows](./windows.md).

### Boot an iOS simulator

List the simulators that are installed:

```bash
xcrun simctl list devices available
```

Boot one of them by name:

```bash
xcrun simctl boot "iPhone 17"
```

`simctl boot` starts the simulator without a window. If the name appears under more than one iOS version, use the identifier in place of the name. The identifier is the first value in parentheses on each line of the list.

### Start an Android emulator

List your Android virtual devices:

```bash
$ANDROID_HOME/emulator/emulator -list-avds
```

Start one of them by name:

```bash
$ANDROID_HOME/emulator/emulator -avd Pixel_7_Pro
```

The `emulator` command keeps running until you close the emulator, so use a second terminal for the next steps. If the list is empty, create a virtual device in the **Device Manager** of Android Studio.

### Connect a real device

- **Android:** Turn on USB debugging on the phone. Connect the phone with a USB cable. Run `adb devices`. The phone must show the state `device`.
- **iOS:** Connect the iPhone with a USB cable. Tap **Trust** on the iPhone. A real iPhone needs more setup than a simulator, so use a simulator for your first run.

### Check that Mobilewright sees the device

List the devices that Mobilewright can use:

```bash
npx mobilewright devices
```

```
ID                                      Name                     Platform  Type        State
-------------------------------------------------------------------------------------------------
Pixel_7_Pro                             Pixel 7 Pro              android   emulator    online
A1B2C3D4-E5F6-4A7B-8C9D-0E1F2A3B4C5D    iPhone 17                ios       simulator   online
```

The device is ready when its state is `online`. The first boot of an emulator can take more than a minute. If the device is missing from the list, wait, then run the command again.

## Installing Mobilewright

Scaffold a new project:

```bash
npm init mobilewright@latest
```

This asks three questions — TypeScript or JavaScript, the directory to put tests in (default `tests`), and the bundle ID of the app under test — then writes the project files and runs `npm install` for you. If it finds an Xcode or Gradle project nearby it pre-fills the bundle ID.

To add Mobilewright to a project that already has a `package.json`, install it directly instead:

```bash
npm install --save-dev mobilewright @mobilewright/test
```

## Directory layout

After scaffolding, your project looks like this:

```
mobilewright.config.ts
package.json
package-lock.json
tests/
  example.spec.ts
```

The generated `mobilewright.config.ts` sets the target platform, app bundle ID, and device. `platform` is required — tests fail to start without it:

```typescript
import { defineConfig } from 'mobilewright';

export default defineConfig({
  platform: 'ios',
  bundleId: 'com.example.myapp',
  deviceName: /iPhone/,
  timeout: 30_000,
});
```

And `tests/example.spec.ts` contains a starter test:

```typescript
import { test, expect } from '@mobilewright/test';

test('app launches and shows home screen', async ({ screen, device }) => {
  await expect(screen.getByText('Welcome')).toBeVisible();
});
```

This test asserts on the text `Welcome`, which almost certainly is not on your app's first screen — change it to something your app actually shows before running it.

## Choosing a device and installing your app

Edit `bundleId` to your app's bundle identifier and `deviceName` to match the device you want. Add `installApps` to install a build before the test runs:

```typescript
import { defineConfig } from 'mobilewright';

export default defineConfig({
  platform: 'ios',
  bundleId: 'com.example.myapp',
  deviceName: /iPhone 16/,
  installApps: './builds/myapp.ipa',
  timeout: 30_000,
});
```

`installApps` takes a path to an `.ipa` or `.apk` and installs it on the device before launching. If your app is already installed, leave it out and set `bundleId` only. [Configuration](../test/configuration.md) documents every option.

## Running tests

Run the example test:

```bash
npx mobilewright test
```

![Running tests](../images/running-tests.png)

## HTML test reports

Run tests with the HTML reporter:

```bash
npx mobilewright test --reporter html
```

After the test run, open the report:

```bash
npx mobilewright show-report
```

This starts a local server at `localhost:9323` with an interactive report where you can filter results, inspect errors, and view screenshots.

![HTML test report](../images/html-report.png)

## What's next

- [Setting up on Windows](./windows.md) — Node, Android SDK and hardware acceleration on Windows 11.
- [Writing Tests](./writing-tests.md) — locators, actions and assertions.
- [Running Tests](./running-tests.md) — filtering, reporters and exit codes.
- [Configuration](../test/configuration.md) — every config option.
- [Inspector](../guides/inspector.md) — explore a live screen and find locators.
- [Setting up CI](./ci.md) — run the suite on every push.
