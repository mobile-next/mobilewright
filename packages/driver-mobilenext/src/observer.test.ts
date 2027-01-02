import { test, expect } from '@playwright/test';
import { writeFileSync, mkdtempSync, rmSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import type { TestInfo, TestResultInfo, TestStepInfo, RunResultInfo } from '@mobilewright/protocol';
import { MobileNextTestObserver } from './observer.js';
import type { UploadTestResultParams, CreateTestResultParams, FinishTestResultParams } from './upload-client.js';

function makeTempResultsFile(content: string = '{}'): { path: string; cleanup: () => void } {
  const dir = mkdtempSync(join(tmpdir(), 'mw-observer-test-'));
  const filePath = join(dir, 'results.json');
  writeFileSync(filePath, content);
  return { path: filePath, cleanup: () => rmSync(dir, { recursive: true }) };
}

/** Builds a `RunResultInfo` whose `jsonReport()` reads the given file (sync, wrapped as a Promise). */
function runResultReadingFile(path: string, status: RunResultInfo['status'] = 'passed'): RunResultInfo {
  return {
    status,
    startTime: new Date(),
    duration: 1000,
    jsonReport: () => Promise.resolve(JSON.parse(readFileSync(path, 'utf8')) as unknown),
  };
}

function runResultWithoutReport(status: RunResultInfo['status'] = 'passed'): RunResultInfo {
  return { status, startTime: new Date(), duration: 1000 };
}

/** Collects what `fn` writes to stdout and stderr instead of printing it. */
async function captureOutput(fn: () => Promise<void>): Promise<{ stdout: string; stderr: string }> {
  const output = { stdout: '', stderr: '' };
  const original = { stdout: process.stdout.write, stderr: process.stderr.write };
  for (const name of ['stdout', 'stderr'] as const) {
    process[name].write = (chunk: string | Uint8Array) => {
      output[name] += chunk.toString();
      return true;
    };
  }
  try {
    await fn();
  } finally {
    process.stdout.write = original.stdout;
    process.stderr.write = original.stderr;
  }
  return output;
}

const passingTestResult: TestResultInfo = { status: 'passed', retry: 0, duration: 5, errors: [], steps: [] };
const failedTestResult: TestResultInfo = { status: 'failed', retry: 0, duration: 5, errors: ['boom'], steps: [] };
const timedOutTestResult: TestResultInfo = { status: 'timedOut', retry: 0, duration: 5, errors: [], steps: [] };
const testInfo: TestInfo = { id: 'spec-1', title: 'a test', titlePath: ['example.spec.ts', 'a test'] };

test('does not upload when uploadReport is on-failure and no tests failed', async () => {
  let uploadCalled = false;
  const spyUpload = async (_params: UploadTestResultParams) => {
    uploadCalled = true;
    return { url: 'file:///tmp/fake' };
  };

  const observer = new MobileNextTestObserver({
    apiKey: 'key',
    testResult: { uploadReport: 'on-failure' },
    _uploadFn: spyUpload,
  });

  await observer.onRunStart({ totalTests: 1 });
  await observer.onRunEnd(runResultWithoutReport('passed'));
  expect(uploadCalled).toBe(false);
});

test('uploads when uploadReport is on-failure and a test failed', async () => {
  const { path, cleanup } = makeTempResultsFile();
  let uploadCalled = false;
  const spyUpload = async (_params: UploadTestResultParams) => {
    uploadCalled = true;
    return { url: 'file:///tmp/fake' };
  };

  const observer = new MobileNextTestObserver({
    apiKey: 'key',
    testResult: { uploadReport: 'on-failure' },
    _uploadFn: spyUpload,
  });

  await observer.onRunStart({ totalTests: 1 });
  observer.onTestEnd(testInfo, failedTestResult);
  await observer.onRunEnd(runResultReadingFile(path, 'failed'));
  expect(uploadCalled).toBe(true);
  cleanup();
});

test('uploads when uploadReport is on-failure and a test timed out', async () => {
  const { path, cleanup } = makeTempResultsFile();
  let uploadCalled = false;
  const spyUpload = async (_params: UploadTestResultParams) => {
    uploadCalled = true;
    return { url: 'file:///tmp/fake' };
  };

  const observer = new MobileNextTestObserver({
    apiKey: 'key',
    testResult: { uploadReport: 'on-failure' },
    _uploadFn: spyUpload,
  });

  await observer.onRunStart({ totalTests: 1 });
  observer.onTestEnd(testInfo, timedOutTestResult);
  await observer.onRunEnd(runResultReadingFile(path, 'failed'));
  expect(uploadCalled).toBe(true);
  cleanup();
});

test('uploads by default when uploadReport is not set', async () => {
  const { path, cleanup } = makeTempResultsFile();
  let uploadCalled = false;
  const spyUpload = async (_params: UploadTestResultParams) => {
    uploadCalled = true;
    return { url: 'file:///tmp/fake' };
  };

  const observer = new MobileNextTestObserver({
    apiKey: 'key',
    testResult: {},
    _createFn: makeLiveSpies({ createFails: true }).createFn,
    _uploadFn: spyUpload,
  });

  await observer.onRunStart({ totalTests: 1 });
  await observer.onRunEnd(runResultReadingFile(path));
  expect(uploadCalled).toBe(true);
  cleanup();
});

test('always uploads when uploadReport is on regardless of test outcomes', async () => {
  const { path, cleanup } = makeTempResultsFile();
  let uploadCalled = false;
  const spyUpload = async (_params: UploadTestResultParams) => {
    uploadCalled = true;
    return { url: 'file:///tmp/fake' };
  };

  const observer = new MobileNextTestObserver({
    apiKey: 'key',
    testResult: { uploadReport: 'on' },
    _createFn: makeLiveSpies({ createFails: true }).createFn,
    _uploadFn: spyUpload,
  });

  await observer.onRunStart({ totalTests: 1 });
  observer.onTestEnd(testInfo, passingTestResult);
  await observer.onRunEnd(runResultReadingFile(path));
  expect(uploadCalled).toBe(true);
  cleanup();
});

test('does not upload when uploadReport is off', async () => {
  let uploadCalled = false;
  const spyUpload = async (_params: UploadTestResultParams) => {
    uploadCalled = true;
    return { url: 'file:///tmp/fake' };
  };

  const observer = new MobileNextTestObserver({
    apiKey: 'key',
    testResult: { uploadReport: 'off' },
    _uploadFn: spyUpload,
  });

  await observer.onRunStart({ totalTests: 1 });
  await observer.onRunEnd(runResultWithoutReport('passed'));
  expect(uploadCalled).toBe(false);
});

test('does not upload when no tests were collected', async () => {
  let uploadCalled = false;
  const spyUpload = async (_params: UploadTestResultParams) => {
    uploadCalled = true;
    return { url: 'file:///tmp/fake' };
  };

  const observer = new MobileNextTestObserver({
    apiKey: 'key',
    testResult: { uploadReport: 'on' },
    _uploadFn: spyUpload,
  });

  await observer.onRunStart({ totalTests: 0 });
  await observer.onRunEnd(runResultWithoutReport('failed'));
  expect(uploadCalled).toBe(false);
});

test('does not upload when onRunStart was never called', async () => {
  let uploadCalled = false;
  const spyUpload = async (_params: UploadTestResultParams) => {
    uploadCalled = true;
    return { url: 'file:///tmp/fake' };
  };

  const observer = new MobileNextTestObserver({
    apiKey: 'key',
    testResult: { uploadReport: 'on' },
    _uploadFn: spyUpload,
  });

  await observer.onRunEnd(runResultWithoutReport('failed'));
  expect(uploadCalled).toBe(false);
});

test('warns and skips the upload when no JSON report is available', async () => {
  let uploadCalled = false;
  const spyUpload = async (_params: UploadTestResultParams) => {
    uploadCalled = true;
    return { url: 'file:///tmp/fake' };
  };

  const observer = new MobileNextTestObserver({
    apiKey: 'key',
    testResult: { uploadReport: 'on' },
    _createFn: makeLiveSpies({ createFails: true }).createFn,
    _uploadFn: spyUpload,
  });

  await observer.onRunStart({ totalTests: 1 });
  await observer.onRunEnd(runResultWithoutReport('passed'));
  expect(uploadCalled).toBe(false);
});

test('passes apiKey, name, tags, environment, report, and userAgent to upload function', async () => {
  const reportContent = JSON.stringify({
    suites: [],
    config: {
      metadata: {
        gitCommit: {
          hash: 'abc123def456',
          subject: 'test: add upload reporter',
          author: { name: 'Test Author', email: 'test@example.com', time: 1700000000 },
          branch: 'main',
        },
      },
    },
  });
  const { path, cleanup } = makeTempResultsFile(reportContent);
  let capturedParams: UploadTestResultParams | undefined;
  const spyUpload = async (params: UploadTestResultParams) => {
    capturedParams = params;
    return { url: 'file:///tmp/fake' };
  };

  const observer = new MobileNextTestObserver({
    apiKey: 'my-secret-key',
    testResult: {
      uploadReport: 'on',
      name: 'Nightly Suite',
      tags: ['ci', 'nightly'],
      environment: 'staging',
    },
    _createFn: makeLiveSpies({ createFails: true }).createFn,
    _uploadFn: spyUpload,
  });

  await observer.onRunStart({ totalTests: 1 });
  await observer.onRunEnd(runResultReadingFile(path));

  expect(capturedParams?.apiKey).toBe('my-secret-key');
  expect(capturedParams?.name).toBe('Nightly Suite');
  expect(capturedParams?.tags).toEqual(['ci', 'nightly']);
  expect(capturedParams?.environment).toBe('staging');
  expect(capturedParams?.userAgent).toMatch(/^mobilewright\//);
  expect(capturedParams?.report).toEqual(JSON.parse(reportContent));
  expect(capturedParams?.gitInfo).toEqual({
    commitSha: 'abc123def456',
    commitMessage: 'test: add upload reporter',
    authorName: 'Test Author',
    branch: 'main',
  });
  cleanup();
});

test('does not throw when upload function rejects', async () => {
  const { path, cleanup } = makeTempResultsFile();
  const failingUpload = async (_params: UploadTestResultParams): Promise<{ url: string }> => {
    throw new Error('network error');
  };

  const observer = new MobileNextTestObserver({
    apiKey: 'key',
    testResult: { uploadReport: 'on' },
    _createFn: makeLiveSpies({ createFails: true }).createFn,
    _uploadFn: failingUpload,
  });

  await observer.onRunStart({ totalTests: 1 });
  await expect(observer.onRunEnd(runResultReadingFile(path))).resolves.not.toThrow();
  cleanup();
});

test('injects extracted source snippets into the uploaded report at the matching step', async () => {
  const sourceDir = mkdtempSync(join(tmpdir(), 'mw-observer-src-'));
  const sourceFile = join(sourceDir, 'example.spec.ts');
  writeFileSync(sourceFile, ['line1', 'line2', 'await page.tap(\'#button\');', 'line4'].join('\n'));

  const reportContent = JSON.stringify({
    suites: [
      {
        specs: [
          {
            id: 'spec-1',
            tests: [
              {
                results: [
                  {
                    retry: 0,
                    steps: [{ title: 'tap', duration: 5, steps: [] }],
                  },
                ],
              },
            ],
          },
        ],
      },
    ],
  });
  const { path, cleanup } = makeTempResultsFile(reportContent);

  let capturedParams: UploadTestResultParams | undefined;
  const spyUpload = async (params: UploadTestResultParams) => {
    capturedParams = params;
    return { url: 'file:///tmp/fake' };
  };

  const observer = new MobileNextTestObserver({
    apiKey: 'key',
    testResult: { uploadReport: 'on' },
    _createFn: makeLiveSpies({ createFails: true }).createFn,
    _uploadFn: spyUpload,
  });

  const tapStep: TestStepInfo = {
    title: 'tap',
    category: 'test.step',
    duration: 5,
    location: { file: sourceFile, line: 3, column: 1 },
    steps: [],
  };
  const result: TestResultInfo = { status: 'passed', retry: 0, duration: 5, errors: [], steps: [tapStep] };

  await observer.onRunStart({ totalTests: 1 });
  observer.onTestEnd({ id: 'spec-1', title: 'tap', titlePath: ['example.spec.ts', 'tap'] }, result);
  await observer.onRunEnd(runResultReadingFile(path));

  type UploadedStep = { title: string; snippet?: string };
  type UploadedReport = { suites: Array<{ specs: Array<{ tests: Array<{ results: Array<{ steps: UploadedStep[] }> }> }> }> };
  const uploadedReport = capturedParams?.report as unknown as UploadedReport;
  const injectedStep = uploadedReport.suites[0]!.specs[0]!.tests[0]!.results[0]!.steps[0]!;
  expect(injectedStep.snippet).toContain('await page.tap(\'#button\');');

  cleanup();
  rmSync(sourceDir, { recursive: true });
});

type UploadedSnippetStep = { title: string; snippet?: string; steps?: UploadedSnippetStep[] };
type UploadedSnippetReport = {
  suites: Array<{ specs: Array<{ tests: Array<{ results: Array<{ steps: UploadedSnippetStep[] }> }> }> }>;
};

/** A step the reporter saw, located at a 1-based line of `file`. */
function stepAt(file: string, line: number, title: string, category = 'test.step', steps: TestStepInfo[] = []): TestStepInfo {
  return { title, category, duration: 5, location: { file, line, column: 1 }, steps };
}

function writeSourceFile(lines: string[]): { file: string; cleanup: () => void } {
  const dir = mkdtempSync(join(tmpdir(), 'mw-observer-src-'));
  const file = join(dir, 'example.spec.ts');
  writeFileSync(file, lines.join('\n'));
  return { file, cleanup: () => rmSync(dir, { recursive: true }) };
}

/** Runs the observer over the given tests and returns the report it uploads. */
async function uploadedReportFor(
  report: unknown,
  ended: Array<{ test: TestInfo; steps: TestStepInfo[] }>,
): Promise<UploadedSnippetReport> {
  const { path, cleanup } = makeTempResultsFile(JSON.stringify(report));
  const spies = makeLiveSpies({ createFails: true });
  const observer = new MobileNextTestObserver({
    apiKey: 'key',
    testResult: { uploadReport: 'on' },
    _createFn: spies.createFn,
    _uploadFn: spies.uploadFn,
  });

  await observer.onRunStart({ totalTests: ended.length });
  for (const { test: endedTest, steps } of ended) {
    observer.onTestEnd(endedTest, { status: 'passed', retry: 0, duration: 5, errors: [], steps });
  }
  await observer.onRunEnd(runResultReadingFile(path));
  cleanup();

  return spies.uploaded[0]!.report as unknown as UploadedSnippetReport;
}

test('gives each step its own snippet when a beforeEach hook ran steps first', async () => {
  const source = writeSourceFile([
    'test.beforeEach(async () => {',
    '  await device.openUrl(URL);',
    '});',
    'test(\'taps\', async () => {',
    '  await device.route(API, handler);',
    '  await button.tap();',
    '});',
  ]);

  // Playwright's JSON report leaves out the hook and the steps inside it.
  const report = {
    suites: [{
      title: 'example.spec.ts',
      specs: [{
        id: 'spec-1',
        title: 'taps',
        tests: [{
          projectName: 'android',
          results: [{ retry: 0, steps: [{ title: 'device.route()', duration: 5 }, { title: 'locator.tap()', duration: 5 }] }],
        }],
      }],
    }],
  };
  const beforeHooks = stepAt(source.file, 1, 'Before Hooks', 'hook', [
    stepAt(source.file, 1, 'beforeEach hook', 'hook', [stepAt(source.file, 2, 'device.openUrl()')]),
  ]);
  const steps = [beforeHooks, stepAt(source.file, 5, 'device.route()'), stepAt(source.file, 6, 'locator.tap()')];

  const uploaded = await uploadedReportFor(report, [
    { test: { id: 'spec-1', title: 'taps', titlePath: ['', 'android', 'example.spec.ts', 'taps'] }, steps },
  ]);
  source.cleanup();

  const [routeStep, tapStep] = uploaded.suites[0]!.specs[0]!.tests[0]!.results[0]!.steps;
  expect(routeStep!.snippet).toContain('> 5 |   await device.route(API, handler);');
  expect(tapStep!.snippet).toContain('> 6 |   await button.tap();');
});

test('gives nested steps their own snippets, skipping expect and API steps between them', async () => {
  const source = writeSourceFile([
    'test(\'nests\', async () => {',
    '  await test.step(\'outer\', async () => {',
    '    await expect(1).toBe(1);',
    '    await button.tap();',
    '  });',
    '});',
  ]);

  const report = {
    suites: [{
      title: 'example.spec.ts',
      specs: [{
        id: 'spec-1',
        title: 'nests',
        tests: [{
          projectName: 'android',
          results: [{ retry: 0, steps: [{ title: 'outer', duration: 5, steps: [{ title: 'locator.tap()', duration: 5 }] }] }],
        }],
      }],
    }],
  };
  const outer = stepAt(source.file, 2, 'outer', 'test.step', [
    stepAt(source.file, 3, 'toBe', 'expect'),
    stepAt(source.file, 4, 'locator.tap()'),
  ]);

  const uploaded = await uploadedReportFor(report, [
    { test: { id: 'spec-1', title: 'nests', titlePath: ['', 'android', 'example.spec.ts', 'nests'] }, steps: [outer] },
  ]);
  source.cleanup();

  const outerStep = uploaded.suites[0]!.specs[0]!.tests[0]!.results[0]!.steps[0]!;
  expect(outerStep.snippet).toContain('> 2 |   await test.step(\'outer\', async () => {');
  expect(outerStep.steps![0]!.snippet).toContain('> 4 |     await button.tap();');
});

test('gives each project its own snippets when one spec ran on two projects', async () => {
  const source = writeSourceFile([
    'test(\'taps\', async () => {',
    '  if (android) await androidButton.tap();',
    '  if (ios) await iosButton.tap();',
    '});',
  ]);

  // Playwright's JSON report merges the projects of a spec under the first project's id.
  const report = {
    suites: [{
      title: 'example.spec.ts',
      specs: [{
        id: 'id-android',
        title: 'taps',
        tests: [
          { projectName: 'android', results: [{ retry: 0, steps: [{ title: 'locator.tap()', duration: 5 }] }] },
          { projectName: 'ios', results: [{ retry: 0, steps: [{ title: 'locator.tap()', duration: 5 }] }] },
        ],
      }],
    }],
  };

  const uploaded = await uploadedReportFor(report, [
    {
      test: { id: 'id-android', title: 'taps', titlePath: ['', 'android', 'example.spec.ts', 'taps'] },
      steps: [stepAt(source.file, 2, 'locator.tap()')],
    },
    {
      test: { id: 'id-ios', title: 'taps', titlePath: ['', 'ios', 'example.spec.ts', 'taps'] },
      steps: [stepAt(source.file, 3, 'locator.tap()')],
    },
  ]);
  source.cleanup();

  const [androidTest, iosTest] = uploaded.suites[0]!.specs[0]!.tests;
  expect(androidTest!.results[0]!.steps[0]!.snippet).toContain('> 2 |   if (android) await androidButton.tap();');
  expect(iosTest!.results[0]!.steps[0]!.snippet).toContain('> 3 |   if (ios) await iosButton.tap();');
});

test('keeps the snippets of each repetition when a test runs with repeatEach', async () => {
  const source = writeSourceFile([
    'test(\'taps\', async () => {',
    '  await button.tap();',
    '});',
  ]);

  // Repetitions share project, titles and retry; the report lists them in order under one spec.
  const report = {
    suites: [{
      title: 'example.spec.ts',
      specs: [{
        id: 'id-repeat-0',
        title: 'taps',
        tests: [
          { projectName: 'android', results: [{ retry: 0, steps: [{ title: 'locator.tap()', duration: 5 }] }] },
          { projectName: 'android', results: [{ retry: 0 }] },
        ],
      }],
    }],
  };
  const titlePath = ['', 'android', 'example.spec.ts', 'taps'];

  // The second repetition failed before any step, and ended last.
  const uploaded = await uploadedReportFor(report, [
    { test: { id: 'id-repeat-0', title: 'taps', titlePath, repeatEachIndex: 0 }, steps: [stepAt(source.file, 2, 'locator.tap()')] },
    { test: { id: 'id-repeat-1', title: 'taps', titlePath, repeatEachIndex: 1 }, steps: [] },
  ]);
  source.cleanup();

  const firstRepetition = uploaded.suites[0]!.specs[0]!.tests[0]!;
  expect(firstRepetition.results[0]!.steps[0]!.snippet).toContain('> 2 |   await button.tap();');
});

test('falls back to the test id when two projects have the same name', async () => {
  const source = writeSourceFile([
    'test(\'taps\', async () => {',
    '  await firstButton.tap();',
    '  await secondButton.tap();',
    '});',
  ]);

  // Same-named projects give their tests one title path; only the id tells them apart.
  const report = {
    suites: [{
      title: 'example.spec.ts',
      specs: [{
        id: 'id-first',
        title: 'taps',
        tests: [{ projectName: 'phone', results: [{ retry: 0, steps: [{ title: 'locator.tap()', duration: 5 }] }] }],
      }],
    }],
  };
  const titlePath = ['', 'phone', 'example.spec.ts', 'taps'];

  const uploaded = await uploadedReportFor(report, [
    { test: { id: 'id-first', title: 'taps', titlePath }, steps: [stepAt(source.file, 2, 'locator.tap()')] },
    { test: { id: 'id-second', title: 'taps', titlePath }, steps: [stepAt(source.file, 3, 'locator.tap()')] },
  ]);
  source.cleanup();

  const step = uploaded.suites[0]!.specs[0]!.tests[0]!.results[0]!.steps[0]!;
  expect(step.snippet).toContain('> 2 |   await firstButton.tap();');
});

type LiveSpies = {
  created: CreateTestResultParams[];
  finished: FinishTestResultParams[];
  uploaded: UploadTestResultParams[];
  createFn: (params: CreateTestResultParams) => Promise<{ id: string; url: string }>;
  finishFn: (params: FinishTestResultParams) => Promise<{ url: string }>;
  uploadFn: (params: UploadTestResultParams) => Promise<{ url: string }>;
};

function makeLiveSpies(options: { createFails?: boolean } = {}): LiveSpies {
  const spies: LiveSpies = {
    created: [], finished: [], uploaded: [],
    createFn: async (params) => {
      if (options.createFails) {
        throw new Error('create failed');
      }
      spies.created.push(params);
      return { id: 'live-1', url: 'file:///tmp/live-1' };
    },
    finishFn: async (params) => {
      spies.finished.push(params);
      return { url: 'file:///tmp/live-1' };
    },
    uploadFn: async (params) => {
      spies.uploaded.push(params);
      return { url: 'file:///tmp/fake' };
    },
  };
  return spies;
}

const runMetadata = { gitCommit: { hash: 'abc123', branch: 'main', subject: 'feat: x', author: { name: 'Ann' } } };

test('creates a running test result at run start with git info from metadata', async () => {
  const spies = makeLiveSpies();
  const observer = new MobileNextTestObserver({
    apiKey: 'key',
    testResult: { uploadReport: 'on', name: 'Nightly', tags: ['ci'], environment: 'staging' },
    _createFn: spies.createFn, _finishFn: spies.finishFn, _uploadFn: spies.uploadFn,
  });

  await observer.onRunStart({ totalTests: 1, metadata: runMetadata });

  expect(spies.created).toHaveLength(1);
  expect(spies.created[0]?.name).toBe('Nightly');
  expect(spies.created[0]?.tags).toEqual(['ci']);
  expect(spies.created[0]?.environment).toBe('staging');
  expect(spies.created[0]?.gitInfo).toEqual({ commitSha: 'abc123', branch: 'main', commitMessage: 'feat: x', authorName: 'Ann' });
});

test('finishes the running test result at run end instead of uploading a new one', async () => {
  const { path, cleanup } = makeTempResultsFile(JSON.stringify({ suites: [] }));
  const spies = makeLiveSpies();
  const observer = new MobileNextTestObserver({
    apiKey: 'key',
    testResult: { uploadReport: 'on' },
    _createFn: spies.createFn, _finishFn: spies.finishFn, _uploadFn: spies.uploadFn,
  });

  await observer.onRunStart({ totalTests: 1 });
  await observer.onRunEnd(runResultReadingFile(path, 'passed'));

  expect(spies.uploaded).toHaveLength(0);
  expect(spies.finished).toHaveLength(1);
  expect(spies.finished[0]?.testResultId).toBe('live-1');
  expect(spies.finished[0]?.status).toBeUndefined();
  cleanup();
});

test('marks an interrupted run as errored', async () => {
  const { path, cleanup } = makeTempResultsFile(JSON.stringify({ suites: [] }));
  const spies = makeLiveSpies();
  const observer = new MobileNextTestObserver({
    apiKey: 'key',
    testResult: { uploadReport: 'on' },
    _createFn: spies.createFn, _finishFn: spies.finishFn, _uploadFn: spies.uploadFn,
  });

  await observer.onRunStart({ totalTests: 1 });
  await observer.onRunEnd(runResultReadingFile(path, 'interrupted'));

  expect(spies.finished[0]?.status).toBe('errored');
  cleanup();
});

test('does not create a running result when uploadReport is on-failure', async () => {
  const { path, cleanup } = makeTempResultsFile(JSON.stringify({ suites: [] }));
  const spies = makeLiveSpies();
  const observer = new MobileNextTestObserver({
    apiKey: 'key',
    testResult: { uploadReport: 'on-failure' },
    _createFn: spies.createFn, _finishFn: spies.finishFn, _uploadFn: spies.uploadFn,
  });

  await observer.onRunStart({ totalTests: 1 });
  observer.onTestEnd(testInfo, failedTestResult);
  await observer.onRunEnd(runResultReadingFile(path, 'failed'));

  expect(spies.created).toHaveLength(0);
  expect(spies.uploaded).toHaveLength(1);
  cleanup();
});

test('falls back to a full upload at run end when creating the running result failed', async () => {
  const { path, cleanup } = makeTempResultsFile(JSON.stringify({ suites: [] }));
  const spies = makeLiveSpies({ createFails: true });
  const observer = new MobileNextTestObserver({
    apiKey: 'key',
    testResult: { uploadReport: 'on' },
    _createFn: spies.createFn, _finishFn: spies.finishFn, _uploadFn: spies.uploadFn,
  });

  await observer.onRunStart({ totalTests: 1 });
  await observer.onRunEnd(runResultReadingFile(path, 'passed'));

  expect(spies.finished).toHaveLength(0);
  expect(spies.uploaded).toHaveLength(1);
  cleanup();
});

test('waits for the running result created at start even when onRunStart was not awaited', async () => {
  const { path, cleanup } = makeTempResultsFile(JSON.stringify({ suites: [] }));
  const spies = makeLiveSpies();
  const slowCreate = async (params: CreateTestResultParams) => {
    await new Promise(resolve => setTimeout(resolve, 20));
    return spies.createFn(params);
  };
  const observer = new MobileNextTestObserver({
    apiKey: 'key',
    testResult: { uploadReport: 'on' },
    _createFn: slowCreate, _finishFn: spies.finishFn, _uploadFn: spies.uploadFn,
  });

  void observer.onRunStart({ totalTests: 1 });
  await observer.onRunEnd(runResultReadingFile(path, 'passed'));

  expect(spies.uploaded).toHaveLength(0);
  expect(spies.finished[0]?.testResultId).toBe('live-1');
  cleanup();
});

test('finishes the running test result as errored when no JSON report is available', async () => {
  const spies = makeLiveSpies();
  const observer = new MobileNextTestObserver({
    apiKey: 'key',
    testResult: { uploadReport: 'on' },
    _createFn: spies.createFn, _finishFn: spies.finishFn, _uploadFn: spies.uploadFn,
  });

  await observer.onRunStart({ totalTests: 1 });
  await observer.onRunEnd(runResultWithoutReport('passed'));

  expect(spies.uploaded).toHaveLength(0);
  expect(spies.finished).toHaveLength(1);
  expect(spies.finished[0]?.testResultId).toBe('live-1');
  expect(spies.finished[0]?.status).toBe('errored');
  expect(spies.finished[0]?.report).toEqual({});
});

test('prints the run and report links to stderr, so a report piped from stdout stays intact', async () => {
  const { path, cleanup } = makeTempResultsFile();
  const spies = makeLiveSpies();
  const observer = new MobileNextTestObserver({
    apiKey: 'key',
    testResult: { uploadReport: 'on' },
    _createFn: spies.createFn, _finishFn: spies.finishFn, _uploadFn: spies.uploadFn,
  });

  const { stdout, stderr } = await captureOutput(async () => {
    await observer.onRunStart({ totalTests: 1 });
    await observer.onRunEnd(runResultReadingFile(path, 'passed'));
  });

  expect(stdout).toBe('');
  expect(stderr).toContain('Test run: ');
  expect(stderr).toContain('Report uploaded: ');
  cleanup();
});
