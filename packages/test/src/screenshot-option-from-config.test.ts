import { expect } from './fixtures.js';
import { testWithoutDevice as test } from './test-without-device.js';

// runs only in the 'screenshot-from-config' project, which sets use: { screenshot: 'on' }
test('screenshot option set in the config overrides the only-on-failure default', ({ screenshot }) => {
  expect(screenshot).toBe('on');
});
