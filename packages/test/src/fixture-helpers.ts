import { existsSync, openSync, readSync, closeSync } from 'node:fs';
import { join, resolve } from 'node:path';
import type { PlaywrightWorkerOptions } from '@playwright/test';
import type { AllocatedDevice, Platform } from '@mobilewright/protocol';
import { DEFAULT_INSTALL_TIMEOUT, DEFAULT_ALLOCATION_TIMEOUT, toArray, type MobilewrightConfig } from 'mobilewright';

type VideoOption = PlaywrightWorkerOptions['video'] | undefined;
type ScreenshotOption = PlaywrightWorkerOptions['screenshot'] | undefined;
type TestOutcome = { failed: boolean; retry: number };
type ProjectName = string;
type DeviceOptions = {
  platform?: Platform;
  deviceId?: string;
  deviceName?: RegExp;
  deviceType?: 'simulator' | 'emulator' | 'real';
  osVersion?: string;
  installApps?: string | string[];
};
type Annotation = { type: string; description: string };
// An annotation as Playwright's testInfo holds it: the description is optional there.
type TestInfoAnnotation = { type: string; description?: string };
type VideoPlan = { shouldRecord: boolean; path: string; shouldAttach(failed: boolean): boolean };

const ZIP_MAGIC = Buffer.from([0x50, 0x4b, 0x03, 0x04]);
// A scheme prefix such as `storage:` (Sauce Labs), `bs://` (BrowserStack) or `file:` (Mobile Next).
const URI_SCHEME = /^[a-z][a-z0-9+.-]+:/i;

/** An app already stored on a cloud provider, passed through to the driver as-is. */
export function isRemoteAppReference(app: string): boolean {
  return URI_SCHEME.test(app);
}

export function assertValidZipFile(path: string): void {
  if (!existsSync(path)) {
    throw new Error(`App file not found: ${path}`);
  }
  const buf = Buffer.alloc(4);
  const fd = openSync(path, 'r');
  try {
    readSync(fd, buf, { offset: 0, length: 4, position: 0 });
  } finally {
    closeSync(fd);
  }
  if (!buf.equals(ZIP_MAGIC)) {
    throw new Error(`"${path}" is not a valid ZIP file`);
  }
}

/** Fixture options (set via `test.use`) win over config; `use` is merged from the active project. */
export function mergeDeviceConfig(config: MobilewrightConfig, options: DeviceOptions, projectName: ProjectName): MobilewrightConfig {
  const project = config.projects?.find(p => p.name === projectName);
  return {
    ...config,
    ...(options.platform && { platform: options.platform }),
    ...(options.deviceId !== undefined && { deviceId: options.deviceId }),
    ...(options.deviceName && { deviceName: options.deviceName }),
    ...(options.deviceType && { deviceType: options.deviceType }),
    ...(options.osVersion && { osVersion: options.osVersion }),
    ...(options.installApps !== undefined && { installApps: options.installApps }),
    use: { ...config.use, ...project?.use },
  };
}

export function assertSupportedPlatform(platform: string | undefined): Platform {
  if (platform !== 'ios' && platform !== 'android') {
    throw new Error(`Unsupported platform: "${platform}". Must be "ios" or "android".`);
  }
  return platform;
}

export function requireBundleIdForApp(bundleId: string | undefined): string {
  if (!bundleId) {
    throw new Error('The "app" fixture needs a bundleId. Set it in the config or with test.use({ bundleId }).');
  }
  return bundleId;
}

export function annotationsForDevice(handle: AllocatedDevice): Annotation[] {
  const optional = (type: string, description: string | undefined): Annotation[] =>
    description ? [{ type, description }] : [];
  return [
    ...optional('device.type', handle.type),
    { type: 'device.platform', description: handle.platform },
    ...optional('device.osVersion', handle.osVersion),
    ...optional('device.model', handle.model),
    ...optional('device.driver', handle.driver),
    { type: 'device.id', description: handle.deviceId },
  ];
}

