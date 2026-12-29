import { test, expect } from '@mobilewright/test';
import type { Device, Screen } from 'mobilewright';

// The Network screen of the Playground app sends these to jsonplaceholder.typicode.com.
const API = '**/jsonplaceholder.typicode.com/**';

test.use({ bundleId: 'com.mobilenext.playground' });

let getButton: string;
let postButton: string;

test.beforeEach(async ({ device, screen }, testInfo) => {
  const stack = testInfo.project.name === 'android' ? 'OkHttp' : 'URLSession.shared';
  getButton = `${stack} GET`;
  postButton = `${stack} POST`;
  await device.openUrl('playground://network');
  await expect(button(screen, getButton)).toBeVisible();
});

function button(screen: Screen, name: string) {
  return screen.getByText(name).first();
}

/** Waits longer than usual, because the answer may come from the real server. */
async function expectResult(screen: Screen, text: RegExp): Promise<void> {
  await expect(screen.getByText(text).first()).toBeVisible({ timeout: 15_000 });
}

async function mock(device: Device, name: string): Promise<void> {
  await device.route(API, (route) => route.fulfill({ json: { name } }));
}

test('fulfill() replaces the response, and the next test gets the real one', async ({ device, screen }) => {
  await mock(device, 'mocked');
  await button(screen, getButton).tap();
  await expectResult(screen, /GET 200.*mocked/s);
});

test('without a route the request reaches the server', async ({ screen }) => {
  await button(screen, getButton).tap();
  await expectResult(screen, /GET 200.*delectus aut autem/s);
});

test('abort() fails only the first request', async ({ device, screen }) => {
  await device.route(API, (route) => route.abort(), { times: 1 });
  await button(screen, getButton).tap();
  await expectResult(screen, /GET.*error/i);
  await button(screen, getButton).tap();
  await expectResult(screen, /GET 200/);
});

test('continue() changes the request, after a fallback() that read its body', async ({ device, screen }) => {
  let sent: unknown;
  await device.route(API, (route) => route.continue({ postData: { title: 'changed', body: 'b', userId: 2 } }));
  await device.route(API, async (route) => {
    sent = route.request().postDataJSON();
    await route.fallback();
  });
  await button(screen, postButton).tap();
  await expectResult(screen, /POST 201.*changed/s);
  expect(sent).toMatchObject({ title: 'playground' });
});

test('fetch() returns the real response, which fulfill() can change', async ({ device, screen }) => {
  await device.route(API, async (route) => {
    const response = await route.fetch();
    await route.fulfill({ response, json: { ...(await response.json()), title: 'changed' } });
  });
  await button(screen, getButton).tap();
  await expectResult(screen, /GET 200.*"userId": ?1.*changed/s);
});

test('a POST can become a GET', async ({ device, screen }) => {
  await device.route(API, (route) => route.continue({ method: 'GET', url: new URL('/todos/1', route.request().url()).href }));
  await button(screen, postButton).tap();
  await expectResult(screen, /POST 200.*delectus aut autem/s);
});

test('routes carry over to the next launch', async ({ device, screen }) => {
  await mock(device, 'after a launch');
  await device.terminateApp('com.mobilenext.playground');
  await device.launchApp('com.mobilenext.playground');
  await device.openUrl('playground://network');
  await button(screen, getButton).tap();
  await expectResult(screen, /after a launch/);
});
