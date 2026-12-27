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

`UserDefaults` parses the value as property list text. A value that starts with `-`, `(`, `{`, `[`, `<` or `"`, such as JSON, does not come back as the same string. Read `ProcessInfo.processInfo.arguments` for such a value, or pass it in `env`.

On Android the value is a string extra on the intent that started the launcher activity:

```kotlin
val featureX = intent.getStringExtra("featureX") // "on"
```

A key must not be empty or contain `=`. Values are always strings.

## For every launch

Set `appLaunchOptions` under `use` in `mobilewright.config.ts`. It applies to the launch before each test and to every `device.launchApp()`.

```typescript
import { defineConfig } from 'mobilewright';

export default defineConfig({
  bundleId: 'com.example.app',
  use: {
    appLaunchOptions: {
      args: { featureX: 'on', apiBaseUrl: 'https://staging.example.com' },
      env: { LOG_LEVEL: 'debug' },
    },
  },
});
```

How the levels combine:

1. `use.appLaunchOptions` at the top of the config sets the defaults.
2. A project's `use.appLaunchOptions`, and `test.use({ appLaunchOptions })` in a file or a `test.describe` block, replace them as a whole, like any other `use` option. To add to the top-level values in a project, repeat them there.
3. `device.launchApp(bundleId, { args, env })` is merged over them key by key, and the call wins on a clash. A test can flip one flag and keep the rest:

```typescript
await device.terminateApp('com.example.app');
await device.launchApp('com.example.app', { args: { featureX: 'off' } });
// featureX: 'off', apiBaseUrl: 'https://staging.example.com'
```

An app that is already running keeps the arguments it was started with. The launch before each test stops the app first. In a test, call `device.terminateApp(bundleId)` before you launch it again with other values.

`appLaunchOptions` is not Playwright's `launchOptions`, which sets how the browser behind the `page` fixture is launched. A config can carry both.

## Not for secrets

Launch arguments and environment variables are not private. They appear in process lists, device logs and Mobilewright's own debug logs (`DEBUG=mw:*`), and in your test report if you print them. Do not put passwords, tokens or API keys in `args` or `env`.
