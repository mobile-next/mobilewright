import {
  expect as playwrightExpect,
  test as playwrightTest,
  type TestInfo,
  type TestType,
  type PlaywrightTestArgs,
  type PlaywrightTestOptions,
  type PlaywrightWorkerArgs,
  type PlaywrightWorkerOptions,
} from '@playwright/test';
import { createWriteStream } from 'node:fs';
import { mkdir, unlink } from 'node:fs/promises';
import { dirname } from 'node:path';
import { pipeline } from 'node:stream/promises';
import { Readable } from 'node:stream';
import createDebug from 'debug';
import {
  createDevicePoolClient,
  connectDevice,
  loadConfig,
  type DevicePoolClient,
  type AllocationCriteria,
  type AllocationHandle,
  terminateAppIfRunning,
} from 'mobilewright';
import { expect, ExpectError, setSoftFailureHandler, setDefaultStepFn, setScreenshotMatcher } from '@mobilewright/core';
import type { App, Device, Screen, ScreenshotAssertion, StepFn } from '@mobilewright/core';
import { playwrightReceiverFor } from './screenshot-matcher.js';
import {
  assertValidZipFile,
  isRemoteAppReference,
  mergeDeviceConfig,
  assertSupportedPlatform,
  requireBundleIdForApp,
  annotationsForDevice,
  connectOptionsFor,
  allocationTimeoutFor,
  videoPlan,
  shouldAttachScreenshot,
  parseViewTreeOption,
  resolveInstallAppPaths,
  devicePlatformIn,
  snapshotSuffixFor,
} from './fixture-helpers.js';

const debug = createDebug('mw:test:fixtures');

// Playwright 1.64 added a `screen` option (the browser's screen size). Mobilewright's
// `screen` fixture replaces it, so the base we extend leaves Playwright's out.
type PlaywrightTestFixturesWithoutScreen = Omit<PlaywrightTestArgs & PlaywrightTestOptions, 'screen'>;
const base: TestType<PlaywrightTestFixturesWithoutScreen, PlaywrightWorkerArgs & PlaywrightWorkerOptions> = playwrightTest;

function createStepFn(): StepFn {
  return (title, fn, location) => (base.step as any)(title, fn, { location });
}

// same private Playwright API its own expect.soft goes through
interface SoftFailureReporter {
  _failWithError(error: Error): void;
}

// Mark the test failed and record the error, but keep running.
function failTestAndContinue(error: Error): void {
  (base.info() as unknown as SoftFailureReporter)._failWithError(error);
}

// expect.soft()
setSoftFailureHandler(failTestAndContinue);

// The one Playwright matcher called on the stand-in page and locator. Playwright types expect() of a
// Page or Locator only, and the stand-ins are neither, so this is the boundary where the types meet.
interface PlaywrightScreenshotAssertions {
  toHaveScreenshot(...args: unknown[]): Promise<void>;
  not: PlaywrightScreenshotAssertions;
}

// toHaveScreenshot() is Playwright's own matcher: it names, stores, updates (--update-snapshots) and
// compares the snapshot, and attaches expected, actual and diff. Mobilewright only takes the screenshots.
// Where a browser test has the host's platform in the file name, this has the device's: the screenshot
// depends on the device, not on the machine running the test.
async function matchWithPlaywright({ target, nameOrOptions, options, negated, timeout }: ScreenshotAssertion): Promise<void> {
  const testInfo = base.info();
  const receiver: PlaywrightScreenshotAssertions = playwrightExpect.configure({ timeout })(playwrightReceiverFor(target)) as unknown as PlaywrightScreenshotAssertions;
  const assertions = negated ? receiver.not : receiver;
  const args = nameOrOptions === undefined ? [options ?? {}] : [nameOrOptions, options ?? {}];
  const hostSuffix = testInfo.snapshotSuffix;
  const errorsBefore = testInfo.errors.length;
  // the matcher reads the suffix before its first await; restored once it is done, so a snapshot
  // taken with Playwright's own expect in the same test keeps the host's suffix
  testInfo.snapshotSuffix = snapshotSuffixFor(testInfo.project.name, devicePlatformIn(testInfo.annotations)) ?? hostSuffix;
  try {
    await assertions.toHaveScreenshot(...args);
  } finally {
    testInfo.snapshotSuffix = hostSuffix;
  }
  // Playwright writes a missing snapshot and fails the test without throwing, pointing at this file.
  // Report it again as an ExpectError, which points at the test's own toHaveScreenshot() line.
  for (const error of testInfo.errors.splice(errorsBefore)) {
    // the recorded message starts with the name of the error it came from
    failTestAndContinue(new ExpectError((error.message ?? '').replace(/^Error: /, '')));
  }
}

