---
sidebar_position: 13
title: Network Interception
description: "Mock, change or block the network requests of your iOS or Android app in Mobilewright tests with device.route(), the mobile version of Playwright's route()."
---

# Network Interception

Use `device.route()` to answer your app's HTTP and HTTPS requests from the test. The app needs no proxy, no certificate and no code change. The API is Playwright's [`browserContext.route()`](https://playwright.dev/docs/api/class-browsercontext#browser-context-route).

```typescript
import { test, expect } from '@mobilewright/test';

test('a coupon takes half off', async ({ device, screen }) => {
  await device.route('**/coupons/ZAPHOD.json', async (route) => {
    await route.fulfill({ json: { name: 'ZAPHOD', percentOff: 50 } });
  });

  await screen.getByPlaceholder('Coupon code').fill('ZAPHOD');
  await screen.getByText('Apply').tap();
  await expect(screen.getByText('50% off')).toBeVisible();
});
```

Your app has to be a debug build that makes its requests with `URLSession` (iOS) or OkHttp (Android). See [what is not covered](#limits).

`device.route()` works on local simulators, emulators and phones, and on [Mobile Next cloud devices](../cloud-providers/mobile-next-cloud.md). With a driver that does not support network interception it throws.

## Choosing requests

The first argument is a glob, a regular expression, a [`URLPattern`](https://developer.mozilla.org/en-US/docs/Web/API/URL_Pattern_API), or a function that gets the URL:

```typescript
await device.route('**/api/orders', handler);
await device.route(/\/api\/v\d+\/orders$/, handler);
await device.route(new URLPattern({ pathname: '/api/orders/:id' }), handler);
await device.route((url) => url.searchParams.get('page') === '2', handler);
```

A glob has to match the whole URL, including the query string. `*` matches anything but a slash, `**` matches slashes too, and `{png,jpg}` matches either.

Node.js has `URLPattern` since version 24. On Node.js 22 use a polyfill, such as `urlpattern-polyfill`.

When several routes match, the newest one handles the request. A request that no route matches goes to the real server.

To handle only the first requests, pass `times`:

```typescript
// the first try fails, the retry reaches the server
await device.route('**/api/orders', (route) => route.abort(), { times: 1 });
```

## Mock a response

```typescript
await route.fulfill({ json: { items: [] } });
await route.fulfill({ status: 500, body: 'Something went wrong' });
await route.fulfill({ path: 'fixtures/menu.json' });
```

`headers` and `contentType` can be set too. With `path`, the content type comes from the file's extension.

## Change a real response

`route.fetch()` gets the real response without giving it to the app. Change it, and pass it on with `fulfill()`:

```typescript
await device.route('**/coupons/MARVIN.json', async (route) => {
  const response = await route.fetch();
  const coupon = await response.json();
  await route.fulfill({ response, json: { ...coupon, percentOff: 100 } });
});
```

With `response`, the app gets the status, headers and body of the real response. `status`, `body`, `json`, `path` and `contentType` each replace one thing. `headers` replaces all headers, so start from the real ones: `{ ...response.headers(), 'x-feature': 'on' }`. The `content-length` is always calculated for you, and responses to `HEAD` requests and with status 204 or 304 are sent without a body.

The response has `url()`, `status()`, `statusText()`, `ok()`, `headers()`, `body()`, `text()` and `json()`. A body that arrives compressed with gzip, deflate or br is decompressed.

`fetch()` takes the same changes to the request as [`continue()`](#change-a-request), and a `timeout`. The default is 30 seconds, and `0` waits without a limit. Its `postData` differs from `continue()` as in Playwright: `false`, `0` and `null` are sent as JSON too, and a missing `content-type` is set.

After an error or a timeout the handler can still answer:

```typescript
await device.route('**/menu.json', async (route) => {
  try {
    const response = await route.fetch({ timeout: 5_000 });
    await route.fulfill({ response });
  } catch {
    await route.fulfill({ path: 'fixtures/menu.json' });
  }
});
```

An error that the handler does not catch fails the test, and the app gets a network error. There is one exception: when the app cancels the request, for example because the user typed another letter into a search field, `fetch()` throws, but that error alone does not fail the test. The same goes for a request that ends because the test launches or stops the app, such as with `device.terminateApp()`.

Some things to know:

- The app itself sends the request, not the computer that runs the test as in Playwright. So it works for servers that only the device can reach.
- The app's own timeout goes on while a handler works. If the app gives up first, that counts as cancelling the request, and an answer after a slow `fetch()` does nothing.
- One request can be fetched several times, one after the other. Fetch it before you answer it: after that `fetch()` throws.
- A `fetch()` that timed out is not sent anymore if the app has not started it yet. Otherwise it goes on in the app, and `fetch()` throws until it has ended.
- `continue()` after `fetch()` sends the request to the server again.
- Several response headers with the same name become one value. `set-cookie` values are separated by line breaks, except on iOS, which joins them with commas.
- `ETag` and similar headers stay as they are when you change the body.
- A `fetch()` that is still running when the test ends fails it. To prevent that, end the test with `await device.unrouteAll({ behavior: 'ignoreErrors' })`.

## Simulate a network error

```typescript
await device.route('**/api/**', (route) => route.abort());
await device.route('**/api/orders', (route) => route.abort('timedout'));
```

On iOS the app sees a timeout for `timedout`, a refused connection for `connectionrefused`, and a lost connection for any other code. On Android it always gets an `IOException`.

## Change a request

`route.continue()` sends the request to the server with the changes you give it:

```typescript
await device.route('**/api/**', async (route) => {
  const headers = { ...route.request().headers(), 'x-feature': 'on' };
  await route.continue({ headers });
});
```

Headers can be added and changed, but not removed: `continue()` throws when `headers` lacks one that the request had.

`url`, `method` and `postData` can be changed as well. The new URL must have the same protocol as the original.

## Handle some requests, pass on the rest

`route.fallback()` hands the request to the next matching route, or to the server if there is none. This lets a test refine routes that a `beforeEach` has set:

```typescript
test.beforeEach(async ({ device }) => {
  await device.route('**/api/**', (route) => route.fulfill({ json: {} }));
});

test('sends the order', async ({ device, screen }) => {
  const orders: unknown[] = [];
  await device.route('**/api/orders', async (route) => {
    if (route.request().method() === 'POST') {
      orders.push(route.request().postDataJSON());
    }
    await route.fallback();
  });

  await screen.getByText('Place Order').tap();
  await expect.poll(() => orders.length).toBe(1);
});
```

`fallback()` takes the same changes as `continue()`. The next handler sees the changed request, but which routes match is always decided by the original URL, as Playwright documents it.

To block everything except images:

```typescript
await device.route((url) => !/\.(png|jpe?g)$/.test(url.pathname), (route) => route.abort());
```

## Requests made at launch

With an app running, `device.route()` returns once its requests are really being intercepted, so the next tap is always covered. The first `route()` after an app launch can take 10 seconds or more on iOS, because Mobilewright has to attach to the app. Allow for that in your [test timeout](../test/timeouts.md).

Routes last until the test ends, and apply again to every app you launch in it with `device.launchApp()`. You can also set them before the launch:

```typescript
test.use({ autoAppLaunch: false });

test('shows the mocked menu', async ({ device, screen }) => {
  await device.route('**/menu.json', (route) => route.fulfill({ path: 'fixtures/menu.json' }));
  await device.launchApp('com.example.app');
});
```

Mobilewright attaches after the app has come to the foreground, so requests that the app makes while it starts are missed.

If the test has not launched an app, `device.route()` tries the app in front. When that app can't be intercepted, for example because it is the home screen or a release build, `route()` still returns and waits for `device.launchApp()`. Until then no request is intercepted. If the test ends without a launch, it fails and tells you why the app in front could not be intercepted.

`device.installApp()` leaves interception on. If it replaces the app that is being intercepted, launch the app again: the routes apply to the new one. A test that ends without that launch fails.

When `device.launchApp()` fails, nothing is intercepted until another launch works. A test that catches the error and ends without one fails, because the app may be running and use the real server. If a test expects a launch to fail, call `await device.unrouteAll()` before it.

An app that is started by `device.openUrl()` is not intercepted. `openUrl()` throws when there are routes and no launched app. Launch the app first, then open the URL.

## Remove routes

```typescript
await device.unroute('**/api/orders');          // every route with this URL
await device.unroute('**/api/orders', handler); // only the one with this handler
await device.unrouteAll();
```

Handlers that are running go on. `device.unrouteAll({ behavior: 'wait' })` waits for them, and `'ignoreErrors'` ignores what they throw. You don't need to remove routes at the end of a test, unless a handler makes assertions: see below.

## When a test fails

A handler that throws, including by a failed `expect()`, fails the test, like `expect.soft()` does. The test goes on, and the app gets a network error for the request.

Handlers that make assertions must finish before the test ends. Otherwise a failure can be missed, or an `expect.soft()` can be counted against the next test. Wait for them at the end of the test:

```typescript
await device.unrouteAll({ behavior: 'wait' });
```

A handler may also leave a request unanswered, for example to test a loading state. That does not fail the test.

The test also fails when interception stops by itself, for example because the app crashed. Otherwise the rest of the test would use the real server without telling you.

## Limits

- Only debug builds: an iOS build with the `get-task-allow` entitlement, or an Android build with `android:debuggable="true"`.
- Only `URLSession` data tasks on iOS and OkHttp on Android. Requests from [web views](./webviews.md), Flutter, WebSockets, `HttpURLConnection`, and `URLSession` upload and download tasks go through untouched.
- On iOS, while there is any route, all requests that continue to the server are sent by Mobilewright's own session, even when no route matches. This skips the app's certificate pinning, private cookies and custom authentication, so a request that the app should reject can succeed. Do not use routes in tests of those features.
- Answer within 60 seconds. After that the request goes to the real server. The time starts again when a `route.fetch()` ends, and after a `fetch()` the request fails with a network error instead, so that it is not sent twice.
- When more than 256 requests are waiting at once, the ones after that go to the real server.
- A body in `fulfill()`, `continue()` or `fetch()`, and a response that `fetch()` returns, can have up to 4 MB. A larger one throws.
- Request bodies over 256 KB, and streams of unknown length, can't be read. `postData()` throws on iOS and returns `null` on Android. They still reach the server unchanged.
- On Android, the `content-type` of such a body can only be changed together with the body.
- On iOS, `URLSession.invalidateAndCancel()` does not cancel the requests of the session that are intercepted. Cancelling a request does.
- While a request is being handled, Mobilewright uses most of the connection to the device. Avoid running several device actions at the same time with `Promise.all()`.
- HAR files, `waitForRequest()`, `waitForResponse()`, and the `maxRedirects`, `maxRetries` and `signal` options of `route.fetch()` are not supported.
