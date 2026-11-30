import { test } from './fixtures.js';

// Playwright 1.64+ requests `screen` in every test, and Mobilewright's `screen`
// allocates a device. Tests that never touch a device use this test instead.
export const testWithoutDevice = test.extend({
  screen: async ({}, use) => {
    await use(undefined as never);
  },
});
