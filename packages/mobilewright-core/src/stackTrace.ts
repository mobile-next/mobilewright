import { fileURLToPath } from 'node:url';
import * as path from 'node:path';

// Monorepo:  packages/mobilewright-core/src/stackTrace.ts -> packages/
// Installed: node_modules/@mobilewright/core/dist/stackTrace.js -> node_modules/@mobilewright/
const FRAMEWORK_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..');

export function filterStack(stack: string | undefined): string | undefined {
  if (!stack || process.env.MWDEBUGIMPL) {
    return stack;
  }

  const [head, ...frames] = stack.split('\n');
  const kept = frames.filter(line => !line.includes(FRAMEWORK_ROOT));
  return [head, ...kept].join('\n');
}

export type StepLocation = { file: string; line: number; column: number };

// Step reporter callback — structurally identical to locator.ts's StepFn,
// declared here to keep this module free of a dependency on locator.ts.
type StepReporter = (
  title: string,
  fn: () => Promise<unknown>,
  location: StepLocation | undefined,
  details?: StepDetails,
) => Promise<unknown>;

// What a step acted on, next to its title. The names are Playwright's: the `subtitle` and
// `params` options of test.step() (since 1.63), which reports show beside the title.
export type StepDetails = {
  /** The target of the step: a locator, a URL, a bundle id. */
  subtitle?: string;
  /** The step's arguments by name, e.g. { locator, value }. */
  params?: Record<string, unknown>;
};

// Run `fn` as a reporter step when a step function is set, capturing the
// caller's source location; otherwise run it directly. Shared by Locator,
// Page, WebLocator and the expect assertions so the wrapping lives in one place.
export function runStep<T>(
  stepFn: StepReporter | null | undefined,
  title: string,
  fn: () => Promise<T>,
  details?: StepDetails,
): Promise<T> {
  if (!stepFn) {
    return fn();
  }
  const location = captureLocation();
  return stepFn(title, fn as () => Promise<unknown>, location, details) as Promise<T>;
}

// How typed text appears in a step title. Step titles are written to reports
// and uploaded, so a masked value is replaced before it gets there.
export function typedTextInTitle(text: string, mask: boolean | undefined): string {
  return mask ? '***' : JSON.stringify(text);
}

export function captureLocation(): StepLocation | undefined {
  const frames = (new Error().stack ?? '').split('\n').slice(1);
  const userFrame = frames.find(line => line.includes('    at ') && !line.includes(FRAMEWORK_ROOT));
  if (!userFrame) {
    return undefined;
  }
  const m = userFrame.match(/at (?:.*? \()?(.+):(\d+):(\d+)\)?$/);
  if (!m) {
    return undefined;
  }
  let file = m[1];
  if (file.startsWith('file:///')) {
    try {
      file = fileURLToPath(file);
    } catch {
      return undefined;
    }
  }
  return { file, line: +m[2], column: +m[3] };
}