/** The platform of the device a test runs on, read back from the annotations of annotationsForDevice(). */
export function devicePlatformIn(annotations: readonly TestInfoAnnotation[]): string | undefined {
  return annotations.find((annotation) => annotation.type === 'device.platform')?.description;
}

/**
 * What toHaveScreenshot() adds to a snapshot's file name after the project name: the device's platform,
 * unless the project is already named after it (project "ios" gives order-ios.png, not order-ios-ios.png).
 * Undefined when the test has no device, so the name stays as Playwright makes it.
 */
export function snapshotSuffixFor(projectName: string, platform: string | undefined): string | undefined {
  // the suffix becomes part of a file path, so only the platforms the device fixture can record
  if (platform !== 'ios' && platform !== 'android') {
    return undefined;
  }
  const namedAfterPlatform = new RegExp(`(^|[^a-z0-9])${platform}($|[^a-z0-9])`, 'i');
  return namedAfterPlatform.test(projectName) ? '' : platform;
}

/** Playwright words a failed comparison for what it was given: expect(Buffer).toMatchSnapshot(expected). */
export function inToHaveScreenshotWords(message: string): string {
  const [header, ...rest] = message.split('\n');
  return [header.replace('Buffer', 'screenshot').replace('toMatchSnapshot', 'toHaveScreenshot'), ...rest].join('\n');
}

export function connectOptionsFor(handle: AllocatedDevice, merged: MobilewrightConfig) {
  return {
    platform: handle.platform,
    deviceId: handle.deviceId,
    deviceType: handle.type,
    driver: merged.driver,
    timeout: merged.timeout,
    actionTimeout: merged.use?.actionTimeout,
    expectTimeout: merged.expect?.timeout,
    appLaunchTimeout: merged.use?.appLaunchTimeout,
    installTimeout: merged.use?.installTimeout ?? DEFAULT_INSTALL_TIMEOUT,
    deviceSettings: { animations: merged.use?.animations },
  };
}

export function allocationTimeoutFor(merged: MobilewrightConfig): number {
  return merged.use?.allocationTimeout ?? DEFAULT_ALLOCATION_TIMEOUT;
}

export function videoPlan(video: VideoOption, outputDir: string, testId: string): VideoPlan {
  const mode = typeof video === 'object' ? video.mode : video;
  const shouldRecord = mode === 'on' || mode === 'retain-on-failure';
  return {
    shouldRecord,
    path: shouldRecord ? join(outputDir, `video-${testId}.mp4`) : '',
    shouldAttach: (failed) => mode === 'on' || (mode === 'retain-on-failure' && failed),
  };
}

/** Playwright's `screenshot` option applied to the device screen. Unset means 'only-on-failure', mobilewright's default. */
export function shouldAttachScreenshot(screenshot: ScreenshotOption, outcome: TestOutcome): boolean {
  const mode = (typeof screenshot === 'object' ? screenshot.mode : screenshot) ?? 'only-on-failure';
  switch (mode) {
    case 'on':
      return true;
    case 'only-on-failure':
      return outcome.failed;
    case 'on-first-failure':
      return outcome.failed && outcome.retry === 0;
    default:
      return false;
  }
}

export function parseViewTreeOption(value: string | undefined): 'on-failure' | 'off' {
  const resolved = value ?? 'off';
  if (resolved !== 'on-failure' && resolved !== 'off') {
    throw new Error(`Invalid viewTree value: "${resolved}". Must be "on-failure" or "off".`);
  }
  return resolved;
}

/**
 * Absolute paths for the configured `installApps`. Relative paths resolve
 * against the config file's directory (Playwright's convention), not the
 * worker's or the mobilecli server's cwd.
 */
export function resolveInstallAppPaths(installApps: string | string[] | undefined, configDir: string): string[] {
  return toArray(installApps).map((appPath) => isRemoteAppReference(appPath) ? appPath : resolve(configDir, appPath));
}
