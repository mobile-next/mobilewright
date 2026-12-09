import createDebug from 'debug';
import type {
  AppInfo,
  AppLaunchOptions,
  ConnectionConfig,
  DeviceSettings,
  Geolocation,
  LaunchOptions,
  MobilewrightDriver,
  Orientation,
  FoldState,
  RecordingOptions,
  RecordingResult,
  ScreenSize,
  Session,
} from '@mobilewright/protocol';
import { App } from './app.js';
import { Screen } from './screen.js';
import type { LocatorOptions, StepFn } from './locator.js';
import { runStep } from './stackTrace.js';
import { retryUntil } from './poll.js';

// Drivers written before fill() was added, such as BrowserStack's, clear and type instead.
type DriverMaybeWithoutFill = Omit<MobilewrightDriver, 'fill'> & {
  fill?: MobilewrightDriver['fill'];
  clearText?: () => Promise<void>;
};

const debug = createDebug('mw:device');

const LAUNCH_APP_TIMEOUT = 20_000;

export interface DeviceOptions {
  locatorDefaults?: LocatorOptions;
  /** Timeout waiting for app to reach foreground after launch, in ms. Default: 20000. */
  appLaunchTimeout?: number;
  /** Timeout for app installation in ms. Default: none (no limit). */
  installTimeout?: number;
  /** Default `args` and `env` of every launchApp(). A call's own keys are merged over them. */
  appLaunchOptions?: AppLaunchOptions;
}

function raceWithTimeout<T>(promise: Promise<T>, ms: number, message: string): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error(message)), ms);
    promise.then(
      (value) => { clearTimeout(timer); resolve(value); },
      (err) => { clearTimeout(timer); reject(err); },
    );
  });
}

export class Device {
  readonly driver: MobilewrightDriver;
  private cleanupCallbacks: Array<() => Promise<void>> = [];
  private _screen: Screen | null = null;
  private _stepFn: StepFn | null = null;
  private session: Session | null = null;
  private readonly opts: DeviceOptions;

  constructor(driver: MobilewrightDriver, opts: DeviceOptions = {}) {
    polyfillFill(driver);
    this.driver = driver;
    this.opts = opts;
  }

  /** Register a callback to run on close(). Used by launchers for cleanup. */
  onClose(callback: () => Promise<void>): void {
    this.cleanupCallbacks.push(callback);
  }

  // ─── Connection lifecycle ────────────────────────────────────

  async connect(config: ConnectionConfig): Promise<Session> {
    this.session = await this.driver.connect(config);
    return this.session;
  }

  async disconnect(): Promise<void> {
    await this.driver.disconnect();
  }

  /**
   * Apply device-level settings (animations, etc.) to the connected device.
   * No-ops when the driver doesn't support it. Fire-and-forget: settings are
   * not restored on disconnect.
   */
  async applyDeviceSettings(settings: DeviceSettings): Promise<void> {
    await this.driver.applyDeviceSettings?.(settings);
  }

  /** Full cleanup: disconnect + run any registered cleanup callbacks. */
  async close(): Promise<void> {
    await this.disconnect();
    for (const cb of this.cleanupCallbacks) {
      await cb();
    }
    this.cleanupCallbacks = [];
  }

  /** Wire test-step reporting for this device and its screen (report visibility). */
  setStepFn(fn: StepFn): void {
    this._stepFn = fn;
    this.screen.setStepFn(fn);
  }

  private async _step<T>(title: string, fn: () => Promise<T>): Promise<T> {
    return runStep(this._stepFn, title, fn);
  }

  get screen(): Screen {
    this._screen ??= new Screen(this.driver, this.opts.locatorDefaults);
    return this._screen;
  }

  /** The physical device identifier (Android serial / iOS UDID) this device connected to. */
  get id(): string {
    if (!this.session) {
      throw new Error('Device.id: not connected yet');
    }
    return this.session.deviceId;
  }

  // ─── Device control ──────────────────────────────────────────

  async getOrientation(): Promise<Orientation> {
    return this.driver.getOrientation();
  }

  async setOrientation(orientation: Orientation): Promise<void> {
    return this._step('device.setOrientation()', () => this.driver.setOrientation(orientation));
  }

  /**
   * Override the GPS location reported by the device.
   * Passing null or undefined clears the override — matches Playwright's setGeolocation().
   */
  async setGeolocation(geolocation?: Geolocation | null): Promise<void> {
    if (geolocation !== undefined && geolocation !== null) {
      if (geolocation.latitude < -90 || geolocation.latitude > 90) {
        throw new Error(`setGeolocation: latitude must be between -90 and 90, got ${geolocation.latitude}`);
      }
      if (geolocation.longitude < -180 || geolocation.longitude > 180) {
        throw new Error(`setGeolocation: longitude must be between -180 and 180, got ${geolocation.longitude}`);
      }
    }
    return this._step('device.setGeolocation()', () => this.driver.setGeolocation(geolocation ?? null));
  }

