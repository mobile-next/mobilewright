import { defineConfig } from '@playwright/test';
import type { AppLaunchOptions } from '@mobilewright/protocol';

const SCREENSHOT_FROM_CONFIG_TEST = 'packages/test/src/screenshot-option-from-config.test.ts';
const APP_LAUNCH_OPTIONS_FROM_CONFIG_TEST = 'packages/test/src/app-launch-options-from-config.test.ts';

export default defineConfig<{ appLaunchOptions: AppLaunchOptions }>({
  testDir: '..',
  testMatch: 'packages/*/src/**/*.test.ts',
  timeout: 60_000,
  projects: [
    { name: 'unit', testIgnore: [SCREENSHOT_FROM_CONFIG_TEST, APP_LAUNCH_OPTIONS_FROM_CONFIG_TEST] },
    // proves a `use` value from the config reaches mobilewright's screenshot fixture
    { name: 'screenshot-from-config', testMatch: SCREENSHOT_FROM_CONFIG_TEST, use: { screenshot: 'on' } },
    // the same for mobilewright's appLaunchOptions
    {
      name: 'app-launch-options-from-config',
      testMatch: APP_LAUNCH_OPTIONS_FROM_CONFIG_TEST,
      use: { appLaunchOptions: { args: { featureX: 'on' }, env: { LOG_LEVEL: 'debug' } } },
    },
  ],
});
