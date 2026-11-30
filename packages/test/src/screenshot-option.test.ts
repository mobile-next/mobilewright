import { expect } from './fixtures.js';
import { testWithoutDevice as test } from './test-without-device.js';

test('screenshot option defaults to only-on-failure so failed tests keep their screenshot', ({ screenshot }) => {
  expect(screenshot).toBe('only-on-failure');
});
