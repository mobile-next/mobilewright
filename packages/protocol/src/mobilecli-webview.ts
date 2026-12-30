import type { Bounds, WebViewInfo } from './types.js';
import type { WebViewBridge, WebViewSession } from './driver.js';

/**
 * Sends one of mobilecli's RPCs to the device a driver is connected to.
 * The driver adds the deviceId; the bridge adds the webview id or the network session id.
 * `timeoutMs` replaces the driver's own time limit for the call.
 */
export type MobilecliRpcCall = <T = unknown>(method: string, params?: Record<string, unknown>, timeoutMs?: number) => Promise<T>;

/** A single embedded webview as returned by device.webview.list */
interface MobilecliWebViewEntry {
  id: string;
  url: string;
  title: string;
  bundleId?: string;
  processName?: string;
  bounds?: Bounds;
  isVisible?: boolean;
}

/** Optional printf-style logger, such as one made by the debug package. */
export type WebViewLogger = (formatter: string, ...args: unknown[]) => void;

/**
 * A WebViewSession backed by mobilecli's device.webview.* RPC methods, bound
 * to a single webview `id`. The core's WebLocator drives the page through
 * evaluate() and the injected DOM selector engine.
 */
class MobilecliWebViewSession implements WebViewSession {
  constructor(
    private readonly call: MobilecliRpcCall,
    private readonly id: string,
    private readonly log: WebViewLogger,
  ) {}

  async evaluate<T = unknown>(expr: string): Promise<T> {
    // mobilecli evaluates the expression and returns the value directly
    // (not wrapped in a { result } envelope).
    this.log('webview.evaluate len=%d prefix=%j', expr.length, expr.slice(0, 100));
    const result = await this.call<T>('device.webview.evaluate', {
      id: this.id,
      expression: expr,
    });
    if (expr.length < 2000) {
      this.log('webview.evaluate done len=%d result=%j', expr.length, result);
    } else {
      this.log('webview.evaluate done len=%d', expr.length);
    }
    return result;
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

  async url(): Promise<string> {
    return this.call<string>('device.webview.url', { id: this.id });
  }

  async title(): Promise<string> {
    return this.call<string>('device.webview.title', { id: this.id });
  }

  async waitForLoadState(state?: 'load' | 'domcontentloaded'): Promise<void> {
    await this.call('device.webview.waitForLoadState', {
      id: this.id,
      ...(state !== undefined && { state }),
    });
  }

  async close(): Promise<void> {
    // mobilecli has no webview-close RPC; webviews are owned by the host app.
  }
}

/**
 * A WebViewBridge over mobilecli's device.webview.* RPCs. Shared by every
 * driver that talks to a mobilecli agent, locally or on a cloud device.
 */
export function mobilecliWebViewBridge(call: MobilecliRpcCall, log: WebViewLogger = () => {}): WebViewBridge {
  return {
    listWebViews: async (): Promise<WebViewInfo[]> => {
      const entries = await call<MobilecliWebViewEntry[]>('device.webview.list');
      return entries.map((e) => ({
        id: e.id,
        url: e.url,
        title: e.title,
        ...(e.bounds && { nativeBounds: e.bounds }),
      }));
    },
    attachWebView: async (id: string): Promise<WebViewSession> => {
      return new MobilecliWebViewSession(call, id, log);
    },
  };
}
