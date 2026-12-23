import { test, expect, type TestInfo } from '@playwright/test';
import { execFile } from 'node:child_process';
import { existsSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';

const run = promisify(execFile);
const CLI = fileURLToPath(new URL('../dist/cli.js', import.meta.url));

const SPEC = `
import { test } from '@playwright/test';
test('needs no device', () => {});
`;

const CONFIG = `
import { appendFileSync } from 'node:fs';
import { defineConfig } from 'mobilewright';

const record = (event) => appendFileSync('observer.jsonl', JSON.stringify(event) + '\\n');
const observer = {
  onRunStart: (run) => record(['runStart', run.totalTests]),
  onTestEnd: (test, result) => record(['testEnd', test.title, result.status]),
  onRunEnd: async (result) => {
    const report = await result.jsonReport();
    record(['runEnd', result.status, report.stats.expected]);
  },
};
const driver = { allocate: async () => { throw new Error('unused'); }, release: async () => {} };

export default defineConfig({
  driver: process.env.WITH_OBSERVER ? { ...driver, observer } : driver,
});
`;

const FULL_RUN = [
  ['runStart', 1],
  ['testEnd', 'needs no device', 'passed'],
  ['runEnd', 'passed', 1],
];

interface CliRun {
  stdout: string;
  observed: unknown[];
  files: string[];
}

/** Runs the built `mobilewright test` in a throwaway project whose driver needs no device. */
async function runCli(testInfo: TestInfo, args: string[], { withObserver = true, jsonOutputFile = '' } = {}): Promise<CliRun> {
  const cwd = testInfo.outputPath('project');
  mkdirSync(cwd, { recursive: true });
  // Without its own package.json, Playwright would use, and empty, the repo's test-results.
  writeFileSync(join(cwd, 'package.json'), '{}');
  writeFileSync(join(cwd, 'example.spec.mjs'), SPEC);
  writeFileSync(join(cwd, 'mobilewright.config.mjs'), CONFIG);

  const env: NodeJS.ProcessEnv = { ...process.env, MOBILEWRIGHT_DISABLE_TELEMETRY: '1', WITH_OBSERVER: withObserver ? '1' : '' };
  for (const name of ['FILE', 'DIR', 'NAME']) {
    delete env[`PLAYWRIGHT_JSON_OUTPUT_${name}`];
  }
  if (jsonOutputFile) {
    env['PLAYWRIGHT_JSON_OUTPUT_FILE'] = jsonOutputFile;
  }
  const { stdout } = await run(process.execPath, [CLI, 'test', ...args], { cwd, env });

  const log = join(cwd, 'observer.jsonl');
  const lines = existsSync(log) ? readFileSync(log, 'utf8').trim().split('\n') : [];
  const inputs = ['package.json', 'example.spec.mjs', 'mobilewright.config.mjs', 'observer.jsonl', 'test-results'];
  return {
    stdout,
    observed: lines.map((line) => JSON.parse(line) as unknown),
    files: readdirSync(cwd).filter((name) => !inputs.includes(name)),
  };
}

test('the driver observer receives the run once when no --reporter is given', async ({}, testInfo) => {
  const { observed } = await runCli(testInfo, []);
  expect(observed).toEqual(FULL_RUN);
});

for (const { reporter, files } of [
  { reporter: 'list', files: [] },
  { reporter: 'html', files: ['mobilewright-report'] },
  { reporter: 'json', files: [] },
  { reporter: 'list,json,html', files: ['mobilewright-report'] },
]) {
  test(`--reporter ${reporter} keeps the driver observer and writes only its own output`, async ({}, testInfo) => {
    const result = await runCli(testInfo, ['--reporter', reporter]);
    expect(result.observed).toEqual(FULL_RUN);
    expect(result.files).toEqual(files);
  });
}

for (const { reporter, files } of [
  { reporter: 'list', files: [] },
  { reporter: 'json', files: ['results.json'] },
]) {
  test(`--reporter ${reporter} with PLAYWRIGHT_JSON_OUTPUT_FILE keeps the observer and writes only its own output`, async ({}, testInfo) => {
    const result = await runCli(testInfo, ['--reporter', reporter], { jsonOutputFile: 'results.json' });
    expect(result.observed).toEqual(FULL_RUN);
    expect(result.files).toEqual(files);
  });
}

test('--reporter json prints only the JSON report', async ({}, testInfo) => {
  const { stdout } = await runCli(testInfo, ['--reporter', 'json']);
  expect(JSON.parse(stdout)).toMatchObject({ stats: { expected: 1 } });
});

test('--reporter adds nothing for a driver without an observer', async ({}, testInfo) => {
  const { stdout } = await runCli(testInfo, ['--reporter', 'json'], { withObserver: false });
  expect(JSON.parse(stdout)).toMatchObject({ config: { reporter: [['json']] } });
});

test('--list with --reporter does not report a run to the driver observer', async ({}, testInfo) => {
  const { observed } = await runCli(testInfo, ['--list', '--reporter', 'json']);
  expect(observed).toEqual([]);
});
