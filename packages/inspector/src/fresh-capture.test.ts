import { test, expect } from '@playwright/test';
// @ts-expect-error: plain browser module without type declarations
import { waitForCaptureFromNow } from '../public/js/fresh-capture.js';

type Outcome = 'ok' | 'fails';

// A stand-in for the Inspector's capture loop: each capture settles when the test says so.
class FakeCaptures {
  startedCount = 0;
  lastSucceededNumber = 0;
  isDeviceActive = true;
  private running: Promise<void> | null = null;
  private settleRunning: ((outcome: Outcome) => void) | null = null;
  /** Outcomes for captures the waiter starts itself; they settle on the next tick. */
  outcomes: Outcome[] = [];

  started = () => this.startedCount;
  lastSucceeded = () => this.lastSucceededNumber;
  inFlight = () => this.running;
  isActive = () => this.isDeviceActive;
  refresh = () => {
    const capture = this.begin();
    const outcome = this.outcomes.shift() ?? 'ok';
    setImmediate(() => this.settle(outcome));
    return capture;
  };

  begin(): Promise<void> {
    const number = ++this.startedCount;
    this.running = new Promise<Outcome>((resolve) => { this.settleRunning = resolve; }).then((outcome) => {
      this.running = null;
      if (outcome === 'ok') {
        this.lastSucceededNumber = number;
      }
    });
    return this.running;
  }

  settle(outcome: Outcome): void {
    this.settleRunning?.(outcome);
  }
}

const noWaiting = { retryDelayMs: 1 };

test('a capture already in flight does not count: it may predate the action', async () => {
  const captures = new FakeCaptures();
  void captures.begin();

  const waiting = waitForCaptureFromNow(captures, noWaiting);
  captures.settle('ok');

  await expect(waiting).resolves.toBe(true);
  expect(captures.startedCount).toBe(2);
  expect(captures.lastSucceededNumber).toBe(2);
});

test('a capture that fails does not count: another one is taken', async () => {
  const captures = new FakeCaptures();
  captures.outcomes = ['fails', 'fails', 'ok'];

  await expect(waitForCaptureFromNow(captures, noWaiting)).resolves.toBe(true);
  expect(captures.startedCount).toBe(3);
});

test('an older capture that fails is followed by a fresh one', async () => {
  const captures = new FakeCaptures();
  void captures.begin();

  const waiting = waitForCaptureFromNow(captures, noWaiting);
  captures.settle('fails');

  await expect(waiting).resolves.toBe(true);
  expect(captures.lastSucceededNumber).toBe(2);
});

test('gives up when the device goes away', async () => {
  const captures = new FakeCaptures();
  captures.isDeviceActive = false;

  await expect(waitForCaptureFromNow(captures, noWaiting)).resolves.toBe(false);
  expect(captures.startedCount).toBe(0);
});

test('gives up when no capture succeeds in time', async () => {
  const captures = new FakeCaptures();
  captures.outcomes = Array<Outcome>(50).fill('fails');
  let clock = 0;

  const isFresh = await waitForCaptureFromNow(captures, { timeoutMs: 1000, retryDelayMs: 300, now: () => clock, sleep: async (ms: number) => { clock += ms; } });

  expect(isFresh).toBe(false);
  expect(captures.startedCount).toBeLessThan(10);
});
