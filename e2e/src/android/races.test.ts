import { existsSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { test, expect } from '@mobilewright/test';

// Needs e2e/race-app/build.sh to have been run.
const APK = fileURLToPath(new URL('../../race-app/out/app.apk', import.meta.url));
const APP = 'dev.mobilewright.races';

// How long the app takes to react to a tap. Within the 500 ms that mobilecli waits for
// the screen to be quiet, with room for a slow emulator.
const DELAYS = [50, 150, 300];

test.skip(!existsSync(APK), 'build it with e2e/race-app/build.sh');

test.beforeAll(async ({ device }) => {
  // a copy built on another machine has another signature, and can't be installed over
  await device.uninstallApp(APP);
  await device.installApp(APK);
});

for (const delay of DELAYS) {
  test.describe(`the app reacts ${delay} ms after a tap`, () => {
    const open = async (device: import('mobilewright').Device, scene: string): Promise<void> => {
      await device.terminateApp(APP);
      await device.launchApp(APP, { activity: '.RaceActivity', args: { scene, delay: String(delay) } });
      await device.screen.getByRole('button', { name: 'Go' }).tap();
    };

    // shift: content loads above the target. slide: the target moves into place over another
    // button. samename: the next page has a button of the same name. enable: it is disabled at first.
    for (const scene of ['shift', 'slide', 'samename', 'enable']) {
      test(`${scene}: the tap lands on the right button`, async ({ device }) => {
        await open(device, scene);

        await device.screen.getByRole('button', { name: 'Target' }).tap();

        await expect(device.screen.getByText(/^hits/)).toHaveText('hits 1/0');
      });
    }

    test('rows: count() sees the rows that the tap loaded', async ({ device }) => {
      await open(device, 'rows');

      expect(await device.screen.getByText(/^Row/).count()).toBe(3);
    });

    test('rows: toBeVisible finds a row that is not there yet', async ({ device }) => {
      await open(device, 'rows');

      await expect(device.screen.getByText('Row 3')).toBeVisible();
    });

    test('rows: toBeHidden does not pass before the row appears', async ({ device }) => {
      await open(device, 'rows');

      await expect(expect(device.screen.getByText('Row 3')).toBeHidden({ timeout: 0 })).rejects.toThrow();
    });
  });
}
