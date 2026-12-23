#!/usr/bin/env node

import { Command } from 'commander';
import { execFileSync } from 'node:child_process';
import { existsSync, renameSync } from 'node:fs';
import { readFile, writeFile } from 'node:fs/promises';
import { resolve, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

import { createRequire } from 'node:module';
import type { DeviceInfo } from '@mobilewright/protocol';
import { MobilecliDriver, DEFAULT_URL, resolveMobilecliBinary, ensureMobilecliReachable } from '@mobilewright/driver-mobilecli';
import { loadConfig, observerReporters, HTML_REPORT_DIR, type ReporterEntry } from './config.js';
import { gatherChecks, renderTerminal, renderJSON } from './commands/doctor.js';
import { brandReport } from './reporter.js';
import { buildConfigOverrides, type TestCommandOptions } from './test-options.js';
import { driverName, scarf, telemetry } from './telemetry.js';
import { getActiveDriver } from './driver-registry.js';

const _require = createRequire(import.meta.url);
const _pkg = _require('../package.json') as { version: string };

const TEMPLATES_DIR = resolve(dirname(fileURLToPath(import.meta.url)), '..', 'templates');

const program = new Command();
program.name('mobilewright');
program.version(_pkg.version);

// ── test ───────────────────────────────────────────────────────────────
program
  .command('test [test-filter...]')
  .description('run tests')
  .option('-c, --config <file>', 'configuration file')
  .option('--reporter <reporter>', 'reporter to use (e.g. list, html, json)')
  .option('-g, --grep <grep>', 'only run tests matching this regex')
  .option('-G, --grep-invert <grep>', 'only run tests NOT matching this regex')
  .option('--project <name...>', 'only run tests from specified projects')
  .option('--retries <retries>', 'maximum retry count for flaky tests')
  .option('--repeat-each <N>', 'run each test N times (default: 1)')
  .option('--fail-on-flaky-tests', 'fail if any test is flagged as flaky')
  .option('--forbid-only', 'fail if test.only is called')
  .option('--max-failures <N>', 'stop after the first N failures')
  .option('-x', 'stop after the first failure')
  .option('--timeout <timeout>', 'test timeout in milliseconds')
  .option('-j, --workers <workers>', 'number of concurrent workers')
  .option('--shard <shard>', 'shard to run, e.g. 1/3 (run first of three shards)')
  .option('--pass-with-no-tests', 'exit with code 0 when no tests found')
  .option('--list', 'list all tests without running them')
  .action(async (args: string[], opts: Record<string, unknown>) => {
    const { configLoader } = await import('playwright/lib/common');
    const { testRunner } = await import('playwright/lib/runner');
    const { loadConfigFromFile } = configLoader;
    const { runAllTestsWithConfig } = testRunner;

    let overrides: Record<string, unknown>;
    try {
      overrides = buildConfigOverrides(opts as TestCommandOptions);
    } catch (err) {
      console.error(`error: ${(err as Error).message}`);
      process.exit(1);
    }

    // Default to mobilewright.config.{ts,js} if no --config is given.
    let configFile = opts.config as string | undefined;
    if (!configFile) {
      for (const ext of ['.ts', '.js', '.mts', '.mjs', '.cts', '.cjs']) {
        const candidate = resolve(process.cwd(), 'mobilewright.config' + ext);
        if (existsSync(candidate)) {
          configFile = candidate;
          break;
        }
      }
    }

    const config = await loadConfigFromFile(configFile, overrides);

    // --reporter replaced the config file's reporters, including the driver's observer. It can't go
    // into `overrides.additionalReporters`: the driver is only known once the config file is loaded.
    const cliReporters = overrides.reporter as ReporterEntry[] | undefined;
    if (cliReporters && getActiveDriver()?.observer && !opts.list) {
      if (!cliReporters.some(([name]) => name === 'json')) {
        // It wins over any `outputFile`, so the observer's own JSON report would overwrite the user's file.
        delete process.env['PLAYWRIGHT_JSON_OUTPUT_FILE'];
      }
      config.config.reporter.push(...observerReporters(getActiveDriver(), cliReporters));
    }

    const runOptions: Parameters<typeof runAllTestsWithConfig>[1] = {
      locations: args.length ? args : undefined,
      grep: opts.grep as string | undefined,
      grepInvert: opts.grepInvert as string | undefined,
      listMode: !!opts.list,
      projectFilter: opts.project as string[] | undefined,
      passWithNoTests: !!opts.passWithNoTests,
    };

    telemetry('mw_test', { Driver: driverName(getActiveDriver()) });
    scarf();
    const status = await runAllTestsWithConfig(config, runOptions);

    telemetry('mw_test-ended', { Status: status });

    // Post-process HTML report with Mobilewright branding. Both --reporter html
    // and an html reporter in the config file write to HTML_REPORT_DIR
    // (defineConfig sets the folder), so checking the dir covers both.
    if (existsSync(resolve(process.cwd(), HTML_REPORT_DIR))) {
      try {
        brandReport(resolve(process.cwd(), HTML_REPORT_DIR));
      } catch {
        // Report branding is best-effort; don't fail the test run
      }
    }

    const exitCode = status === 'interrupted' ? 130 : status === 'passed' ? 0 : 1;
    process.exit(exitCode);
  });

// ── show-report ────────────────────────────────────────────────────────
// Delegate to Playwright's built-in show-report, which handles
// content types, trace files, screenshots, and attachments correctly.
program
  .command('show-report [report]')
  .description('show HTML report')
  .option('--host <host>', 'host to serve report on', 'localhost')
  .option('--port <port>', 'port to serve report on', '9323')
  .action(async (report: string | undefined, opts: { host: string; port: string }) => {
    const { program: pwProgram } = await import('playwright/lib/program');
    const args = ['node', 'playwright', 'show-report'];
    args.push(report || HTML_REPORT_DIR);
    args.push('--host', opts.host, '--port', opts.port);
    await pwProgram.parseAsync(args);
  });

// ── merge-reports ──────────────────────────────────────────────────────
// Delegate to Playwright's merge-reports, then rename playwright-report
// to mobilewright-report when the html reporter is used.
program
  .command('merge-reports [dir]')
  .description('merge blob reports from sharded runs into one report')
  .option('--reporter <reporter>', 'reporter to use for the merged output (e.g. html, json)')
  .option('--config <file>', 'configuration file')
  .action(async (dir: string | undefined, opts: { reporter?: string; config?: string }) => {
    const { program: pwProgram } = await import('playwright/lib/program');
    const args = ['node', 'playwright', 'merge-reports'];
    if (dir) { args.push(dir); }
    if (opts.reporter) { args.push('--reporter', opts.reporter); }
    if (opts.config) { args.push('--config', opts.config); }
    await pwProgram.parseAsync(args);

    const reporter = opts.reporter ?? 'html';
    if (reporter === 'html') {
      const playwrightReport = resolve(process.cwd(), 'playwright-report');
      const mobilewrightReport = resolve(process.cwd(), HTML_REPORT_DIR);
      try {
        renameSync(playwrightReport, mobilewrightReport);
      } catch {
        // Already renamed, or html reporter not used — nothing to do.
      }
    }
  });

function printDevicesTable(devices: DeviceInfo[]): void {
  console.log(
    padRight('ID', 40) +
      padRight('Name', 25) +
      padRight('Platform', 10) +
      padRight('Type', 12) +
      padRight('State', 10),
  );
  console.log('-'.repeat(97));

  for (const d of devices) {
    console.log(
      padRight(d.id, 40) +
        padRight(d.name, 25) +
        padRight(d.platform, 10) +
        padRight(d.type, 12) +
        padRight(d.state, 10),
    );
  }
}

// ── devices ────────────────────────────────────────────────────────────
program
  .command('devices')
  .description('list all connected devices, simulators, and emulators')
  .action(async () => {
    const driver = new MobilecliDriver();
    const devices = await driver.listDevices();

    if (devices.length === 0) {
      console.log('No devices found, try using \'mobilewright doctor\' command');
      return;
    }

    printDevicesTable(devices);
  });

// ── screenshot ────────────────────────────────────────────────────────

async function resolveDeviceId(
  explicit: string | undefined,
  driver: MobilecliDriver,
): Promise<string> {
  if (explicit) {
    return explicit;
  }

  const config = await loadConfig();
  if (config.deviceId) {
    return config.deviceId;
  }

  const devices = await driver.listDevices();
  const online = devices.filter(d => d.state === 'online');
  if (online.length === 0) {
    console.error('No online devices found. Specify one with --device <id>, or try \'mobilewright doctor\' to check your environment.');
    process.exit(1);
  }
  if (online.length > 1) {
    console.error('Multiple devices found. Specify one with --device <id>:\n');
    printDevicesTable(online);
    process.exit(1);
  }
  return online[0].id;
}

program
  .command('screenshot')
  .description('take a screenshot of a connected device')
  .option('-d, --device <id>', 'device ID (run "mobilewright devices" to list)')
  .option('-o, --output <file>', 'output file path', 'screenshot.png')
  .option('--url <url>', 'mobilecli server URL', DEFAULT_URL)
  .action(async (opts: { device?: string; output: string; url: string }) => {
    const { serverProcess } = await ensureMobilecliReachable(opts.url, { autoStart: true });
    try {
      const driver = new MobilecliDriver({ url: opts.url });
      const deviceId = await resolveDeviceId(opts.device, driver);

      await driver.connect({ platform: 'ios', deviceId, url: opts.url });
      const buffer = await driver.screenshot();
      await driver.disconnect();

      const outputPath = resolve(process.cwd(), opts.output);
      await writeFile(outputPath, buffer);
      console.log(`Screenshot saved to ${outputPath}`);
    } finally {
      if (serverProcess) await serverProcess.kill();
    }
  });

// ── install ───────────────────────────────────────────────────────
program
  .command('install')
  .description('install the agent on a connected device')
  .option('-d, --device <id>', 'device ID (run "mobilewright devices" to list)')
  .option('--force', 'force reinstall the agent')
  .option('--provisioning-profile <profile>', 'provisioning profile to use (iOS)')
  .action(async (opts: { device?: string; force?: boolean; provisioningProfile?: string }) => {
    const driver = new MobilecliDriver();
    const deviceId = await resolveDeviceId(opts.device, driver);

    const binary = resolveMobilecliBinary();
    const args = ['agent', 'install', '--device', deviceId];
    if (opts.force) {
      args.push('--force');
    }
    if (opts.provisioningProfile) {
      args.push('--provisioning-profile', opts.provisioningProfile);
    }

    try {
      execFileSync(binary, args, { stdio: ['inherit', 'inherit', 'inherit'] });
    } catch (err: unknown) {
      process.exit(1);
    }
  });

// ── doctor ─────────────────────────────────────────────────────────────
program
  .command('doctor')
  .description('check your environment for mobile development readiness')
  .option('--json', 'output as JSON — machine-readable, ideal for AI agent consumption')
  .option('--category <name>', 'run checks for one category only: system | ios | android')
  .action((opts: { json?: boolean; category?: string }) => {
    const validCategories = ['system', 'ios', 'android'] as const;
    type Category = typeof validCategories[number];

    if (opts.category && !validCategories.includes(opts.category as Category)) {
      console.error(`Unknown category "${opts.category}". Valid options: ${validCategories.join(', ')}`);
      process.exit(1);
    }

    telemetry('mw_doctor');
    const checks = gatherChecks(opts.category as Category | undefined);

    if (opts.json) {
      console.log(JSON.stringify(renderJSON(checks, _pkg.version), null, 2));
    } else {
      process.stdout.write(renderTerminal(checks, _pkg.version));
    }

    if (checks.some(c => c.status === 'error')) process.exitCode = 1;
  });

// ── inspect / codegen ──────────────────────────────────────────────────
// Both commands share the inspector server; they differ only in the page opened.
async function openInspectorPage(portOption: string, title: string, path: string): Promise<void> {
  const { start } = await import('@mobilewright/inspector');
  const { default: open } = await import('open');
  const { ios, android } = await import('./launchers.js');

  const port = Number(portOption);
  if (!Number.isInteger(port) || port < 0 || port > 65535) {
    console.error(`error: --port must be a valid port number, got: ${portOption}`);
    process.exit(1);
  }

  const inspector = await start({ ios, android, port });
  const url = inspector.url + path;
  console.log(`${title} running at ${url}`);
  try { await open(url); } catch { /* no browser available; URL already printed */ }

  async function shutdown(): Promise<void> {
    await inspector.close();
    process.exit(0);
  }

  process.on('SIGINT', () => { void shutdown(); });
  process.on('SIGTERM', () => { void shutdown(); });
}

program
  .command('inspect')
  .description('open the Mobilewright Inspector in your browser')
  .option('-p, --port <port>', 'port to listen on', '4621')
  .action(async (opts: { port: string }) => {
    await openInspectorPage(opts.port, 'Mobilewright Inspector', '');
  });

program
  .command('codegen')
  .description('record taps on a device and generate a test in your browser')
  .option('-p, --port <port>', 'port to listen on; 0 picks a random free port', '0')
  .action(async (opts: { port: string }) => {
    await openInspectorPage(opts.port, 'Mobilewright Codegen', '/codegen');
  });

// ── init ───────────────────────────────────────────────────────────────
program
  .command('init')
  .description('scaffold a mobilewright.config.ts and example test in the current directory')
  .action(async () => {
    telemetry('mw_init');
    const files = [
      { src: 'mobilewright.config.ts', dest: resolve(process.cwd(), 'mobilewright.config.ts') },
      { src: 'example.test.ts', dest: resolve(process.cwd(), 'example.test.ts') },
    ];

    for (const { src, dest } of files) {
      if (existsSync(dest)) {
        console.log(`skipped  ${src} (already exists)`);
        continue;
      }
      const content = await readFile(resolve(TEMPLATES_DIR, src), 'utf8');
      await writeFile(dest, content, 'utf8');
      console.log(`created  ${src}`);
    }
  });

function padRight(str: string, len: number): string {
  return str.length >= len ? str + '  ' : str + ' '.repeat(len - str.length);
}

program.parse(process.argv);
