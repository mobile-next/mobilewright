import { openSync, readSync, closeSync } from 'node:fs';
import createDebug from 'debug';
import type {
  AllocatedDevice,
  AllocationCriteria,
  AppInfo,
  ConnectionConfig,
  DeviceInfo,
  DeviceSettings,
  DeviceState,
  DeviceType,
  Geolocation,
  GestureSequence,
  HardwareButton,
  LaunchOptions,
  ListDevicesOptions,
  MobilewrightSession,
  DeviceAllocator,
  Orientation,
  FoldState,
  Platform,
  RecordingOptions,
  RecordingResult,
  ScreenSize,
  ScreenshotOptions,
  Session,
  SwipeDirection,
  SwipeOptions,
  TestObserver,
  ViewNode,
  WebViewBridge,
  WebViewInfo,
  WebViewSession,
} from '@mobilewright/protocol';
import { gestureSequenceToTapActions, parseOsVersion } from '@mobilewright/protocol';
import { RpcClient } from './rpc-client.js';
import { FleetApiClient, type DeviceFilter } from './fleet-api.js';
import { MobileNextTestObserver, type MobileNextTestResultConfig } from './observer.js';

export const DEFAULT_URL = 'wss://api.mobilenext.ai/ws';

// ─── RPC response types ───────────────────────────────────────

interface MobileNextElement {
  type: string;
  text?: string;
  label?: string;
  name?: string;
  value?: string;
  identifier?: string;
  key?: string;
  placeholder?: string;
  rect?: { x: number; y: number; width: number; height: number };
  children?: MobileNextElement[];
  visible?: boolean;
  enabled?: boolean;
  selected?: boolean;
  checked?: boolean;
  focused?: boolean;
}

// The first hide in an app injects an agent, which can be slow. This matches
// the write deadline mobilecli gives the method.
const HIDE_KEYBOARD_TIMEOUT_MS = 60_000;

interface MobileNextKeyboardStatusResponse {
  visible: boolean;
}

interface MobileNextAppEntry {
  packageName?: string;
  bundleId?: string;
  appName?: string;
  version?: string;
}

interface MobileNextDeviceInfoResponse {
  device: {
    platform: string;
    screenSize?: { width: number; height: number; scale: number };
    screenWidth?: number;
    screenHeight?: number;
    [k: string]: unknown;
  };
}

interface MobileNextDeviceEntry {
  id?: string;
  udid?: string;
  name: string;
  platform: string;
  type: string;
  state: string;
  model?: string;
  version?: string;
}

interface MobileNextScreenshotResponse {
  data: string;
}

interface MobileNextOrientationResponse {
  orientation: string;
}

interface MobileNextUIDumpResponse {
  // mobilecli leaves this out when the screen has no elements.
  elements?: MobileNextElement[];
}

interface MobileNextDevicesResponse {
  status: string;
  data: { devices: MobileNextDeviceEntry[] };
}

export interface MobileNextDriverOptions {
  /** API key for mobilenext. Defaults to the MOBILENEXT_API_KEY environment variable; an explicit value always wins. */
  apiKey?: string;
  /** Fleet API base URL override. Mainly for testing. */
  apiUrl?: string;
  /** Timeout waiting for a cloud device to be allocated from the pool, in ms. Default: 900000 (15 min). */
  allocationTimeout?: number;
  /** Controls automatic test-result upload to mobilenext after each run. Omit to upload on every run. */
  testResult?: MobileNextTestResultConfig;
  /** Timeout for the entire report-upload operation, in ms. */
  uploadTimeout?: number;
}

