---
sidebar_position: 13
title: From Mobilewright MCP to CI
---

# From Mobilewright MCP to CI

Mobilewright MCP lets a coding agent such as Claude Code or Cursor drive an iOS simulator, an Android emulator or a real device. It is a good way to explore an app and check a flow by hand. An agent session is not a test, though: it costs tokens on every run and the agent can take a different path each time.

This guide turns one agent session into a Mobilewright test that runs the same way every time, then runs that test in GitHub Actions on every pull request.

The examples use [Milliways](https://github.com/mobile-next/Milliways), our sample app. Replace the app and the steps with your own.

## 1. Add Mobilewright MCP to your agent

Mobilewright MCP is the `@mobilewright/mcp` package. Your agent starts it with `npx`, so there is nothing to install first. It needs Node.js 22.12 or newer.

In Claude Code, run:

```bash
claude mcp add mobilewright -- npx -y @mobilewright/mcp@latest
```

In a client that keeps its servers in an `mcpServers` block, such as Cursor or Claude Desktop, add this entry:

```json
{
  "mcpServers": {
    "mobilewright": {
      "command": "npx",
      "args": ["-y", "@mobilewright/mcp@latest"]
    }
  }
}
```

Any other MCP client works the same way: register the command `npx` with the arguments `-y @mobilewright/mcp@latest`. Restart or reconnect the client after you save.

Then boot a simulator, start an emulator, or plug in a device. To check the setup, ask the agent to list the available mobile devices. It calls the `mobile_list_available_devices` tool and your device shows up in the answer.

## 2. Let the agent explore the flow

Ask the agent to do the flow you want to cover, in plain words. You don't need to install the app first; the agent can do that too:

```text
Download and install the Milliways app from https://github.com/mobile-next/Milliways/releases/latest
on the iPhone simulator. Then open it, start a new order, add two Green Salads,
open the order and check that the total is the correct sum of the items.
```

The agent picks the right build for the device (the simulator `.zip`, the `.apk` for Android, or the `.ipa` for a real iPhone), downloads it, and installs it with the `mobile_install_app` tool.

The agent reads the screen with the `mobile_list_elements_on_screen` tool, taps the elements it found, and reports what it saw at each step:

![The four screens the agent went through: the Milliways home screen, the menu, the Green Salad detail with quantity 2, and the order with a total of ₭44.00](../images/mobile-mcp-agent-session.png)

This is the time to fix the flow: if the agent gets stuck or the app misbehaves, you see it here, before any test code exists.

## 3. Ask for a Mobilewright test

In the same session, ask the agent to write down what it just did:

```text
Now write what you just did as a Mobilewright test in tests/order.spec.ts.
```

If the project does not use Mobilewright yet, the agent (or you) can add it first:

```bash
npm init mobilewright@latest
```

The agent already knows the labels and roles of every element it tapped, so the locators come straight from the session. For the flow above it writes:

```ts title="tests/order.spec.ts"
import { test, expect } from '@mobilewright/test';

test('adds two green salads to the order', async ({ screen }) => {
  await screen.getByText('New Order').tap();
  await screen.getByText('Green Salad').tap();
  await screen.getByRole('button', { name: '+' }).tap();
  await screen.getByRole('button', { name: 'Add to Order' }).tap();

  await screen.getByRole('button', { name: /View Order/ }).tap();
  await expect(screen.getByText('Your Order')).toBeVisible();
  await expect(screen.getByText('2 × ₭22.00')).toBeVisible();
});
```

```ts title="mobilewright.config.ts"
import { defineConfig } from 'mobilewright';

export default defineConfig({
  platform: 'ios',
  bundleId: 'com.mobilenext.Milliways',
  deviceName: /iPhone/,
});
```

Mobilewright waits for each element before acting on it, so there are no sleeps in the test. See [Locators](./locators.md) and [Assertions](./assertions.md) if you want to tighten what the agent wrote.

## 4. Run it locally

```bash
npx mobilewright test --reporter list,html
```

```
Running 1 test using 1 worker

  ✓  1 tests/order.spec.ts:3:5 › adds two green salads to the order (8.7s)

  1 passed (14.1s)
```

Open the report with `npx mobilewright show-report`:

![The Mobilewright HTML report with one passed test, "adds two green salads to the order"](../images/mobile-mcp-html-report.png)

From now on this flow runs in seconds, without an agent and without tokens. Keep using Mobilewright MCP to explore new flows and to debug a failing test, and ask the agent to update the test when the app changes.

## 5. Run it in GitHub Actions

In CI, run the tests on remote devices instead of simulators. The runner doesn't need a Mac or a simulator: Mobilewright allocates a device on [Mobile Next Cloud](../cloud-providers/mobile-next-cloud.md), installs your app on it, runs the tests, and uploads the results to your dashboard.

Switch the driver when an API key is present, so the same config keeps working locally:

```ts title="mobilewright.config.ts"
import { defineConfig, type MobilewrightConfig } from 'mobilewright';
import { MobileNextDriver } from '@mobilewright/driver-mobilenext';

const config: MobilewrightConfig = {
  platform: 'ios',
  bundleId: 'com.mobilenext.Milliways',
  deviceName: /iPhone/,
};

if (process.env.MOBILENEXT_API_KEY) {
  config.driver = new MobileNextDriver();
  config.installApps = ['./build/app.ipa'];
}

export default defineConfig(config);
```

Create an API key at [mobilenext.ai](https://mobilenext.ai/cloud?utm_source=docs&utm_medium=docs&utm_campaign=mobilewright&utm_content=mobile-mcp-guide), add it to your repository as the `MOBILENEXT_API_KEY` secret, and create `.github/workflows/mobilewright.yml`:

```yaml title=".github/workflows/mobilewright.yml"
name: Mobilewright Tests
on:
  push:
    branches: [main]
  pull_request:
    branches: [main]

permissions:
  contents: read

jobs:
  build:
    runs-on: macos-latest
    steps:
      - uses: actions/checkout@v4
      - run: ./scripts/build-app.sh  # produces build/app.ipa
      - uses: actions/upload-artifact@v4
        with:
          name: app
          path: build/

  test:
    needs: build
    # Pull requests from forks and Dependabot get no secrets, so skip them
    if: github.event_name != 'pull_request' || (github.event.pull_request.head.repo.full_name == github.repository && github.actor != 'dependabot[bot]')
    runs-on: ubuntu-latest
    timeout-minutes: 30
    env:
      MOBILENEXT_API_KEY: ${{ secrets.MOBILENEXT_API_KEY }}
    steps:
      - uses: actions/checkout@v4
      - uses: actions/download-artifact@v4
        with:
          name: app
          path: build/
      - uses: actions/setup-node@v4
        with:
          node-version: 24
      - run: npm ci
      - run: npx mobilewright test
```

Key points:

- **Build once, test anywhere.** The `build` job compiles the app on a Mac. The `test` job only needs Node.js and the app file, so it can run on a Linux machine, let's say Ubuntu, which costs less and starts faster than a Mac.
- **Android** works the same way: point `installApps` at your `.apk` and set `platform: 'android'`, or add a [project](../test/projects.md) per platform.
- **Results.** With the Mobile Next driver, the results of each run are uploaded to your Mobile Next dashboard. There is no reporter to set up.
- **Secrets.** Pull requests from forks and from Dependabot get no secrets. Without `MOBILENEXT_API_KEY` the config falls back to a local device, which the Linux runner doesn't have, so the `test` job skips those pull requests.
- **More devices.** Raise `--workers` to run tests on several cloud devices at once.

Mobile Next Cloud is one of several [cloud providers](../cloud-providers/index.md) Mobilewright supports; the workflow is the same for the others, with their driver and credentials. [Best Practices](./best-practices.md) covers splitting the build from the test job, and when to use workers or sharding.

## Tips for prompts

- **Name the end state.** "Check that the total is the correct sum of the items" gives the test a real assertion. "Add a salad" gives it nothing to check.
- **One flow per test.** Ask for a separate test per flow instead of one long script, so a failure points at one thing.
- **Run it before you commit it.** Ask the agent to run `npx mobilewright test` and fix the test until it passes.

## See also

- [Best Practices](./best-practices.md) for running Mobilewright in CI
- [Cloud providers](../cloud-providers/index.md)
- [Setting up CI](../getting-started/ci.md), for local simulators and emulators
- [Agent CLI](../agent-cli/introduction.md), a shell alternative to Mobilewright MCP for agents
- [Codegen](./codegen.md), to record a test by clicking instead of prompting
