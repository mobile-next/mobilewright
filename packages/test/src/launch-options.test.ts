import { expect } from './fixtures.js';
import { testWithoutDevice as test } from './test-without-device.js';

// launchOptions is worker-scoped, like Playwright's own: test.use() sets it for a whole file
test.use({ launchOptions: { args: { featureX: 'on' }, env: { LOG_LEVEL: 'debug' } } });

test('launchOptions set with test.use() carries the args and env the app is launched with', ({ launchOptions }) => {
  expect(launchOptions).toEqual({ args: { featureX: 'on' }, env: { LOG_LEVEL: 'debug' } });
});
