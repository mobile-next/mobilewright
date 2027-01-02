import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import type {
  TestObserver,
  TestInfo,
  TestResultInfo,
  TestStepInfo,
  RunResultInfo,
  TestRunInfo,
  SourceLocation,
} from '@mobilewright/protocol';
import {
  uploadTestResult,
  createTestResult,
  finishTestResult,
  extractGitInfoFromReport,
  extractGitInfoFromMetadata,
  type UploadTestResultParams,
  type CreateTestResultParams,
  type FinishTestResultParams,
  type TestRunStatus,
} from './upload-client.js';

const _require = createRequire(import.meta.url);

export interface MobileNextTestResultConfig {
  /** Upload the test report to mobilenext. 'on' always uploads, 'on-failure' uploads only when a test fails, 'off' disables uploading. Default: 'on'. */
  uploadReport?: 'on' | 'off' | 'on-failure';
  name?: string;
  tags?: string[];
  environment?: string;
}

type UploadFn = (params: UploadTestResultParams) => Promise<{ url: string }>;
type CreateFn = (params: CreateTestResultParams) => Promise<{ id: string; url: string }>;
type FinishFn = (params: FinishTestResultParams) => Promise<{ url: string }>;

export interface MobileNextTestObserverOptions {
  apiKey: string;
  testResult: MobileNextTestResultConfig;
  uploadTimeout?: number;
  _uploadFn?: UploadFn;
  _createFn?: CreateFn;
  _finishFn?: FinishFn;
}

type JsonStep = {
  title: string;
  duration: number;
  error?: unknown;
  steps?: JsonStep[];
  snippet?: string;
};

type JsonTestResult = {
  retry: number;
  steps?: JsonStep[];
};

type JsonTest = {
  projectName?: string;
  results: JsonTestResult[];
};

type JsonSpec = {
  id: string;
  title?: string;
  tests: JsonTest[];
};

type JsonSuite = {
  title?: string;
  suites?: JsonSuite[];
  specs?: JsonSpec[];
};

/** The snippet of a step the JSON report keeps, and of the steps it keeps below it. */
type StepSnippet = {
  snippet: string;
  steps: StepSnippet[];
};

// The only step category Playwright's JSON reporter writes, at every level
// (_serializeTestResult and _serializeTestStep in its json reporter).
const JSON_REPORT_STEP_CATEGORY = 'test.step';

const TITLE_PATH_SEPARATOR = '\u0000';

type JsonReport = {
  suites?: JsonSuite[];
};

// A run that never reached its end is not a test outcome; the server derives
// passed/failed/flaky from the stats for the rest.
function terminalStatus(status: RunResultInfo['status']): TestRunStatus | undefined {
  if (status === 'interrupted' || status === 'timedout') {
    return 'errored';
  }
  return undefined;
}

/**
 * `TestObserver` implementation for `MobileNextDriver`: collects per-step
 * source snippets during the run, then on `onRunEnd` injects them into
 * Playwright's JSON report and uploads it to mobilenext.
 */
export class MobileNextTestObserver implements TestObserver {
  private hasFailed = false;
  private hasTests = false;
  /**
   * Id of the "running" row created at run start; resolves to undefined when not
   * created (on-failure mode, or create failed). A promise because the reporter does
   * not await onRunStart, and a short run can end before the create returns.
   */
  private liveTestResultId: Promise<string | undefined> = Promise.resolve(undefined);
  private readonly options: MobileNextTestObserverOptions;
  /** Snippets of each attempt, by the test's place in the report (project, file, describes, title) and its repetition. */
  private readonly snippetsByTitlePath = new Map<string, StepSnippet[]>();
  /** The test each title-path key belongs to, and the keys two tests share: those cannot tell the tests apart. */
  private readonly testIdByTitlePath = new Map<string, string>();
  private readonly sharedTitlePaths = new Set<string>();
  /** The same, by test id: reports without titles or project names are matched this way. */
  private readonly snippetsById = new Map<string, StepSnippet[]>();
  private readonly sourceCache = new Map<string, string[]>();

  constructor(options: MobileNextTestObserverOptions) {
    this.options = options;
  }

