import { test, expect } from '@playwright/test';
import { fileURLToPath, pathToFileURL } from 'node:url';

const MCP_ENTRY_POINT = fileURLToPath(new URL('../index.js', import.meta.url));

// Runs the `mcp` binary's entry point in this process, as `mcp <args>`, and returns what it printed.
// The entry point reads its arguments once, when it is loaded, so this works once per test worker.
async function outputOfRunningMcpWith(args: string[]): Promise<string> {
  const original = {
    argv: process.argv,
    log: console.log,
    exitCode: process.exitCode,
    telemetry: process.env.MOBILEWRIGHT_DISABLE_TELEMETRY,
  };
  const printed: string[] = [];
  process.env.MOBILEWRIGHT_DISABLE_TELEMETRY = '1';
  process.argv = [process.execPath, MCP_ENTRY_POINT, ...args];
  console.log = (line: string) => { printed.push(line); };
  try {
    await import(pathToFileURL(MCP_ENTRY_POINT).href);
  } finally {
    process.argv = original.argv;
    console.log = original.log;
    // doctor sets a failing exit code when a check fails; that must not fail the test run
    process.exitCode = original.exitCode;
    if (original.telemetry === undefined) {
      delete process.env.MOBILEWRIGHT_DISABLE_TELEMETRY;
    } else {
      process.env.MOBILEWRIGHT_DISABLE_TELEMETRY = original.telemetry;
    }
  }
  return printed.join('\n');
}

test('`mcp doctor` prints the mobilewright doctor report', async () => {
  // doctor probes real tools (mobilecli, connected devices), which is slow on a busy runner
  test.setTimeout(120_000);

  const output = await outputOfRunningMcpWith(['doctor', '--json', '--category', 'system']);

  expect(output, '`mcp doctor` printed nothing, so doctor did not run').not.toBe('');
  const report: { checks?: { id: string }[] } = JSON.parse(output);
  const checkIds = report.checks?.map(check => check.id) ?? [];
  expect(checkIds).toContain('mobilecli');
});
