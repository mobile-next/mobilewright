import { test, expect } from './fixtures.js';

// Playwright 1.64+ asks for its own `screen` option in every test, and ours
// replaces it, so a plain test would allocate a device. This test needs none.
test.use({ screen: async ({}, use) => { await use(undefined as never); } });

// runs only in the 'screenshot-from-config' project, which sets use: { screenshot: 'on' }
test('screenshot option set in the config overrides the only-on-failure default', ({ screenshot }) => {
  expect(screenshot).toBe('on');
});