  async onRunStart(run: TestRunInfo): Promise<void> {
    this.hasTests = run.totalTests > 0;
    if (!this.hasTests || this.options.testResult.uploadReport === 'off') {
      return;
    }
    // on-failure cannot know at start whether to upload, so it keeps the one-shot path.
    if (this.options.testResult.uploadReport === 'on-failure') {
      return;
    }
    this.liveTestResultId = this.createLiveRun(run);
    await this.liveTestResultId;
  }

  private async createLiveRun(run: TestRunInfo): Promise<string | undefined> {
    const create = this.options._createFn ?? createTestResult;
    try {
      const created = await create({
        apiKey: this.options.apiKey,
        userAgent: this.userAgent(),
        gitInfo: extractGitInfoFromMetadata(run.metadata),
        name: this.options.testResult.name,
        tags: this.options.testResult.tags,
        environment: this.options.testResult.environment,
        timeout: this.options.uploadTimeout,
      });
      // stderr, because stdout may be carrying a JSON or JUnit report.
      console.error(`\n  Test run: ${created.url}`);
      return created.id;
    } catch (err) {
      console.warn(`\n  [mobilewright] Failed to register test run, will upload at the end: ${err}`);
      return undefined;
    }
  }

  private userAgent(): string {
    const pkg = _require('../package.json') as { version: string };
    return `mobilewright/${pkg.version}`;
  }

  onTestEnd(test: TestInfo, result: TestResultInfo): void {
    if (result.status === 'failed' || result.status === 'timedOut') {
      this.hasFailed = true;
    }
    const snippets = this.collectSnippets(result.steps);
    // titlePath starts with the root suite's empty title; the report has no such level.
    this.rememberByTitlePath(attemptKey(test.titlePath.slice(1), test.repeatEachIndex ?? 0, result.retry), test.id, snippets);
    this.snippetsById.set(`${test.id}:${result.retry}`, snippets);
  }

  async onRunEnd(result: RunResultInfo): Promise<void> {
    if (!this.hasTests) {
      return;
    }
    const { uploadReport } = this.options.testResult;
    if (uploadReport === 'off') {
      return;
    }
    if (uploadReport === 'on-failure' && !this.hasFailed) {
      return;
    }

    const liveId = await this.liveTestResultId;
    const rawReport = await result.jsonReport?.();
    if (!rawReport) {
      console.warn('\n  [mobilewright] No JSON report available; skipping test result upload.');
      if (liveId !== undefined) {
        // Finalize the live run anyway so it never stays "running".
        await this.finishLiveRun(liveId, {} as JsonReport, 'errored').catch((err: unknown) => {
          console.warn(`\n  [mobilewright] Failed to finish test result: ${err}`);
        });
      }
      return;
    }
    const report = rawReport as JsonReport;
    this.injectSnippets(report);

    try {
      const uploadResult = liveId !== undefined
        ? await this.finishLiveRun(liveId, report, terminalStatus(result.status))
        : await this.uploadWholeRun(report);
      console.error(`\n  Report uploaded: ${uploadResult.url}`);
    } catch (err) {
      console.warn(`\n  [mobilewright] Failed to upload test results: ${err}`);
    }
  }

  private finishLiveRun(testResultId: string, report: JsonReport, status: TestRunStatus | undefined): Promise<{ url: string }> {
    const finish = this.options._finishFn ?? finishTestResult;
    return finish({
      apiKey: this.options.apiKey,
      testResultId,
      report: report as Record<string, unknown>,
      status,
      timeout: this.options.uploadTimeout,
    });
  }

  private uploadWholeRun(report: JsonReport): Promise<{ url: string }> {
    const upload = this.options._uploadFn ?? uploadTestResult;
    return upload({
      apiKey: this.options.apiKey,
      report: report as Record<string, unknown>,
      userAgent: this.userAgent(),
      gitInfo: extractGitInfoFromReport(report as Record<string, unknown>),
      name: this.options.testResult.name,
      tags: this.options.testResult.tags,
      environment: this.options.testResult.environment,
      timeout: this.options.uploadTimeout,
    });
  }

  // Two projects may have the same name, and then their tests the same title path.
  // Such a key is given up, so those tests are matched by id as before.
  private rememberByTitlePath(key: string, testId: string, snippets: StepSnippet[]): void {
    const owner = this.testIdByTitlePath.get(key);
    if (owner !== undefined && owner !== testId) {
      this.sharedTitlePaths.add(key);
      this.snippetsByTitlePath.delete(key);
      return;
    }
    if (this.sharedTitlePaths.has(key)) {
      return;
    }
    this.testIdByTitlePath.set(key, testId);
    this.snippetsByTitlePath.set(key, snippets);
  }

