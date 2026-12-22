---
sidebar_position: 5
title: Troubleshooting
description: "Fix Mobilewright setup problems: run mobilewright doctor to check Node.js, Xcode, the Android SDK and devices, and turn on DEBUG logging."
---

# Troubleshooting

## Check your environment with `mobilewright doctor`

The `doctor` command verifies that your system has everything needed for mobile testing. Run it first when something isn't working:

```bash
npx mobilewright doctor
```

Example output:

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

The doctor checks:

- **System**: Node.js, npm, Git, mobilecli binary, and connected devices
- **iOS**: Xcode, command line tools, booted simulators, and agent installation
- **Android**: Java, ANDROID_HOME, ADB, emulator, SDK platforms, and build tools

You can filter by category or get machine-readable output:

```bash
# Check only iOS
npx mobilewright doctor --category ios

# JSON output (useful for CI or AI agents)
npx mobilewright doctor --json
```

## Local mobilecli server won't start

Mobilewright retries for 10 seconds so a server starting at the same time has a chance to become ready. If you see `Port 12000 is already in use`, the new mobilecli process exited and the last readiness check still connected to a listener on that port. The listener didn't complete the WebSocket handshake.

Identify the listener using the port in the error. The default is `12000`.

- macOS or Linux with `lsof` installed — `lsof -nP -iTCP:12000 -sTCP:LISTEN`
- Windows PowerShell — `Get-NetTCPConnection -LocalPort 12000 -State Listen` shows the process ID in `OwningProcess`. Look it up in Task Manager.

Stop the Inspector with `Ctrl+C` in its terminal. On exit, Mobilewright stops the local server it started and leaves a server it connected to running.

On macOS and Linux, `Ctrl+Z` suspends the Inspector and can leave its server holding the port. Run `jobs` in the original shell. If the Inspector is stopped, bring it back with `fg %1` (replace `1` with its job number), then press `Ctrl+C`.

If you recognize a stale mobilecli process from an earlier run, use your system's process manager to stop that specific process and retry.

If another application needs the port, leave it running and set the [driver's `url`](../test/configuration.md#driver) to an unused local port, for example `ws://localhost:12001/ws`.

If you see `mobilecli server did not become ready within 10s`, run the manual start command from the error to see mobilecli's startup output.

## Debug logging

Mobilewright uses the `DEBUG` environment variable for diagnostic logging. Logs are silent by default and only appear when enabled.

### Enable mobilewright logs

```bash
# All mobilewright logs
DEBUG=mw:* npx mobilewright test

# Only mobilecli driver logs
DEBUG=mw:driver-mobilecli npx mobilewright test
```

On Windows, set the variable before running the command:

```powershell
# PowerShell
$env:DEBUG = "mw:*"
npx mobilewright test
```

```cmd
:: Command Prompt
set DEBUG=mw:*
npx mobilewright test
```

Example output with `DEBUG=mw:driver-mobilenext`:

```
mw:driver-mobilenext connecting to wss://api.mobilenext.ai/ws +0ms
mw:driver-mobilenext websocket connected +570ms
mw:driver-mobilenext allocating device with filters [ { attribute: 'platform', operator: 'EQUALS', value: 'ios' } ] +0ms
mw:driver-mobilenext allocated device 00008140-001A24601E06001C (session=47abbd72-..., model=iPhone17,3) +192ms
```
