---
title: Setting up a real iPhone
description: "Run Mobilewright tests on a real iPhone from a Mac: turn on Developer Mode, install the device agent with your development provisioning profile, and set the config."
---

# Setting up a real iPhone

Mobilewright controls an iPhone through a device agent, a small app that runs on the iPhone. On a simulator, Mobilewright installs the device agent for you. A real iPhone runs only the apps that are signed for it, so you install the device agent yourself, with your own development provisioning profile. Android devices do not need a device agent.

This page covers a Mac. To run on real iPhones without signing anything, use a [cloud provider](../cloud-providers/index.md).

## Before you start

You need these items:

- A Mac that passes the iOS checks of `npx mobilewright doctor`. See [Installation](./intro.md).
- An Apple Developer Program membership.
- An Apple Development certificate in the keychain of your Mac, together with its private key.
- A USB cable for the iPhone.

## 1. Connect the iPhone

1. Connect the iPhone to the Mac over USB.
2. Unlock the iPhone. When the iPhone asks **Trust This Computer?**, tap **Trust**.
3. On the iPhone, open **Settings > Privacy & Security > Developer Mode**. Turn on **Developer Mode**. The iPhone restarts. After the restart, confirm that you want Developer Mode on.
4. List the devices:

   ```bash
   npx mobilewright devices
   ```

   ```
   ID                                      Name                     Platform  Type        State
   -------------------------------------------------------------------------------------------------
   00008101-000A1B2C3D4E5F60               iPhone                   ios       real        online
   ```

Copy the ID of the iPhone. The next steps call it `<device-id>`.

Mobilewright skips a locked or untrusted iPhone. If the iPhone is not in the list, unlock the iPhone. Then check that you tapped **Trust**.

## 2. Get a development provisioning profile

A provisioning profile is a `.mobileprovision` file from Apple. It says which certificate may sign an app, and which devices may run that app. The device agent needs a profile that meets all four conditions:

- The profile is a development profile. Apple calls the type **iOS App Development**. Mobilewright refuses a distribution or ad hoc profile.
- The profile includes your iPhone.
- The profile includes an Apple Development certificate that is in your keychain with its private key.
- The App ID of the profile is a wildcard (`TEAMID.*`), or it ends with `com.mobilenext.devicekit-iosUITests.xctrunner`.

A wildcard profile needs the fewest steps. Create one at [developer.apple.com/account](https://developer.apple.com/account), under **Certificates, Identifiers & Profiles**:

1. Under **Identifiers**, register an App ID of the type **Wildcard**, with the bundle ID `*`.
2. Under **Devices**, register the iPhone. The UDID that Apple asks for is the `<device-id>` from step 1.
3. Under **Profiles**, create a profile of the type **iOS App Development**. Select the wildcard App ID, your certificate, and the iPhone.
4. Download the `.mobileprovision` file.

A profile with an explicit App ID also works, if the bundle ID ends with `com.mobilenext.devicekit-iosUITests.xctrunner`. An example is `com.example.com.mobilenext.devicekit-iosUITests.xctrunner`. Mobilewright then renames the device agent to the bundle ID of the profile.

To use a profile that Xcode created, look in `~/Library/Developer/Xcode/UserData/Provisioning Profiles/` and in `~/Library/MobileDevice/Provisioning Profiles/`.

## 3. Install the device agent

Run `npx mobilewright install` with the ID of the iPhone and the path of the profile:

```bash
npx mobilewright install --device <device-id> --provisioning-profile /path/to/profile.mobileprovision
```

The command downloads the device agent from GitHub, signs it with the certificate from your keychain, and installs it on the iPhone. When the command finishes, its JSON output contains the message `Agent installed successfully`.

Install the device agent again in these cases:

- After you update Mobilewright. A new release can need a newer device agent. Run the same command, and it replaces the old device agent.
- After the profile expires. Download a new profile, then run the same command with `--force`. Without `--force`, the command stops with the message `Agent is already installed`.

[Command Line](../test/cli.md#install-the-device-agent) lists every flag.

## 4. Check the device agent

`npx mobilewright doctor` prints the status of the device agent next to each online iOS device:

```bash
npx mobilewright doctor --category system
```

```
    ✓  mobilecli devices  1 online device
       iPhone (00008101-000A1B2C3D4E5F60) — agent: com.mobilenext.devicekit-iosUITests.xctrunner v0.0.38
```

`agent: unknown` or `agent: not installed` means that the device agent is not on the iPhone. Repeat step 3. With an explicit App ID, the bundle ID in the `agent:` line is the one from your profile.

## 5. Point the config at the iPhone

Set `deviceType: 'real'` in `mobilewright.config.ts`, so that Mobilewright does not pick a booted simulator:

```typescript
import { defineConfig } from 'mobilewright';

export default defineConfig({
  platform: 'ios',
  deviceType: 'real',
  bundleId: 'com.example.myapp',
  installApps: './builds/myapp.ipa',
});
```

On a real iPhone, `installApps` takes an `.ipa` file. Mobilewright installs the file as it is and does not sign it. Build the `.ipa` with a development or ad hoc profile that includes the iPhone. If your app is already on the iPhone, leave `installApps` out.

With more than one iPhone connected, use `deviceId` or `deviceName` to choose one. See [Configuration](../test/configuration.md#device-and-app).

Run the tests:

```bash
npx mobilewright test
```

## Common errors

### `agent not installed`

A test fails with this message:

```
agent not installed, run `npx mobilewright install --device <device-id>` to get started
```

The device agent is not on the iPhone. The command in the message has no `--provisioning-profile` flag, and a real iPhone needs that flag. Use the command in [3. Install the device agent](#3-install-the-device-agent).

### `--provisioning-profile is required for real iOS devices`

You ran `npx mobilewright install` without a profile. Add `--provisioning-profile` with the path of the profile from [2. Get a development provisioning profile](#2-get-a-development-provisioning-profile).

### `failed to decode profile`

Mobilewright cannot read the profile. Check the path. Then check that the file is the `.mobileprovision` file that you downloaded.

### `provisioning profile "..." is not a development profile`

The profile is a distribution or ad hoc profile. Create a profile of the type **iOS App Development**.

### `profile bundle ID "..." must end with "com.mobilenext.devicekit-iosUITests.xctrunner"`

The profile belongs to the App ID of another app, for example your own app. Use a wildcard profile, or an App ID that ends with the suffix in the message.

### `provisioning profile "..." has no signing certificate that can be used`

The message lists each certificate of the profile with the reason: expired, revoked, or not in the keychain. Do one of these:

- If the certificate is valid but on another Mac, export it there as a `.p12` file with its private key. Then import the file into your keychain.
- If the certificate is expired or revoked, create a profile with your current certificate and download it.

### `ApplicationVerificationFailed`

The iPhone refused the signed device agent. One cause is a profile that does not include this iPhone. Mobilewright does not check the device list of the profile before the install.

1. Add the iPhone to the profile at developer.apple.com.
2. Download the profile again.
3. Repeat [3. Install the device agent](#3-install-the-device-agent).

### `Developer Mode is off on this device`

Turn on Developer Mode as in [1. Connect the iPhone](#1-connect-the-iphone).

For other problems, run the tests with `DEBUG=mw:*`. See [Debug logging](../guides/troubleshooting.md#debug-logging).