  // Keeps the steps the JSON report keeps, in its order, so the two trees line up.
  // A step outside that category is dropped with everything below it: hooks and
  // fixtures, and the steps a beforeEach ran inside them.
  private collectSnippets(steps: TestStepInfo[]): StepSnippet[] {
    return steps
      .filter((step) => step.category === JSON_REPORT_STEP_CATEGORY)
      .map((step) => ({
        snippet: step.location ? this.extractSnippet(step.location) : '',
        steps: this.collectSnippets(step.steps),
      }));
  }

  private extractSnippet(location: SourceLocation): string {
    let lines = this.sourceCache.get(location.file);
    if (!lines) {
      try {
        lines = readFileSync(location.file, 'utf-8').split('\n');
        this.sourceCache.set(location.file, lines);
      } catch {
        return '';
      }
    }
    const line = location.line; // 1-based
    if (line < 2 || line > lines.length) {
      return '';
    }

    const lineNumWidth = String(line + 1).length;
    const pad = (n: number) => String(n).padStart(lineNumWidth, ' ');
    const snippet: string[] = [];
    snippet.push(`  ${pad(line - 1)} | ${lines[line - 2]}`);
    snippet.push(`> ${pad(line)} | ${lines[line - 1]}`);
    // Arrow under the column, accounting for the "> line | " prefix
    const arrowOffset = `  ${pad(line)} | `.length + Math.max(0, location.column - 1);
    snippet.push(' '.repeat(arrowOffset) + '^');
    if (line < lines.length) {
      snippet.push(`  ${pad(line + 1)} | ${lines[line]}`);
    }
    return snippet.join('\n');
  }

  private injectSnippets(report: JsonReport): void {
    for (const suite of report.suites ?? []) {
      this.walkSuite(suite, []);
    }
  }

  private walkSuite(suite: JsonSuite, parentTitles: string[]): void {
    const titles = [...parentTitles, suite.title ?? ''];
    for (const sub of suite.suites ?? []) {
      this.walkSuite(sub, titles);
    }
    for (const spec of suite.specs ?? []) {
      // With repeatEach the report lists a project's repetitions in order under one spec,
      // and says nothing else to tell them apart.
      const repetitionsSeen = new Map<string, number>();
      for (const test of spec.tests) {
        const project = test.projectName ?? '';
        const repeatEachIndex = repetitionsSeen.get(project) ?? 0;
        repetitionsSeen.set(project, repeatEachIndex + 1);

        for (const result of test.results) {
          const snippets = this.snippetsFor(spec, test, result, titles, repeatEachIndex);
          if (result.steps?.length && snippets?.length) {
            this.walkSteps(result.steps, snippets);
          }
        }
      }
    }
  }

  // The report merges the projects of a spec under the first project's id, so the id
  // alone would give every project the first one's snippets. The title path, which
  // starts with the project, tells them apart.
  private snippetsFor(
    spec: JsonSpec,
    test: JsonTest,
    result: JsonTestResult,
    suiteTitles: string[],
    repeatEachIndex: number,
  ): StepSnippet[] | undefined {
    const titlePath = [test.projectName ?? '', ...suiteTitles, spec.title ?? ''];
    const byTitlePath = this.snippetsByTitlePath.get(attemptKey(titlePath, repeatEachIndex, result.retry));
    return byTitlePath ?? this.snippetsById.get(`${spec.id}:${result.retry}`);
  }

  // Both trees hold the same steps in the same order: pair them by position at each level.
  private walkSteps(steps: JsonStep[], snippets: StepSnippet[]): void {
    steps.forEach((step, index) => {
      const match = snippets[index];
      if (!match) {
        return;
      }
      if (match.snippet) {
        step.snippet = match.snippet;
      }
      if (step.steps?.length) {
        this.walkSteps(step.steps, match.steps);
      }
    });
  }
}

function attemptKey(titlePath: string[], repeatEachIndex: number, retry: number): string {
  return `${titlePath.join(TITLE_PATH_SEPARATOR)}:${repeatEachIndex}:${retry}`;
}
