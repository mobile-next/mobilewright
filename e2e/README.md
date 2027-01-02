# End-to-end tests

End-to-end tests that verify Mobilewright's locators, assertions, and other
functionality against real emulators, simulators, and physical devices.

Tests under `src/conformance` run on both platforms; tests under `src/ios` and
`src/android` are platform-specific.

## Prerequisites

Download the Playground app from
[github.com/mobile-next/playground/releases/latest](https://github.com/mobile-next/playground/releases/latest)
and install it on the target device.

The race tests in `src/android/races.test.ts` use a small app of their own, which changes
the screen a set time after a tap. Build it with `e2e/race-app/build.sh` (needs a JDK and the
Android SDK); without it they are skipped.

## Running

```sh
# against a local device via mobilecli
npm run test:mobilecli

# against a Mobile Next cloud device (requires MOBILENEXT_API_KEY)
npm run test:mobilenext
```
