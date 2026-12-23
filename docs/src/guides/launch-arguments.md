---
sidebar_position: 12
title: Launch Arguments and Environment
---

# Launch Arguments and Environment

Debug builds often read feature flags, a server address or a "skip onboarding" switch at launch. Pass them with `args` and `env`, and the app starts in the state the test needs.

```typescript
await device.launchApp('com.example.app', {
  args: { featureX: 'on', apiBaseUrl: 'https://staging.example.com' },
  env: { LOG_LEVEL: 'debug' },
});
```

`args` is a set of keys and string values, so the same test runs on both platforms. `env` is for iOS only.

| | `args: { featureX: 'on' }` | `env: { LOG_LEVEL: 'debug' }` |
| --- | --- | --- |
| iOS simulator and real device | Launch arguments `-featureX on` | Environment variable of the app process |
| Android | String intent extra `featureX` = `on` | Ignored |

Android has no environment for an app launch, so `env` is ignored there. One config can carry `env` for iOS and still run on Android.

## Reading the values in the app

On iOS a launch argument `-featureX on` lands in `UserDefaults`, and the environment is in `ProcessInfo`:

```swift
let featureX = UserDefaults.standard.string(forKey: "featureX")        // "on"
let logLevel = ProcessInfo.processInfo.environment["LOG_LEVEL"]       // "debug"
```

On Android the value is a string extra on the intent that started the launcher activity:

```kotlin
val featureX = intent.getStringExtra("featureX") // "on"
```

A key must not be empty or contain `=`. Values are always strings.

## For every launch

Set `launchOptions` under `use` in `mobilewright.config.ts`. It applies to the launch before each test and to every `device.launchApp()`.

```typescript
import { defineConfig } from 'mobilewright';

export default defineConfig({
  bundleId: 'com.example.app',
  use: {
    launchOptions: {
      args: { featureX: 'on', apiBaseUrl: 'https://staging.example.com' },
      env: { LOG_LEVEL: 'debug' },
    },
  },
});
```

How the levels combine:

1. `use.launchOptions` at the top of the config sets the defaults.
2. A project's `use.launchOptions`, and `test.use({ launchOptions })` at the top of a file, replace them as a whole, like any other `use` option. It is a worker option, so `test.use()` does not work inside a `test.describe` block.
3. `device.launchApp(bundleId, { args, env })` is merged over them key by key, and the call wins on a clash. A test can flip one flag and keep the rest:

```typescript
await device.launchApp('com.example.app', { args: { featureX: 'off' } });
// featureX: 'off', apiBaseUrl: 'https://staging.example.com'
```

An app that is already running keeps the arguments it was started with. The launch before each test stops the app first. In a test, call `device.terminateApp()` before you launch it again with other values.

## Not for secrets

Launch arguments and environment variables are not private. They appear in process lists, device logs and Mobilewright's own debug logs (`DEBUG=mw:*`), and in your test report if you print them. Do not put passwords, tokens or API keys in `args` or `env`.
