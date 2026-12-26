import type { AppLaunchOptions, Platform } from './types.js';

/** The `args` and `env` params of mobilecli's `device.apps.launch`. */
export interface MobilecliLaunchParams {
  args?: string[];
  env?: Record<string, string>;
}

/**
 * Turn `args` and `env` into what mobilecli's `device.apps.launch` accepts:
 *   iOS:     `-key value` process arguments, and the environment as is
 *   Android: `key=value` arguments, which mobilecli sends as string intent extras.
 *            mobilecli rejects `env` there, so it is left out.
 */
export function toMobilecliLaunchParams(platform: Platform, opts: AppLaunchOptions = {}): MobilecliLaunchParams {
  const entries = Object.entries(opts.args ?? {});
  for (const [key, value] of entries) {
    if (key === '' || key.includes('=')) {
      throw new Error(`launchApp: invalid args key "${key}", a key must not be empty or contain "="`);
    }
    // the type says string, but a JavaScript caller can still pass a number or a boolean
    if (typeof value !== 'string') {
      throw new Error(`launchApp: args["${key}"] must be a string`);
    }
  }

  for (const [key, value] of Object.entries(opts.env ?? {})) {
    if (typeof value !== 'string') {
      throw new Error(`launchApp: env["${key}"] must be a string`);
    }
  }

  const args = platform === 'ios'
    ? entries.flatMap(([key, value]) => [`-${key}`, value])
    : entries.map(([key, value]) => `${key}=${value}`);
  const hasEnv = platform === 'ios' && opts.env !== undefined && Object.keys(opts.env).length > 0;

  return {
    ...(args.length > 0 && { args }),
    ...(hasEnv && { env: opts.env }),
  };
}