setScreenshotMatcher(matchWithPlaywright);

async function attachVideo(testInfo: TestInfo, url: string | undefined, localPath: string): Promise<void> {
  if (url) {
    const response = await fetch(url);
    if (!response.ok) {
      throw new Error(`Failed to download recording: ${response.status} ${response.statusText}`);
    }
    await pipeline(Readable.fromWeb(response.body!), createWriteStream(localPath));
  }
  await testInfo.attach('video', { path: localPath, contentType: 'video/mp4' });
}

type MobilewrightTestFixtures = {
  screen: Screen;
  bundleId: string | undefined;
  autoAppLaunch: boolean | undefined;
  platform: 'ios' | 'android' | undefined;
  deviceId: string | undefined;
  deviceName: RegExp | undefined;
  deviceType: 'simulator' | 'emulator' | 'real' | undefined;
  osVersion: string | undefined;
  installApps: string | string[] | undefined;
  viewTree: 'on-failure' | 'off';
  device: Device;
  app: App;
  expectStepReporting: void;
};

// Playwright re-applies config and project `use` values only after a fixture declared with
// { option: true }, so a plain default here would silently win over them. Its types don't allow
// `option` when overriding a built-in option, hence the cast.
type ScreenshotDefault = ['only-on-failure', { scope: 'worker' }];
const SCREENSHOT_DEFAULT = ['only-on-failure', { scope: 'worker', option: true }] as unknown as ScreenshotDefault;

async function allocateWithinTimeout(client: DevicePoolClient, criteria: AllocationCriteria, timeoutMs: number): Promise<AllocationHandle> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    return await client.allocate(criteria, controller.signal);
  } catch (err) {
    if (controller.signal.aborted) {
      throw new Error(`device allocation timed out after ${timeoutMs}ms (use.allocationTimeout)`);
    }
    throw err;
  } finally {
    clearTimeout(timer);
  }
}

let cachedClient: DevicePoolClient | undefined;
function getClient(): DevicePoolClient {
  if (!cachedClient) {
    cachedClient = createDevicePoolClient();
  }
  return cachedClient;
}

