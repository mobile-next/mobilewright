import { test, expect } from '@playwright/test';
import { chmodSync, existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { DeviceInfo, DeviceType } from '@mobilewright/protocol';
import { ensureAgentInstalled } from './agent.js';
import { MobilecliDriver } from './driver.js';

interface FakeMobilecliOptions {
  agentInstalled: boolean;
  installPutsAgentOnDevice?: boolean;
  deviceExists?: boolean;
  statusCrashes?: boolean;
}

interface FakeMobilecli {
  path: string;
  commandsRun(): string[];
}

// The fake mobilecli is a script with a shebang, which Windows cannot execute.
test.skip(process.platform === 'win32', 'fake mobilecli needs a POSIX shebang');

let tmpDir: string;
let deviceCounter = 0;

test.beforeAll(() => {
  tmpDir = mkdtempSync(join(tmpdir(), 'mw-agent-test-'));
});

test.afterAll(() => {
  rmSync(tmpDir, { recursive: true });
});

/**
 * A stand-in for the mobilecli binary that answers `agent status` and
 * `agent install` the way mobilecli 1.0.24 does: a "fail" response with exit
 * code 1 when the agent is missing, and an "error" response with exit code 1
 * when the device cannot be found. With statusCrashes it dies without printing
 * a response, like a panic.
 */
function createFakeMobilecli(options: FakeMobilecliOptions): FakeMobilecli {
  const dir = mkdtempSync(join(tmpDir, 'mobilecli-'));
  const agentMarker = join(dir, 'agent-installed');
  const log = join(dir, 'commands.log');
  const path = join(dir, 'mobilecli');
  if (options.agentInstalled) {
    writeFileSync(agentMarker, '');
  }
  writeFileSync(path, `#!/usr/bin/env node
const fs = require('node:fs');
const [command, subcommand, , deviceId] = process.argv.slice(2);
fs.appendFileSync(${JSON.stringify(log)}, command + ' ' + subcommand + '\\n');
function reply(response, exitCode) {
  process.stdout.write(JSON.stringify(response, null, 2) + '\\n');
  if (exitCode !== 0) {
    process.stderr.write((response.error ?? response.data.message) + '\\n');
  }
  process.exit(exitCode);
}
if (${JSON.stringify(options.statusCrashes === true)}) {
  process.stderr.write('panic: runtime error\\n');
  process.exit(2);
}
if (${JSON.stringify(options.deviceExists === false)}) {
  reply({ status: 'error', error: 'device not found: ' + deviceId }, 1);
}
if (subcommand === 'status') {
  if (fs.existsSync(${JSON.stringify(agentMarker)})) {
    reply({ status: 'ok', data: { message: 'Agent version 0.0.38 is installed on device' } }, 0);
  }
  reply({ status: 'fail', data: { message: 'Agent is not installed on the device' } }, 1);
}
if (subcommand === 'install') {
  if (${JSON.stringify(options.installPutsAgentOnDevice ?? true)}) {
    fs.writeFileSync(${JSON.stringify(agentMarker)}, '');
  }
  reply({ status: 'ok', data: { message: 'Agent installed successfully' } }, 0);
}
`);
  chmodSync(path, 0o755);
  return {
    path,
    commandsRun: () => (existsSync(log) ? readFileSync(log, 'utf8').trim().split('\n') : []),
  };
}

/** A device with an ID no other test uses, since verified agents are cached per device. */
function newDevice(type: DeviceType): DeviceInfo {
  deviceCounter += 1;
  return { id: `device-${deviceCounter}`, name: 'iPhone 16', platform: 'ios', type, state: 'online' };
}

test('installs the agent on a fresh simulator whose agent status exits non-zero', () => {
  const mobilecli = createFakeMobilecli({ agentInstalled: false });

  ensureAgentInstalled(mobilecli.path, newDevice('simulator'));

  expect(mobilecli.commandsRun()).toEqual(['agent status', 'agent install', 'agent status']);
});

test('installs the agent on a fresh emulator whose agent status exits non-zero', () => {
  const mobilecli = createFakeMobilecli({ agentInstalled: false });

  ensureAgentInstalled(mobilecli.path, newDevice('emulator'));

  expect(mobilecli.commandsRun()).toEqual(['agent status', 'agent install', 'agent status']);
});

test('does not reinstall when the agent is already on the simulator', () => {
  const mobilecli = createFakeMobilecli({ agentInstalled: true });

  ensureAgentInstalled(mobilecli.path, newDevice('simulator'));

  expect(mobilecli.commandsRun()).toEqual(['agent status']);
});

test('checks the agent only once per device', () => {
  const mobilecli = createFakeMobilecli({ agentInstalled: true });
  const device = newDevice('simulator');

  ensureAgentInstalled(mobilecli.path, device);
  ensureAgentInstalled(mobilecli.path, device);

  expect(mobilecli.commandsRun()).toEqual(['agent status']);
});

test('tells the user to run mobilewright install on a real device without the agent', () => {
  const mobilecli = createFakeMobilecli({ agentInstalled: false });
  const device = newDevice('real');

  expect(() => ensureAgentInstalled(mobilecli.path, device)).toThrow(
    `agent not installed, run \`npx mobilewright install --device ${device.id}\` to get started`,
  );
  expect(mobilecli.commandsRun()).toEqual(['agent status']);
});

test('reports a failed install when the agent is still missing afterwards', () => {
  const mobilecli = createFakeMobilecli({ agentInstalled: false, installPutsAgentOnDevice: false });
  const device = newDevice('simulator');

  expect(() => ensureAgentInstalled(mobilecli.path, device)).toThrow(
    `agent install failed on simulator ${device.id}: Agent is not installed on the device`,
  );
  expect(mobilecli.commandsRun()).toEqual(['agent status', 'agent install', 'agent status']);
});

test('reports mobilecli errors instead of installing', () => {
  const mobilecli = createFakeMobilecli({ agentInstalled: false, deviceExists: false });
  const device = newDevice('simulator');

  expect(() => ensureAgentInstalled(mobilecli.path, device)).toThrow(
    `mobilecli agent status failed on ${device.id}: device not found: ${device.id}`,
  );
  expect(mobilecli.commandsRun()).toEqual(['agent status']);
});

test('passes on the original error when mobilecli crashes without a response', () => {
  const mobilecli = createFakeMobilecli({ agentInstalled: false, statusCrashes: true });

  expect(() => ensureAgentInstalled(mobilecli.path, newDevice('simulator'))).toThrow('panic: runtime error');
  expect(mobilecli.commandsRun()).toEqual(['agent status']);
});

// connect() does not ask for the agent status: that is a mobilecli run on every connect. The
// agent is only looked at when a command reports it missing, which is what mobilecli answers
// on iOS: "failed to start agent on device <id>: agent is not installed, use '...' to install it".
test.describe('a command that finds the agent missing', () => {
  const AGENT_MISSING = 'failed to start agent on device sim-1: agent is not installed, use \'mobilecli agent install --device sim-1\' to install it';

  // A connected driver whose commands fail with the given errors, in order, and then succeed.
  function connectedDriver(mobilecli: FakeMobilecli, type: DeviceType, failures: string[]) {
    const device = newDevice(type);
    const driver = new MobilecliDriver({ mobilecliPath: mobilecli.path });
    const remainingFailures = [...failures];
    let commandsSent = 0;
    (driver as any).session = {
      deviceId: device.id,
      deviceName: device.name,
      platform: device.platform,
      deviceType: device.type,
      rpc: {
        call: async () => {
          commandsSent += 1;
          const failure = remainingFailures.shift();
          if (failure) {
            throw new Error(failure);
          }
          return { packageName: 'com.example.app' };
        },
        disconnect: async () => {},
      },
    };
    return { driver, commandsSent: () => commandsSent };
  }

  test('installs the agent on a simulator and runs the command again', async () => {
    const mobilecli = createFakeMobilecli({ agentInstalled: false });
    const { driver, commandsSent } = connectedDriver(mobilecli, 'simulator', [AGENT_MISSING]);

    const app = await driver.getForegroundApp();

    expect(app.bundleId).toBe('com.example.app');
    expect(mobilecli.commandsRun()).toEqual(['agent status', 'agent install', 'agent status']);
    expect(commandsSent()).toBe(2);
  });

  test('says how to install the agent on a real device', async () => {
    const mobilecli = createFakeMobilecli({ agentInstalled: false });
    const { driver } = connectedDriver(mobilecli, 'real', [AGENT_MISSING]);

    await expect(driver.getForegroundApp()).rejects.toThrow(/npx mobilewright install --device/);
  });

  test('gives up when the agent is still missing after the install', async () => {
    const mobilecli = createFakeMobilecli({ agentInstalled: false });
    const { driver, commandsSent } = connectedDriver(mobilecli, 'simulator', [AGENT_MISSING, AGENT_MISSING]);

    await expect(driver.getForegroundApp()).rejects.toThrow(/agent is not installed/);
    expect(commandsSent()).toBe(2);
  });

  test('a command that works never runs mobilecli', async () => {
    const mobilecli = createFakeMobilecli({ agentInstalled: true });
    const { driver } = connectedDriver(mobilecli, 'simulator', []);

    await driver.getForegroundApp();

    expect(mobilecli.commandsRun()).toEqual([]);
  });

  test('any other failure is reported as it is', async () => {
    const mobilecli = createFakeMobilecli({ agentInstalled: false });
    const { driver, commandsSent } = connectedDriver(mobilecli, 'simulator', ['device is offline']);

    await expect(driver.getForegroundApp()).rejects.toThrow('device is offline');
    expect(mobilecli.commandsRun()).toEqual([]);
    expect(commandsSent()).toBe(1);
  });
});

test.describe('a command that finds the agent missing, again', () => {
  const AGENT_MISSING = 'failed to start agent on device sim-1: agent is not installed, use \'mobilecli agent install --device sim-1\' to install it';

  function driverWhoseCommandsFail(mobilecli: FakeMobilecli, type: DeviceType, message: string) {
    const device = newDevice(type);
    const driver = new MobilecliDriver({ mobilecliPath: mobilecli.path });
    let commandsSent = 0;
    (driver as any).session = {
      deviceId: device.id,
      deviceName: device.name,
      platform: device.platform,
      deviceType: device.type,
      rpc: {
        call: async () => {
          commandsSent += 1;
          throw new Error(message);
        },
        disconnect: async () => {},
      },
    };
    return { driver, device, commandsSent: () => commandsSent };
  }

  test('tries to install the agent once, however many commands fail', async () => {
    const mobilecli = createFakeMobilecli({ agentInstalled: false, installPutsAgentOnDevice: false });
    const { driver } = driverWhoseCommandsFail(mobilecli, 'simulator', AGENT_MISSING);

    await expect(driver.getForegroundApp()).rejects.toThrow(/agent install failed/);
    await expect(driver.getForegroundApp()).rejects.toThrow(/agent install failed/);

    expect(mobilecli.commandsRun().filter((command) => command === 'agent install')).toHaveLength(1);
  });

  test('looks at the device again even if the agent was seen there earlier', async () => {
    const mobilecli = createFakeMobilecli({ agentInstalled: true });
    const { driver, device } = driverWhoseCommandsFail(mobilecli, 'simulator', AGENT_MISSING);
    ensureAgentInstalled(mobilecli.path, device);

    await expect(driver.getForegroundApp()).rejects.toThrow(/agent is not installed/);

    expect(mobilecli.commandsRun()).toEqual(['agent status', 'agent status']);
  });

  test('text about the agent that did not come from starting it is not acted on', async () => {
    const mobilecli = createFakeMobilecli({ agentInstalled: false });
    const { driver, commandsSent } = driverWhoseCommandsFail(mobilecli, 'simulator', 'evaluation failed: Error: agent is not installed');

    await expect(driver.getForegroundApp()).rejects.toThrow('evaluation failed');

    expect(mobilecli.commandsRun()).toEqual([]);
    expect(commandsSent()).toBe(1);
  });

  test('launching an app on a real device without the agent says how to install it', async () => {
    const mobilecli = createFakeMobilecli({ agentInstalled: false });
    const { driver, commandsSent } = driverWhoseCommandsFail(mobilecli, 'real', AGENT_MISSING);

    await expect(driver.launchApp('com.example.app')).rejects.toThrow(/npx mobilewright install --device/);
    expect(commandsSent()).toBe(1);
  });
});