  /**
   * Set the hinge of a foldable device: 'folded', 'half-open', 'open', or an angle between 0 and 180.
   * Supported on foldable iOS simulators and Android emulators.
   */
  async setFoldState(state: FoldState): Promise<void> {
    if (typeof state === 'number' && !(state >= 0 && state <= 180)) {
      throw new Error(`setFoldState: angle must be between 0 and 180, got ${state}`);
    }
    return this._step('device.setFoldState()', () => this.driver.setFoldState(state));
  }

  /** Screen dimensions and pixel density: { width, height, scale }. */
  async screenSize(): Promise<ScreenSize> {
    return this.driver.getScreenSize();
  }

  async openUrl(url: string): Promise<void> {
    return this._step('device.openUrl()', () => this.driver.openUrl(url));
  }

  /** Alias for openUrl — matches Playwright's page.goto(). */
  async goto(url: string): Promise<void> {
    return this.openUrl(url);
  }

  // ─── App control ─────────────────────────────────────────────

  async launchApp(bundleId: string, opts?: LaunchOptions): Promise<void> {
    return this._step('device.launchApp()', () => this._launchApp(bundleId, opts));
  }

  private async _launchApp(bundleId: string, opts?: LaunchOptions): Promise<void> {
    await this.driver.launchApp(bundleId, this.withLaunchDefaults(opts));
    if (opts?.noWaitAfter) {
      return;
    }
    const timeout = this.opts.appLaunchTimeout ?? LAUNCH_APP_TIMEOUT;
    debug('waiting for %s to reach foreground', bundleId);
    try {
      await retryUntil(
        () => this.getForegroundApp(),
        (app) => app.bundleId === bundleId,
        timeout,
        `launchApp: timed out waiting for "${bundleId}" to be in foreground`,
      );
      debug('%s is in foreground', bundleId);
    } catch (err) {
      if (String(err).includes('could not determine foreground app')) {
        // mobilecli's WebSocket RPC path for device.apps.foreground fails on
        // some Android devices even though the app launched successfully.
        // Warn and continue rather than failing the launch entirely.
        console.warn(`[mobilewright] warning: could not verify "${bundleId}" reached foreground — proceeding anyway. This is a known mobilecli issue on some Android devices.`);
        return;
      }
      throw err;
    }
  }

  /** Merges the call's `args` and `env` over the device's defaults, key by key. The call wins on a clash. */
  private withLaunchDefaults(opts?: LaunchOptions): LaunchOptions | undefined {
    const defaults = this.opts.appLaunchOptions;
    if (!defaults) {
      return opts;
    }
    const hasArgs = defaults.args !== undefined || opts?.args !== undefined;
    const hasEnv = defaults.env !== undefined || opts?.env !== undefined;
    return {
      ...opts,
      ...(hasArgs && { args: { ...defaults.args, ...opts?.args } }),
      ...(hasEnv && { env: { ...defaults.env, ...opts?.env } }),
    };
  }

  async terminateApp(bundleId: string): Promise<void> {
    debug('terminating %s', bundleId);
    return this._step('device.terminateApp()', () => this.driver.terminateApp(bundleId));
  }

  /** Clear the app's data. On Android this also resets its runtime permissions, so permission dialogs show again. */
  async clearAppData(bundleId: string): Promise<void> {
    return this._step('device.clearAppData()', () => this.driver.clearAppData(bundleId));
  }

  /** The app with this bundle id, for app-level actions such as `app.clearData()`. */
  app(bundleId: string): App {
    return new App(this.driver, bundleId, (title, fn) => this._step(title, fn));
  }

  async listApps(): Promise<AppInfo[]> {
    return this.driver.listApps();
  }

  async getForegroundApp(): Promise<AppInfo> {
    return this.driver.getForegroundApp();
  }

  async installApp(path: string): Promise<void> {
    return this._step('device.installApp()', () => {
      const { installTimeout } = this.opts;
      if (installTimeout === undefined) {
        return this.driver.installApp(path);
      }
      return raceWithTimeout(
        this.driver.installApp(path),
        installTimeout,
        `installApp timed out after ${installTimeout}ms`,
      );
    });
  }

  async uninstallApp(bundleId: string): Promise<void> {
    return this._step('device.uninstallApp()', () => this.driver.uninstallApp(bundleId));
  }

  // ─── Recording ─────────────────────────────────────────────────

  async startRecording(opts: RecordingOptions): Promise<void> {
    return this.driver.startRecording(opts);
  }

  async stopRecording(): Promise<RecordingResult> {
    return this.driver.stopRecording();
  }
}

/** Give a driver without fill() one built from clearText() and typeText(). */
function polyfillFill(driver: DriverMaybeWithoutFill): void {
  const clearText = driver.clearText;
  if (driver.fill !== undefined || clearText === undefined) {
    return;
  }
  driver.fill = async (text: string) => {
    await clearText.call(driver);
    if (text !== '') {
      await driver.typeText(text);
    }
  };
}
