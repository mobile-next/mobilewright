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

Ask the agent to do the flow you want to cover, in plain words:

```text
Open the Milliways app on the iPhone 18 Pro simulator, start a new order and add two Green Salads. Then open the order and check that the total is the correct sum of the items you added.
```

The prompt names the app, not its bundle ID. The agent finds the app on the device with the `mobile_list_apps` tool. If the app is not on the device yet, ask the agent to install it first: give it the file or a link to it, and it uses the `mobile_install_app` tool.

The prompt also gives no number to expect. The agent reads the prices from the screen and does the sum itself. In our session it answered: "2 × ₭22.00 is ₭44.00, so the line item and total agree."

The agent reads the screen with the `mobile_list_elements_on_screen` tool and with screenshots, taps, and reports what it saw at each step:

![The four screens the agent went through: the Milliways home screen, the menu, the Green Salad detail with quantity 2, and the order with a total of ₭44.00](../images/mobile-mcp-agent-session.png)

This is the time to fix the flow: if the agent gets stuck or the app misbehaves, you see it here, before any test code exists.

## 3. Ask for a Mobilewright test

In the same session, ask the agent to write down what it just did:

```text
Now write that as a Mobilewright test.
```

If the project does not use Mobilewright yet, the agent (or you) can add it first:

```bash
npm init mobilewright@latest
```

The prompt does not say which locators to use. The agent already knows the role, test ID and text of every element it saw, so the locators come straight from the session. This is the file it wrote for the flow above, unchanged:

```ts title="tests/order.test.ts"
import { test, expect } from '@mobilewright/test';

const SALAD_PRICE = 22;
const QUANTITY = 2;
const fmt = (n: number) => `₭${n.toFixed(2)}`;

test('order total is the sum of the added items', async ({ screen }) => {
  // Start a new order
  await screen.getByRole('button', { name: 'New Order' }).tap();

  // Open Green Salad, raise quantity to 2 and add it
  await screen.getByText('Green Salad').tap();
  await screen.getByTestId('quantity-increase').tap();
  await expect(screen.getByTestId('quantity-value')).toHaveText(String(QUANTITY));
  await screen.getByRole('button', { name: 'Add to Order' }).tap();

  // Menu footer reflects the added items
  const expectedTotal = fmt(SALAD_PRICE * QUANTITY);
  await expect(screen.getByText(`${QUANTITY} items`)).toBeVisible();

  // Open the order
  await screen.getByText('View Order').tap();
  await expect(screen.getByText('Your Order')).toBeVisible();

  // Line item: quantity × unit price
  await expect(screen.getByText(`${QUANTITY} × ${fmt(SALAD_PRICE)}`)).toBeVisible();

  // The Total row (last element showing the amount) equals the sum
  await expect(screen.getByText('Total')).toBeVisible();
  await expect(screen.getByText(expectedTotal).last()).toHaveText(expectedTotal);
});
```

The last line is the check the prompt asked for: the test multiplies the price by the quantity and compares the result with the total on the screen. The config next to it is short:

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

  ✓  1 tests/order.test.ts:7:1 › order total is the sum of the added items (7.0s)

  1 passed (12.3s)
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

- **Name the end state.** "Check that the total is the correct sum of the items you added" gives the test a real assertion. "Add a salad" gives it nothing to check.
- **One flow per test.** Ask for a separate test per flow instead of one long script, so a failure points at one thing.
- **Run it before you commit it.** Ask the agent to run `npx mobilewright test` and fix the test until it passes, or run it yourself and paste the failure back. A generated test can fail on its first run.

## See also

- [Best Practices](./best-practices.md) for running Mobilewright in CI
- [Cloud providers](../cloud-providers/index.md)
- [Setting up CI](../getting-started/ci.md), for local simulators and emulators
- [Agent CLI](../agent-cli/introduction.md), a shell alternative to Mobilewright MCP for agents
- [Codegen](./codegen.md), to record a test by clicking instead of prompting
