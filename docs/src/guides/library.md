---
title: Library
description: "Use the mobilewright package in a Node.js script without the test runner: launch an iOS or Android device, act on the screen, take a screenshot, and close the device."
---

# Library

Mobilewright Library is the `mobilewright` package used from your own Node.js script, without Mobilewright Test. Use it for work that is not a test. For example, take screenshots for an app store page, set up an account before a manual session, or check a build after a deploy.

A script uses the same `screen`, locator, and `expect` APIs as a test. The script connects to the device and closes the connection. In a test, the fixtures do both.

## Install

Mobilewright Library has the same [requirements](../getting-started/intro.md#requirements) as Mobilewright Test.

In a directory that has a `package.json`, run:

```bash
npm install mobilewright
```

## Write a script

The example uses [Milliways](https://github.com/mobile-next/Milliways), our sample app, on an iOS simulator. Download `Milliways-simulator.zip` from the [latest Milliways release](https://github.com/mobile-next/Milliways/releases/latest) into the directory that has your `package.json`. To use your own app, replace the bundle ID, the build, and the locators.

Save this script as `order.mjs`:

```javascript
import { ios, expect } from 'mobilewright';

const device = await ios.launch({
  bundleId: 'com.mobilenext.Milliways',
  installApps: './Milliways-simulator.zip',
});

try {
  const screen = device.screen;
  await screen.getByLabel('New Order').tap();
  await screen.getByText('Green Salad').tap();
  await screen.getByLabel('Add to Order').tap();
  await screen.getByText('View Order').tap();
  await expect(screen.getByText('Total')).toBeVisible();
  await screen.screenshot({ path: 'order.png' });
  console.log('Saved order.png');
} finally {
  await device.close();
}
```

The script has four parts:

- `ios.launch()` finds an online iOS device, connects to it, installs the build, and starts the app. If the app is already open, `launch()` stops it first. The call returns a `Device`.
- `device.screen` is the same `screen` that a test gets as a fixture. See [Locators](./locators.md), [Actions](./actions.md), and [Assertions](./assertions.md).
- `expect` comes from `mobilewright`, not from `@mobilewright/test`.
- `device.close()` closes the connection to the device. Call `close()` in a `finally` block, so that the script also closes the connection when a step fails.

## Run the script

```bash
node order.mjs
```

```
Saved order.png
```

A failed action or `expect()` throws an error. Node.js prints the error and exits with code 1.

## Launch options

`ios.launch()` and `android.launch()` take the same options. All of them are optional.

| Option | Type | Description |
| --- | --- | --- |
| `bundleId` | `string` | The bundle ID (iOS) or package name (Android) of the app to start. Without it, `launch()` connects to the device and starts no app. |
| `installApps` | `string \| string[]` | Builds to install before the app starts. A relative path resolves against the directory you run `node` in. |
| `autoAppLaunch` | `boolean` | Set it to `false` to connect and install without starting the app. Default: `true`. |
| `deviceId` | `string` | The ID of the device to use. |
| `deviceName` | `RegExp` | A pattern that the device name must match, such as `/iPhone 17/`. |
| `animations` | `'on' \| 'off'` | Whether system animations are on or off. Without it, `launch()` leaves the device setting unchanged. |
| `actionTimeout` | `number` | How long an action such as `tap()` waits for its element, in milliseconds. Default: 5000. |
| `expectTimeout` | `number` | How long an `expect()` assertion retries, in milliseconds. Default: 5000. |
| `appLaunchTimeout` | `number` | How long `launch()` waits for the app to reach the foreground, in milliseconds. Default: 20000. |
| `installTimeout` | `number` | How long each install can take, in milliseconds. Default: no limit of its own. An install is one request to the mobilecli server, so `timeout` also limits it. |
| `timeout` | `number` | The limit for the connection to the mobilecli server, and for each request to it, in milliseconds. Default: 30000. |
| `url` | `string` | The WebSocket URL of a mobilecli server. Default: `ws://localhost:12000/ws`. |
| `autoStart` | `boolean` | Start a local mobilecli server when none is running. Default: `true`. |
| `driver` | `MobilewrightDriver` | A driver for a [cloud provider](../cloud-providers/index.md). With a driver, `launch()` ignores `url` and `autoStart`. |

The file type of a build in `installApps` depends on the device:

| Device | File |
| --- | --- |
| iOS simulator | A `.zip` of the `.app` bundle |
| Real iPhone or iPad | An `.ipa` |
| Android emulator or device | An `.apk` |

A script does not read `mobilewright.config.ts`. Pass the options you need to `launch()`.

## Choose a device

Without `deviceId` or `deviceName`, `launch()` uses the first online device of the platform. To list the devices of a platform, call `ios.devices()` or `android.devices()`:

```javascript
import { ios } from 'mobilewright';

console.log(await ios.devices());
```

```
[
  {
    id: 'FE11E108-0A82-481D-A0C3-0357F1533C82',
    name: 'iPhone 17',
    platform: 'ios',
    type: 'simulator',
    state: 'online',
    model: 'com.apple.CoreSimulator.SimDeviceType.iPhone-17',
    osVersion: '27.3'
  }
]
```

The list can include a device that is offline. `launch()` uses only a device whose `state` is `online`. Pass the `id` of a device as `deviceId`, or a pattern for its `name` as `deviceName`:

```javascript
const device = await ios.launch({
  bundleId: 'com.mobilenext.Milliways',
  deviceName: /iPhone 17/,
});
```

`npx mobilewright devices` prints the devices of both platforms in a terminal.

## Use Android

Import `android` in place of `ios`. The options and the rest of the script stay the same:

```javascript
import { android, expect } from 'mobilewright';

const device = await android.launch({
  bundleId: 'com.mobilenext.Milliways',
  installApps: './Milliways.apk',
});
```

## What a script does not get from Mobilewright Test

Mobilewright Test adds the following to Mobilewright Library. A script that needs one of them does the work in its own code:

- The `screen` and `device` fixtures. A script calls `launch()` and `close()`.
- A config file. A script passes its options to `launch()`.
- A fresh app for each test. `launch()` starts the app once.
- A screenshot when a test fails.
- Retries.
- Parallel workers.
- Reports.

To get them, write the flow as a test. See [Writing Tests](../getting-started/writing-tests.md).