export function buildFilters(criteria: AllocationCriteria): DeviceFilter[] {
  // The fleet API requires exactly one platform filter, so a missing platform is a caller error —
  // fail loudly instead of silently constraining every allocation to iOS.
  if (!criteria.platform) {
    throw new Error('MobileNextDriver.allocate requires a platform ("ios" or "android") to allocate a device');
  }
  // The fleet filter DSL has no exact-device selector (only platform/type/name/version), so a
  // pinned deviceId cannot be honored. Reject it rather than silently allocating a different
  // device — deviceId is for local drivers; select a cloud device by deviceName instead.
  if (criteria.deviceId) {
    throw new Error(
      `MobileNextDriver.allocate cannot pin a specific deviceId ("${criteria.deviceId}"): the fleet does not support exact-device selection. Remove deviceId or filter by deviceName.`,
    );
  }
  const filters: DeviceFilter[] = [
    { attribute: 'platform', operator: 'EQUALS', value: criteria.platform },
  ];
  if (criteria.deviceNamePattern) {
    filters.push({ attribute: 'name', operator: 'CONTAINS', value: criteria.deviceNamePattern });
  }
  if (criteria.deviceType) {
    filters.push({ attribute: 'type', operator: 'EQUALS', value: criteria.deviceType });
  }
  if (criteria.osVersion) {
    const range = parseOsVersion(criteria.osVersion);
    if (range.min) {
      filters.push({ attribute: 'version', operator: range.min.inclusive ? 'GREATER_THAN_OR_EQUALS' : 'GREATER_THAN', value: range.min.version });
    }
    if (range.max) {
      filters.push({ attribute: 'version', operator: range.max.inclusive ? 'LESS_THAN_OR_EQUALS' : 'LESS_THAN', value: range.max.version });
    }
  }
  return filters;
}

const VALID_PLATFORMS = new Set<string>(['ios', 'android']);
const VALID_DEVICE_TYPES = new Set<string>(['real', 'simulator', 'emulator']);
const VALID_DEVICE_STATES = new Set<string>(['online', 'offline']);

function toPlatform(value: string): Platform | undefined {
  return VALID_PLATFORMS.has(value) ? value as Platform : undefined;
}

function toDeviceType(value: string): DeviceType {
  return VALID_DEVICE_TYPES.has(value) ? value as DeviceType : 'real';
}

function toDeviceState(value: string): DeviceState {
  return VALID_DEVICE_STATES.has(value) ? value as DeviceState : 'offline';
}

function elementToViewNode(el: MobileNextElement): ViewNode {
  const bounds = el.rect ?? { x: 0, y: 0, width: 0, height: 0 };
  return {
    type: el.type ?? 'Unknown',
    label: el.label || undefined,
    identifier: el.identifier || undefined,
    key: el.key || undefined,
    value: el.value || undefined,
    text: el.text || undefined,
    placeholder: el.placeholder || undefined,
    isVisible: typeof el.visible === 'boolean' ? el.visible : bounds.width > 0 && bounds.height > 0,
    isEnabled: el.enabled ?? true,
    isSelected: typeof el.selected === 'boolean' ? el.selected : false,
    isChecked: typeof el.checked === 'boolean' ? el.checked : false,
    isFocused: typeof el.focused === 'boolean' ? el.focused : false,
    bounds,
    children: el.children?.map(elementToViewNode) ?? [],
    raw: { ...el },
  };
}

function appendQueryParam(url: string, key: string, value: string): string {
  const separator = url.includes('?') ? '&' : '?';
  return `${url}${separator}${key}=${encodeURIComponent(value)}`;
}

const ZIP_MAGIC = Buffer.from([0x50, 0x4B, 0x03, 0x04]);
// An installApps entry naming a file already in Mobile Next storage, rather than a path on disk.
const STORED_FILE_PREFIX = 'file:';

