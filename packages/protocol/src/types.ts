// ─── View Hierarchy ──────────────────────────────────────────────

export interface Bounds {
  x: number;
  y: number;
  width: number;
  height: number;
}

export interface ViewNode {
  type: string;
  label?: string;
  identifier?: string;
  /** Flutter widget Key('...') (debug builds only) */
  key?: string;
  /** Full Android resource-id (e.g. "com.example:id/login_button") */
  resourceId?: string;
  value?: string;
  text?: string;
  placeholder?: string;

  isVisible: boolean;
  isEnabled: boolean;
  isSelected?: boolean;
  isFocused?: boolean;
  isChecked?: boolean;

  bounds: Bounds;
  children: ViewNode[];

  /** Platform-specific raw attributes */
  raw?: Record<string, unknown>;
}

// ─── Device ──────────────────────────────────────────────────────

export type Platform = 'ios' | 'android';
export type DeviceType = 'real' | 'simulator' | 'emulator';
export type DeviceState = 'online' | 'offline';

export interface Geolocation {
  /** Latitude in degrees, between -90 and 90. */
  latitude: number;
  /** Longitude in degrees, between -180 and 180. */
  longitude: number;
}

export interface DeviceInfo {
  id: string;
  name: string;
  platform: Platform;
  type: DeviceType;
  state: DeviceState;
  model?: string;
  osVersion?: string;
}

// ─── App ─────────────────────────────────────────────────────────

export interface AppInfo {
  bundleId: string;
  name?: string;
  version?: string;
  /** Focused component, reported for the foreground app only: activity class on Android, view controller class on iOS. */
  activity?: string;
}

/** What an app is launched with. Also the shape of `use.appLaunchOptions` in the config. */
export interface AppLaunchOptions {
  /**
   * Values the app reads at launch, the same on both platforms.
   * iOS: launch arguments (`-key value`), read with `UserDefaults`.
   * Android: string intent extras, read with `intent.getStringExtra()`.
   */
  args?: Record<string, string>;
  /** Environment variables for the app process. iOS only; ignored on Android. */
  env?: Record<string, string>;
}

export interface LaunchOptions extends AppLaunchOptions {
  /** BCP 47 locale tags (e.g. ['fr-FR', 'en-GB']) */
  locales?: string[];
  /** Skip waiting for the launched app to appear in foreground (default: false) */
  noWaitAfter?: boolean;
  /** Android: explicit activity to launch (e.g. '.BasicUIActivity') */
  activity?: string;
}

// ─── Connection ──────────────────────────────────────────────────

export interface ConnectionConfig {
  /** WebSocket or HTTP URL of the server */
  url?: string;
  /** Target platform (required). */
  platform: Platform;
  /** Specific device identifier (local drivers only). */
  deviceId?: string;
  /** Device type hint — skips listDevices() when provided alongside deviceId. */
  deviceType?: DeviceType;
  /** Regex or string to match device name. */
  deviceName?: RegExp | string;
  /** OS version filter (e.g. '18.0', '>=17'). */
  osVersion?: string;
  /** Connection timeout in ms */
  timeout?: number;
}

export interface Session {
  deviceId: string;
  platform: Platform;
}

// ─── Device Settings ─────────────────────────────────────────────

/**
 * Device-level settings applied to the connected device after connect.
 *
 * Applied as a partial update (PATCH semantics): only the keys provided are
 * touched. Fire-and-forget — settings are not restored on disconnect.
 */
export interface DeviceSettings {
  /** System animations on the device. If omitted, the device is left unchanged. */
  animations?: 'on' | 'off';
}

// ─── Input ───────────────────────────────────────────────────────

export type SwipeDirection = 'up' | 'down' | 'left' | 'right';

export interface SwipeOptions {
  /** Distance in points (default: 50% of screen dimension) */
  distance?: number;
  /** Duration of swipe in ms */
  duration?: number;
  /** Starting x,y (default: center of screen) */
  startX?: number;
  startY?: number;
}

export type HardwareButton =
  | 'HOME'
  | 'BACK'
  | 'POWER'
  | 'VOLUME_UP'
  | 'VOLUME_DOWN'
  | 'ENTER'
  | 'DPAD_UP'
  | 'DPAD_DOWN'
  | 'DPAD_LEFT'
  | 'DPAD_RIGHT'
  | 'DPAD_CENTER'
  | 'APP_SWITCH'
  | 'LOCK';

export type Orientation = 'portrait' | 'landscape';

/** Hinge of a foldable device: 'folded' (0°), 'half-open' (90°), 'open' (180°), or an angle between 0 and 180. */
export type FoldState = 'folded' | 'half-open' | 'open' | number;

export interface GesturePoint {
  x: number;
  y: number;
  /** Time offset from start in ms */
  time?: number;
}

export interface GestureSequence {
  /** Each sub-array is a finger/pointer path */
  pointers: GesturePoint[][];
}

// ─── Screen ──────────────────────────────────────────────────────

export type ScreenshotFormat = 'png' | 'jpeg';

export interface ScreenshotOptions {
  format?: ScreenshotFormat;
  quality?: number;
  /** Downscale factor, 0 < scale <= 1 (0.5 halves both dimensions). Default 1. */
  scale?: number;
  path?: string;
  /** Crop to this rect in screen points before encoding. */
  clip?: Bounds;
}

export interface ScreenSize {
  width: number;
  height: number;
  scale: number;
}

// ─── List Devices ────────────────────────────────────────────────

export interface ListDevicesOptions {
  platform?: Platform;
  state?: DeviceState;
}

// ─── WebView ─────────────────────────────────────────────────────

export interface WebViewInfo {
  id: string;
  url: string;
  title: string;
  nativeBounds?: Bounds;
}

// ─── Recording ──────────────────────────────────────────────────

export interface RecordingOptions {
  /** Output file path for the video (MP4) */
  output: string;
  /** Max recording duration in seconds (0 = no limit) */
  timeLimit?: number;
}

export interface RecordingResult {
  /** Operation status */
  status?: string;
  /** Recording duration in seconds */
  duration?: number;
  /** Presigned URL to download the recording (cloud drivers) */
  url?: string;
  /** Local path to the recording file (local drivers) */
  output?: string;
}
