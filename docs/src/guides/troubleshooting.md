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

## Local mobilecli server times out

If you see `mobilecli server did not become ready within 10s`, Mobilewright couldn't open a WebSocket connection to the local server. A previous server may still be listening on the port.

Check which process is listening. Replace `12000` with the port shown in the error if you use a custom port.

- macOS or Linux with `lsof` installed — `lsof -nP -iTCP:12000 -sTCP:LISTEN`
- Windows PowerShell — `Get-NetTCPConnection -LocalPort 12000 -State Listen` shows the process ID in `OwningProcess`. Look it up in Task Manager.

If you recognize an unresponsive mobilecli server from an earlier run, stop that server and retry. If the port is free, run the manual start command from the error to see mobilecli's startup output.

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
