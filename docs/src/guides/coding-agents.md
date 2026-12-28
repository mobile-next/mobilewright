---
sidebar_position: 15
title: Write tests with a coding agent
description: Install the Mobilewright plugin in Claude Code, Codex or Cursor, so that the agent writes Mobilewright tests that match your project and runs them in GitHub Actions.
---

# Write tests with a coding agent

The `mobilewright-write-tests` skill teaches a coding agent to turn an app flow into Mobilewright tests. It ships in the `mobilewright` plugin for Claude Code, Codex and Cursor, and in the `mobilewright` npm package.

With the skill, the agent does these things:

- It examines your repository first. If a Mobilewright suite exists, the agent matches its file names, fixtures and assertion style. If the repository has XCUITest, Espresso, Maestro, Detox or Appium tests, the agent adds Mobilewright next to them and leaves them unchanged.
- It adds Mobilewright to a project that does not have it. In a repository without a `package.json`, such as a native Xcode or Gradle app, the tests get their own Node.js project in `mobile-tests/`.
- It finds elements by test ID, then by text or label, then by role. It does not tap coordinates.
- It runs each new test file three times in a row on a device. All three runs must pass.
- It adds a GitHub Actions workflow if the repository already has a workflow in `.github/workflows/`. If `.github/` has no workflows, the agent asks you first. The workflow runs the tests on [Mobile Next Cloud](../cloud-providers/mobile-next-cloud.md) devices and needs the `MOBILENEXT_API_KEY` secret.
- It reads credentials from environment variables, and it does not commit or push.

## Before you start

- **Node.js 22.12 or newer.** If Node.js is missing or older, the agent stops and asks you to install it.
- **A device with your app on it.** Boot a simulator, start an emulator or connect a device, and install your app. Without a local device, the agent can use a Mobile Next Cloud device. The agent uploads your app file, and the device uses paid device minutes, so the agent asks you first. You need the `mobilenext` command line, and you must log in with `mobilenext auth login`.
- **Mobilewright MCP in your agent.** The skill tells the agent to walk the flow on the device with MCP tools such as `mobile_list_elements_on_screen` before it writes the test. To add the server, see [Add Mobilewright MCP to your agent](./mcp-to-ci.md#1-add-mobilewright-mcp-to-your-agent).

## Install the skill

In Claude Code and Codex, the plugin installs the skill from the `main` branch of the [Mobilewright repository](https://github.com/mobile-next/mobilewright). Start a new agent session after you install it.

### Claude Code

```bash
claude plugin marketplace add mobile-next/mobilewright
claude plugin install mobilewright@mobilewright
```

To check the result, run `claude plugin list`. The output has this entry:

```text
  ❯ mobilewright@mobilewright
    Version: 536033089430
    Scope: user
    Status: ✔ enabled
```

The version is the commit that you installed, so your value is different.

### Codex

```bash
codex plugin marketplace add mobile-next/mobilewright
codex plugin add mobilewright@mobilewright
```

To check the result, run `codex plugin list`. The `mobilewright@mobilewright` line has the status `installed, enabled`.

### Cursor

Cursor loads local plugins from `~/.cursor/plugins/local/`. Copy the `packages/mobilewright` directory of the repository there. On macOS or Linux:

```bash
git clone --depth 1 https://github.com/mobile-next/mobilewright.git
mkdir -p ~/.cursor/plugins/local
cp -R mobilewright/packages/mobilewright ~/.cursor/plugins/local/mobilewright
```

Then run **Developer: Reload Window** from the command palette. To update the skill, delete `~/.cursor/plugins/local/mobilewright` and the clone. Then do these steps again.

### Without a plugin

The skill is also a file in the npm package. After `npm i -D mobilewright @mobilewright/test`, the file is at this path:

```text
node_modules/mobilewright/skills/mobilewright-write-tests/SKILL.md
```

This copy matches the `mobilewright` version that you installed. If your agent does not load skills, tell it to read the file:

```text title="Prompt for an agent without skills"
Read node_modules/mobilewright/skills/mobilewright-write-tests/SKILL.md and follow it.
Then write a smoke test for the sign-in flow of our iOS app.
```

## Ask for tests

Open the agent in your app's repository and say what to test, in plain words:

```text
Write a Mobilewright smoke test for the sign-in flow of our iOS app.
Sign in with the test account in TEST_USER_EMAIL and TEST_USER_PASSWORD.
```

Name the flow and the result that you expect to see. Give the agent the names of the environment variables that hold a test account, not the password.

The skill also applies when you ask for these things:

- `Add Mobilewright to this project.`
- `Turn the flow you just explored into Mobilewright tests.` Use this prompt after a Mobilewright MCP session.
- `Write a regression test for the crash when I close the order confirmation.` The test asserts the behavior that the app should have, so it fails until the bug is fixed.
- `Run the Mobilewright tests in GitHub Actions.`

## Examine what the agent did

The agent leaves its changes in the working tree. It ends with a message that lists these items:

- the files that it created and modified,
- the command that runs the tests locally, `npx mobilewright test`,
- the secrets to add to the repository: `MOBILENEXT_API_KEY` and each login variable,
- the first-launch limitation, if the tests cover a first-launch flow,
- the probable app bugs that it found, each with the step, the expected result and the actual result,
- the elements that need an accessibility identifier.

When a test fails because the app behaves wrongly, the agent does not change the assertion to match the app. It reports a probable bug instead.

Tests assume that the device starts the run without app data. On a local device, the agent does not clear app data or reinstall the app. For a first-launch flow, such as onboarding, the agent asks you to delete the app and install it again, without opening it, before each of its three verification runs.

Read the tests and run them yourself. Then commit them.

## Related skills

The plugin also has the `mobilewright-migrate-from-appium` skill, which moves an Appium suite to Mobilewright one test suite at a time. See [Migrate from Appium](./migrate-from-appium.md).

The Mobilewright CLI has a skill of its own, which is not part of the plugin. It teaches an agent to drive a device with shell commands. To install it, see [Mobilewright CLI for agents](../agent-cli/introduction.md#agent-skill).

## See also

- [From Mobilewright MCP to CI](./mcp-to-ci.md), which goes from one agent session to a test in GitHub Actions, step by step
- [Writing Tests](../getting-started/writing-tests.md), for the locators, actions and assertions that the agent uses
- [The source of the skill](https://github.com/mobile-next/mobilewright/blob/main/packages/mobilewright/skills/mobilewright-write-tests/SKILL.md), for every rule that the agent follows
