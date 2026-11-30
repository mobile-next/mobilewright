import { test, expect } from './fixtures.js';

// Playwright 1.64+ asks for its own `screen` option in every test, and ours
// replaces it, so a plain test would allocate a device. This test needs none.
test.use({ screen: async ({}, use) => { await use(undefined as never); } });

test('screenshot option defaults to only-on-failure so failed tests keep their screenshot', ({ screenshot }) => {
  expect(screenshot).toBe('only-on-failure');
});