export const test = base.extend<MobilewrightTestFixtures>({
  bundleId: [async ({}, use, testInfo) => {
    const config = await loadConfig(process.cwd(), testInfo.config.configFile);
    await use(config.bundleId);
  }, { option: true }],

  autoAppLaunch: [async ({}, use, testInfo) => {
    const config = await loadConfig(process.cwd(), testInfo.config.configFile);
    await use(config.autoAppLaunch);
  }, { option: true }],

  platform: [undefined, { option: true }],
  deviceId: [undefined, { option: true }],
  deviceName: [undefined, { option: true }],
  deviceType: [undefined, { option: true }],
  osVersion: [undefined, { option: true }],
  installApps: [undefined, { option: true }],
  // Playwright's own option, defaulted to 'only-on-failure' so failures keep their screenshot
  screenshot: SCREENSHOT_DEFAULT,

  viewTree: [async ({}, use, testInfo) => {
    const config = await loadConfig(process.cwd(), testInfo.config.configFile);
    await use(parseViewTreeOption(config.viewTree));
  }, { option: true }],

  // Auto fixture, independent of `device`: every test gets step reporting for plain-value
  // expect() assertions (expect(x).toBe(y)), and it's torn down when THIS test ends, so the
  // module-level defaultStepFn never survives past its test (e.g. into an afterAll running
  // after the last test's device already disconnected, where calling test.step() would fail).
  expectStepReporting: [async ({}, use) => {
    setDefaultStepFn(createStepFn());
    try {
      await use();
    } finally {
      setDefaultStepFn(null);
    }
  }, { auto: true }],

  // Setup runs outside the test timeout (timeout: 0): each stage carries its own bound instead —
  // allocationTimeout for queue + provisioning, installTimeout, appLaunchTimeout. A cloud queue
  // can hold a worker for many minutes, and that wait must not eat the test body's budget.
  device: [async ({ platform, deviceId, deviceName, deviceType, osVersion, bundleId, autoAppLaunch, installApps }, use, testInfo) => {
    const config = await loadConfig(process.cwd(), testInfo.config.configFile);
    const merged = mergeDeviceConfig(config, { platform, deviceId, deviceName, deviceType, osVersion, installApps }, testInfo.project.name);
    const supportedPlatform = assertSupportedPlatform(merged.platform);

    const configDir = testInfo.config.configFile ? dirname(testInfo.config.configFile) : process.cwd();
    const appsToInstall = resolveInstallAppPaths(merged.installApps, configDir);
    for (const appPath of appsToInstall) {
      if (!isRemoteAppReference(appPath)) {
        assertValidZipFile(appPath);
      }
    }

    const client = getClient();
    debug('allocating device (platform=%s)', supportedPlatform);
    const handle = await allocateWithinTimeout(client, {
      platform: supportedPlatform,
      deviceNamePattern: merged.deviceName?.source,
      deviceId: merged.deviceId,
      deviceType: merged.deviceType,
      osVersion: merged.osVersion,
      installApps: appsToInstall,
    }, allocationTimeoutFor(merged));
    debug('allocated device %s', handle.deviceId);

    testInfo.annotations.push(...annotationsForDevice(handle));

    debug('connecting to device %s', handle.deviceId);
    const device = await connectDevice(connectOptionsFor(handle, merged));
    debug('connected to device %s', handle.deviceId);

    try {
      for (const appPath of appsToInstall) {
        const installed = await client.isAppInstalled(handle.allocationId, appPath);
        if (!installed) {
          await device.installApp(appPath);
          await client.recordAppInstalled(handle.allocationId, appPath);
        }
      }

      if (bundleId && autoAppLaunch !== false) {
        await terminateAppIfRunning(device, bundleId);
        await device.launchApp(bundleId);
      }

      device.setStepFn(createStepFn());

      await use(device);
    } finally {
      await device.disconnect();
      await client.release(handle.allocationId);
    }
  }, { timeout: 0 }],

  app: async ({ device, bundleId }, use) => {
    // device is null when its setup was aborted (e.g. test timed out while allocating) and an afterEach still requests app
    if (!device) {
      throw new Error('device is not available, its setup did not complete (did the test time out while allocating?)');
    }
    await use(device.app(requireBundleIdForApp(bundleId)));
  },

  screen: async ({ device, video, screenshot, viewTree }, use, testInfo) => {
    // device is null when its setup was aborted (e.g. test timed out while allocating) and an afterEach still requests screen
    if (!device) {
      throw new Error('device is not available, its setup did not complete (did the test time out while allocating?)');
    }

    const plan = videoPlan(video, testInfo.outputDir, testInfo.testId);
    const videoPath = plan.path;

    if (plan.shouldRecord) {
      try {
        await mkdir(testInfo.outputDir, { recursive: true });
        await device.startRecording({ output: videoPath });
      } catch {
        // recording may not be supported — continue without it
      }
    }

    await use(device.screen);

    if (plan.shouldRecord) {
      try {
        const result = await device.stopRecording();
        const failed = testInfo.status !== testInfo.expectedStatus;

        if (plan.shouldAttach(failed)) {
          await attachVideo(testInfo, result.url, result.output ?? videoPath);
        }

        await unlink(videoPath).catch(() => {});
      } catch (err) {
        debug('video attach failed: %o', err);
      }
    }

    const failed = testInfo.status !== testInfo.expectedStatus;

    if (shouldAttachScreenshot(screenshot, { failed, retry: testInfo.retry })) {
      try {
        const image = await device.screen.screenshot();
        await testInfo.attach(failed ? 'screenshot-on-failure' : 'screenshot', { body: image, contentType: 'image/png' });
      } catch {
        // device may be disconnected
      }
    }

    if (failed) {
      if (viewTree === 'on-failure') {
        try {
          const tree = await device.screen.viewTree();
          await testInfo.attach('view-tree-on-failure', {
            body: Buffer.from(JSON.stringify(tree, null, 2)),
            contentType: 'application/json',
          });
        } catch {
          // device may be disconnected
        }
      }
    }
  },
});

export { expect };