function assertValidZipFile(path: string): void {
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

interface ActiveSession {
  deviceId: string;
  platform: Platform;
  rpc: RpcClient;
}

const debug = createDebug('mw:driver-mobilenext');

/** A single embedded web view as returned by device.webview.list */
interface MobileNextWebViewEntry {
  id: string;
  url: string;
  title: string;
  bounds?: WebViewInfo['nativeBounds'];
}

/** RPC caller bound to a device, used by the web view session. */
type WebViewRpcCall = <T = unknown>(method: string, params?: Record<string, unknown>) => Promise<T>;

/** A WebViewSession backed by the device.webview.* RPC methods, which the fleet forwards to the device host. */
class MobileNextWebViewSession implements WebViewSession {
  constructor(
    private readonly call: WebViewRpcCall,
    private readonly id: string,
  ) {}

  evaluate<T = unknown>(expr: string): Promise<T> {
    return this.call<T>('device.webview.evaluate', { id: this.id, expression: expr });
  }

  async goto(url: string): Promise<void> {
    await this.call('device.webview.goto', { id: this.id, url });
  }

  async goBack(): Promise<void> {
    await this.call('device.webview.goBack', { id: this.id });
  }

  async goForward(): Promise<void> {
    await this.call('device.webview.goForward', { id: this.id });
  }

  async reload(): Promise<void> {
    await this.call('device.webview.reload', { id: this.id });
  }

  url(): Promise<string> {
    return this.call<string>('device.webview.url', { id: this.id });
  }

  title(): Promise<string> {
    return this.call<string>('device.webview.title', { id: this.id });
  }

  async waitForLoadState(state?: 'load' | 'domcontentloaded'): Promise<void> {
    await this.call('device.webview.waitForLoadState', {
      id: this.id,
      ...(state !== undefined && { state }),
    });
  }

  async close(): Promise<void> {
    // there is no webview-close RPC; web views are owned by the host app.
  }
}

export class MobileNextDriver implements MobilewrightSession, DeviceAllocator {
  private session: ActiveSession | null = null;
  private readonly options: MobileNextDriverOptions;
  private readonly fleetClient: FleetApiClient;
  private fleetSessionPromise: Promise<string> | null = null;
  // serial -> the fleet session it was allocated in, needed to release it later.
  private readonly fleetSessionBySerial = new Map<string, string>();
  // app path -> its stored file id, so each app is uploaded once per run, on its first allocation.
  private readonly fileIdByPath = new Map<string, Promise<string>>();
  /** Test-lifecycle observer that uploads results to mobilenext; undefined when uploading is disabled. */
  readonly observer: TestObserver | undefined;

  constructor(driverOptions: MobileNextDriverOptions = {}) {
    const options = { ...driverOptions, apiKey: driverOptions.apiKey ?? process.env.MOBILENEXT_API_KEY };
    if (options.apiKey && options.apiUrl && !options.apiUrl.startsWith('https://')) {
      throw new Error(`MobileNextDriver apiUrl must use https when apiKey is set, got: ${options.apiUrl}`);
    }
    this.options = options;
    this.fleetClient = new FleetApiClient({
      apiKey: options.apiKey ?? '',
      apiUrl: options.apiUrl,
      allocationTimeout: options.allocationTimeout,
    });
    this.observer = options.testResult?.uploadReport === 'off'
      ? undefined
      : new MobileNextTestObserver({
        apiKey: options.apiKey ?? '',
        testResult: options.testResult ?? {},
        uploadTimeout: options.uploadTimeout,
      });
  }

  // ─── Connection ──────────────────────────────────────────────

  // The device must already be allocated via the fleet sessions API (see FleetApiClient); this
  // driver only opens the RPC channel to drive it. deviceId is the physical serial the device
  // tools accept.
  async connect(config: ConnectionConfig): Promise<Session> {
    if (!config.deviceId) {
      throw new Error('MobileNextDriver.connect requires a deviceId — allocate a device via the fleet sessions API first');
    }

    const baseUrl = config.url ?? DEFAULT_URL;
    if (this.options.apiKey && !baseUrl.startsWith('wss://')) {
      throw new Error(`MobileNextDriver url must use wss when apiKey is set, got: ${baseUrl}`);
    }
    const url = this.options.apiKey
      ? appendQueryParam(baseUrl, 'token', this.options.apiKey)
      : baseUrl;
    debug('connecting to %s (device=%s)', baseUrl, config.deviceId);
    const rpc = new RpcClient(url, config.timeout);
    await rpc.connect();
    debug('websocket connected');

    this.session = { deviceId: config.deviceId, platform: config.platform, rpc };
    return { deviceId: config.deviceId, platform: config.platform };
  }

  async disconnect(): Promise<void> {
    const session = this.requireSession();
    await session.rpc.disconnect();
    this.session = null;
    debug('disconnected');
  }

  async applyDeviceSettings(settings: DeviceSettings): Promise<void> {
    await this.call('device.settings.apply', { ...settings });
  }

  // ─── UI hierarchy ───────────────────────────────────────────

  async getViewHierarchy(): Promise<ViewNode[]> {
    const result = await this.call<MobileNextUIDumpResponse>('device.dump.ui');
    return (result.elements ?? []).map(elementToViewNode);
  }

  // ─── Input ──────────────────────────────────────────────────

  async tap(x: number, y: number): Promise<void> {
    await this.call('device.io.tap', { x: Math.round(x), y: Math.round(y) });
  }

  async doubleTap(x: number, y: number): Promise<void> {
    const point = { x: Math.round(x), y: Math.round(y) };
    await this.call('device.io.tap', point);
    await this.call('device.io.tap', point);
  }

  async longPress(x: number, y: number, duration?: number): Promise<void> {
    await this.call('device.io.longpress', {
      x: Math.round(x),
      y: Math.round(y),
      ...(duration !== undefined && { duration }),
    });
  }

  async typeText(text: string): Promise<void> {
    await this.call('device.io.text', { text });
  }

  async pressKeys(keys: string[]): Promise<void> {
    await this.call('device.io.keys', { keys });
  }

  async fill(text: string): Promise<void> {
    await this.call('device.io.fill', { text });
  }

  async swipe(direction: SwipeDirection, opts?: SwipeOptions): Promise<void> {
    const screen = await this.getScreenSize();
    const centerX = screen.width / 2;
    const centerY = screen.height / 2;

    const startX = opts?.startX ?? centerX;
    const startY = opts?.startY ?? centerY;

    const isHorizontal = direction === 'left' || direction === 'right';
    const defaultDistance = (isHorizontal ? screen.width : screen.height) * 0.5;
    const distance = opts?.distance ?? defaultDistance;

    let endX = startX;
    let endY = startY;
    switch (direction) {
      case 'up':    endY = startY - distance; break;
      case 'down':  endY = startY + distance; break;
      case 'left':  endX = startX - distance; break;
      case 'right': endX = startX + distance; break;
    }

    await this.call('device.io.swipe', {
      x1: Math.round(startX),
      y1: Math.round(startY),
      x2: Math.round(endX),
      y2: Math.round(endY),
      ...(opts?.duration !== undefined && { duration: opts.duration }),
    });
  }

  async gesture(gestures: GestureSequence): Promise<void> {
    await this.call('device.io.gesture', { actions: gestureSequenceToTapActions(gestures) });
  }

  async pressButton(button: HardwareButton): Promise<void> {
    await this.call('device.io.button', { button });
  }

  async isKeyboardVisible(): Promise<boolean> {
    const result = await this.call<MobileNextKeyboardStatusResponse>('device.io.keyboard.status');
    return result.visible;
  }

  async hideKeyboard(): Promise<void> {
    await this.call('device.io.keyboard.hide', undefined, HIDE_KEYBOARD_TIMEOUT_MS);
  }

  // ─── Screen ─────────────────────────────────────────────────

  async screenshot(opts?: ScreenshotOptions): Promise<Buffer> {
    const result = await this.call<MobileNextScreenshotResponse>('device.screenshot', {
      ...(opts?.format && { format: opts.format }),
      ...(opts?.quality !== undefined && { quality: opts.quality }),
      ...(opts?.scale !== undefined && { scale: opts.scale }),
      ...(opts?.clip && { clip: opts.clip }),
    });
    let b64 = result.data;
    const commaIdx = b64.indexOf(',');
    if (commaIdx !== -1) {
      b64 = b64.slice(commaIdx + 1);
    }
    return Buffer.from(b64, 'base64');
  }

  async getScreenSize(): Promise<ScreenSize> {
    const result = await this.call<MobileNextDeviceInfoResponse>('device.info');
    const info = result.device;
    return info.screenSize ?? { width: info.screenWidth ?? 0, height: info.screenHeight ?? 0, scale: 1 };
  }

  async getOrientation(): Promise<Orientation> {
    const result = await this.call<MobileNextOrientationResponse>('device.io.orientation.get');
    return result.orientation === 'landscape' ? 'landscape' : 'portrait';
  }

  async setOrientation(orientation: Orientation): Promise<void> {
    await this.call('device.io.orientation.set', { orientation });
  }

  async setGeolocation(geolocation: Geolocation | null): Promise<void> {
    if (geolocation === null) {
      await this.call('device.location.clear');
      return;
    }
    await this.call('device.location.set', { latitude: geolocation.latitude, longitude: geolocation.longitude });
  }

  async setFoldState(state: FoldState): Promise<void> {
    await this.call('device.fold.set', { state: String(state) });
  }

  // ─── Recording ──────────────────────────────────────────────

  async startRecording(opts: RecordingOptions): Promise<void> {
    await this.call('device.screenrecord', {
      output: opts.output,
      ...(opts.timeLimit !== undefined && { timeLimit: opts.timeLimit }),
    });
  }

  async stopRecording(): Promise<RecordingResult> {
    const result = await this.call<RecordingResult>('device.screenrecord.stop');
    if (result.url) {
      debug('download screen recording from %s', result.url.split('?')[0]);
    }
    return result;
  }

  // ─── Apps ───────────────────────────────────────────────────

  async launchApp(bundleId: string, opts?: LaunchOptions): Promise<void> {
    await this.call('device.apps.launch', {
      bundleId,
      ...(opts?.locales && { locales: opts.locales }),
      ...(opts?.activity && { activity: opts.activity }),
    });
  }

  async terminateApp(bundleId: string): Promise<void> {
    await this.call('device.apps.terminate', { bundleId });
  }

  async clearAppData(bundleId: string): Promise<void> {
    await this.call('device.apps.clear', { bundleId });
  }

  async listApps(): Promise<AppInfo[]> {
    // iOS returns a flat array, Android returns { apps: [...] }.
    const result = await this.call<MobileNextAppEntry[] | { apps: MobileNextAppEntry[] }>('device.apps.list');
    const apps = Array.isArray(result) ? result : result.apps;
    return apps.map((app) => ({
      bundleId: app.bundleId ?? app.packageName ?? '',
      name: app.appName,
      version: app.version,
    }));
  }

  async getForegroundApp(): Promise<AppInfo> {
    const result = await this.call<MobileNextAppEntry>('device.apps.foreground');
    return {
      bundleId: result.bundleId ?? result.packageName ?? '',
      name: result.appName,
      version: result.version,
    };
  }

  // Installs on an already allocated device. Prefer installApps in the config, which installs while
  // the device is allocated: iOS cloud devices cannot take an app once running, and the server
  // rejects this there.
  async installApp(filePath: string): Promise<void> {
    const { deviceId } = this.requireSession();
    const fileId = await this.uploadApp(filePath);
    const sessionId = this.fleetSessionBySerial.get(deviceId) ?? await this.fleetClient.findSessionOfDevice(deviceId);
    debug('installing %s on %s (file=%s, session=%s)', filePath, deviceId, fileId, sessionId);
    await this.fleetClient.installFile(sessionId, deviceId, fileId);
  }

  async uninstallApp(bundleId: string): Promise<void> {
    // Removing an app that is not installed is not an error, same as driver-mobilecli.
    const installed = (await this.listApps()).some((app) => app.bundleId === bundleId);
    if (!installed) {
      debug('%s is not installed, nothing to uninstall', bundleId);
      return;
    }
    await this.call('device.apps.uninstall', { bundleId });
  }

  // ─── Device ─────────────────────────────────────────────────

  async listDevices(opts?: ListDevicesOptions): Promise<DeviceInfo[]> {
    const result = await this.call<MobileNextDevicesResponse>('device.list');
    let devices = result.data.devices;

    if (opts?.platform) {
      devices = devices.filter((d) => d.platform === opts.platform);
    }
    if (opts?.state) {
      devices = devices.filter((d) => d.state === opts.state);
    }

    return devices
      .filter((d) => toPlatform(d.platform) !== undefined)
      .map((d) => ({
        id: d.id ?? d.udid ?? '',
        name: d.name,
        platform: toPlatform(d.platform)!,
        type: toDeviceType(d.type),
        state: toDeviceState(d.state),
        model: d.model,
        osVersion: d.version,
      }));
  }

  async openUrl(url: string): Promise<void> {
    await this.call('device.url', { url });
  }

  // ─── WebView ─────────────────────────────────────────────────

  get webViewBridge(): WebViewBridge {
    const call: WebViewRpcCall = (method, params) => this.call(method, params);
    return {
      listWebViews: async (): Promise<WebViewInfo[]> => {
        const entries = await this.call<MobileNextWebViewEntry[]>('device.webview.list');
        return entries.map((e) => ({
          id: e.id,
          url: e.url,
          title: e.title,
          ...(e.bounds && { nativeBounds: e.bounds }),
        }));
      },
      attachWebView: async (id: string): Promise<WebViewSession> => {
        return new MobileNextWebViewSession(call, id);
      },
    };
  }

  // ─── Allocation ─────────────────────────────────────────────

  // takenDeviceIds is unused: the fleet allocates a fresh device server-side per call and the
  // filter DSL has no "exclude id" operator, so a local taken-set is both redundant and
  // inexpressible here. signal is threaded through so a pool shutdown or allocation timeout
  // cancels an in-flight provisioning wait.
  async allocate(
    criteria: AllocationCriteria,
    _takenDeviceIds: ReadonlySet<string>,
    signal?: AbortSignal,
  ): Promise<AllocatedDevice> {
    const filters = buildFilters(criteria);
    // Installed while allocating: an iOS cloud device cannot take an app once it is running.
    const apps = criteria.installApps ?? [];
    const fileIds = await Promise.all(apps.map((path) => this.uploadApp(path)));
    const sessionId = await this.getFleetSession();
    debug('allocating device (session=%s, filters=%o, files=%o)', sessionId, filters, fileIds);

    const device = await this.fleetClient.allocateDevice(sessionId, filters, fileIds, signal);
    const serial = device.info.serial;
    if (!serial) {
      throw new Error(`Device allocation ${device.id} became in_use without a serial`);
    }
    this.fleetSessionBySerial.set(serial, sessionId);
    debug('allocated device %s (allocation=%s, platform=%s)', serial, device.id, device.info.platform);

    return {
      deviceId: serial,
      platform: device.info.platform === 'android' ? 'android' : ('ios' as Platform),
      driver: 'mobilenext',
      model: device.info.name,
      osVersion: device.info.osVersion,
      type: toDeviceType(device.info.type ?? ''),
      installedApps: apps,
    };
  }

  async release(deviceId: string): Promise<void> {
    const sessionId = this.fleetSessionBySerial.get(deviceId);
    if (!sessionId) {
      return;
    }
    debug('releasing device %s (session=%s)', deviceId, sessionId);
    await this.fleetClient.releaseDevice(sessionId, deviceId);
    this.fleetSessionBySerial.delete(deviceId);
    debug('released device %s', deviceId);
  }

  // Cache the promise, not the id, so concurrent first allocations share a single createSession.
  // On failure, clear the cache so a later allocate() can retry instead of inheriting the rejection.
  private getFleetSession(): Promise<string> {
    if (!this.fleetSessionPromise) {
      this.fleetSessionPromise = this.fleetClient.createSession().catch((err: unknown) => {
        this.fleetSessionPromise = null;
        throw err;
      });
    }
    return this.fleetSessionPromise;
  }

  // ─── Helpers ────────────────────────────────────────────────

  // Caches the promise so concurrent allocations share one upload; a failure is evicted so a later
  // call can retry.
  private uploadApp(path: string): Promise<string> {
    if (path.startsWith(STORED_FILE_PREFIX)) {
      return Promise.resolve(path.slice(STORED_FILE_PREFIX.length));
    }
    let fileId = this.fileIdByPath.get(path);
    if (!fileId) {
      assertValidZipFile(path);
      fileId = this.fleetClient.uploadFile(path).catch((err: unknown) => {
        this.fileIdByPath.delete(path);
        throw err;
      });
      this.fileIdByPath.set(path, fileId);
    }
    return fileId;
  }

  private call<T = unknown>(method: string, params?: Record<string, unknown>, timeoutMs?: number): Promise<T> {
    const session = this.requireSession();
    return session.rpc.call<T>(method, { deviceId: session.deviceId, ...params }, timeoutMs);
  }

  private requireSession() {
    if (!this.session) {
      throw new Error('No active session. Call connect() first.');
    }
    return this.session;
  }
}
