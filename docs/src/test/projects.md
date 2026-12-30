---
title: Projects
description: Use Mobilewright projects to run one test suite on iOS and Android from a single config, run one project with --project, and override options.
sidebar:
  order: 4
---

A **project** is a named group of tests that share the same configuration. The most common use-case is running your test suite on both iOS and Android from a single config file.

## iOS and Android in one config

Define a `projects` array in `mobilewright.config.ts`. Each project sets its own `platform` and app path under `use`:

```typescript
import { defineConfig } from 'mobilewright';

export default defineConfig({
  testDir: '.',
  timeout: 120_000,
  bundleId: 'com.example.myapp',
  workers: 2,
  projects: [
    {
      name: 'ios',
      use: {
        platform: 'ios',
        installApps: 'ios/MyApp.zip',
      },
    },
    {
      name: 'android',
      use: {
        platform: 'android',
        installApps: 'android/MyApp.apk',
      },
    },
  ],
});
```

Running `npx mobilewright test` will execute all tests twice — once for each project. With `workers: 2`, both platforms run in parallel if two devices are available.

## Run a single project

Use the `--project` flag to target one platform:

```bash
npx mobilewright test --project=android
```

## Per-project overrides

The `use` block inside each project accepts the same options as the top-level config. Project-level values override the top-level defaults for that project only.

| Option | Description |
|--------|-------------|
| `platform` | `'ios'` or `'android'` |
| `bundleId` | App bundle identifier |
| `installApps` | Paths of the app files to install before tests run. On a local device: a `.zip` of the `.app` for an iOS simulator, an `.ipa` for a real iPhone or iPad, an `.apk` for Android. See [the file type that your device accepts](../getting-started/intro.md#use-the-file-type-that-your-device-accepts) |
| `deviceId` | Exact device ID to pin this project to (local drivers only) |
| `deviceName` | Regex to match a specific device |
| `deviceType` | `'simulator'`, `'emulator'` or `'real'` |
| `osVersion` | OS version constraint, e.g. `'17'`, `'26.0'` or `'>=17 <19'` |

A common pattern is to share `bundleId` and `timeout` at the top level, and only specify `platform` and `installApps` per project:

```typescript
export default defineConfig({
  bundleId: 'com.example.myapp',
  timeout: 120_000,
  projects: [
    {
      name: 'ios',
      use: {
        platform: 'ios',
        installApps: 'ios/MyApp.zip',
      },
    },
    {
      name: 'android',
      use: {
        platform: 'android',
        installApps: 'android/MyApp.apk',
      },
    },
  ],
});
```
