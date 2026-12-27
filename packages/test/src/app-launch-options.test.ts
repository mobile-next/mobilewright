import { expect } from './fixtures.js';
import { testWithoutDevice as test } from './test-without-device.js';

test('without appLaunchOptions the app is launched with nothing extra', ({ appLaunchOptions }) => {
  expect(appLaunchOptions).toBeUndefined();
});

test.describe('set with test.use() in a describe block', () => {
  test.use({ appLaunchOptions: { args: { featureX: 'on' }, env: { LOG_LEVEL: 'debug' } } });

  test('appLaunchOptions carries the args and env the app is launched with', ({ appLaunchOptions }) => {
    expect(appLaunchOptions).toEqual({ args: { featureX: 'on' }, env: { LOG_LEVEL: 'debug' } });
  });

  test('appLaunchOptions leaves the browser launchOptions of Playwright alone', ({ launchOptions }) => {
    expect(launchOptions).not.toHaveProperty('args');
  });
});
