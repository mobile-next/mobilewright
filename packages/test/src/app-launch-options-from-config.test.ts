import { expect } from './fixtures.js';
import { testWithoutDevice as test } from './test-without-device.js';

// runs only in the 'app-launch-options-from-config' project, which sets use: { appLaunchOptions }
test('appLaunchOptions set in the config reaches the test', ({ appLaunchOptions }) => {
  expect(appLaunchOptions).toEqual({ args: { featureX: 'on' }, env: { LOG_LEVEL: 'debug' } });
});
