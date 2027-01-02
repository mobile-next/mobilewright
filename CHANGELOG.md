## [1.6.1] (2027-01-02)
* BREAK: React Native elements offset might have moved due to a de-duplication bug fix ([#496](https://github.com/mobile-next/mobilewright/pull/496))
* Feat(skills): Maestro migration guide and the mobilewright-migrate-from-maestro skill, and better mappings in the mobilewright-migrate-from-appium skill ([#575](https://github.com/mobile-next/mobilewright/pull/575), [#579](https://github.com/mobile-next/mobilewright/pull/579))
* Fix: steps in reports name what they acted on: `Tap` with `getByText('Sign in')`, instead of `locator.tap()` ([#587](https://github.com/mobile-next/mobilewright/pull/587))
* Fix(iOS): `count()`, `toHaveCount()`, `all()` and `nth()` count an element once. Most React Native elements were counted twice ([#496](https://github.com/mobile-next/mobilewright/pull/496)), thanks to [@anshulsingh1210](https://github.com/anshulsingh1210)
* Fix(driver-mobilenext): a report uploaded to Mobile Next shows each step's own source line, also with a `beforeEach` hook, several projects or `repeatEach` ([#585](https://github.com/mobile-next/mobilewright/pull/585))
* Fix(Android): an Android 11 emulator is listed under its AVD name, as newer ones are. If your `deviceId` is its adb serial, such as `emulator-5554`, change it to the AVD name ([mobilecli#750](https://github.com/mobile-next/mobilecli/pull/750)), reported by [@YichengQiao](https://github.com/YichengQiao), thanks to [@wswebcreation](https://github.com/wswebcreation)
* Fix(Android): typed text can have `\b` and `\x7F` anywhere, which press Backspace and forward delete. Text such as `hello\b\b` failed before ([mobilecli#782](https://github.com/mobile-next/mobilecli/pull/782))
* Fix(iOS): pressing the `forwarddelete` key deletes the character after the cursor. Needs the new agent, run `npx mobilewright install` ([mobilecli#685](https://github.com/mobile-next/mobilecli/pull/685)), thanks to [@wswebcreation](https://github.com/wswebcreation)
* Perf(iOS): pressing many keys in a row is faster, 16 backspaces take under a second instead of more than 5. Needs the new agent ([mobilecli#686](https://github.com/mobile-next/mobilecli/pull/686)), thanks to [@wswebcreation](https://github.com/wswebcreation)
* Chore: upgrade mobilecli to 1.0.33, and `ws` to fix a high severity advisory ([#589](https://github.com/mobile-next/mobilewright/pull/589))

## [1.6.0] (2026-12-29)
* Feat: network interception. `device.route()` lets a test decide what the app's HTTP and HTTPS requests get back, on iOS and Android, with the API of Playwright's `route()`. It needs no proxy, no certificate and no change to the app, only a debug build that uses `URLSession` or OkHttp. It works on local devices and on Mobile Next cloud devices. See the [Network Interception guide](https://mobilewright.dev/docs/guides/network-interception) ([#568](https://github.com/mobile-next/mobilewright/pull/568)), requested by [@rakeshkarkare](https://github.com/rakeshkarkare)
* Feat: mock a response with `route.fulfill()`, from JSON, text or a file, with any status and headers. Test an empty list, a sold-out item or a server error without a special backend ([#568](https://github.com/mobile-next/mobilewright/pull/568))
* Feat: change a real response with `route.fetch()` and `route.fulfill({ response })`, for example the real menu with one dish sold out ([#569](https://github.com/mobile-next/mobilewright/pull/569))
* Feat: test how the app handles a lost connection, or on iOS also a timeout, with `route.abort()`. With `{ times: 1 }` only the first request fails, so a test can check that the app tries again ([#568](https://github.com/mobile-next/mobilewright/pull/568))
* Feat: change a request before it is sent, its URL, method, headers or body, with `route.continue()`, or hand it to the next route with `route.fallback()` ([#568](https://github.com/mobile-next/mobilewright/pull/568))
* Feat: check what the app sends. `route.request()` has the URL, method, headers and body of each request ([#568](https://github.com/mobile-next/mobilewright/pull/568))
* Feat: choose requests with a glob, a regular expression, a function or a `URLPattern`. Routes end with the test, and `device.unroute()` and `device.unrouteAll()` remove them earlier ([#568](https://github.com/mobile-next/mobilewright/pull/568), [#569](https://github.com/mobile-next/mobilewright/pull/569))
* Feat(iOS): `use.animations` works on simulators, where it did nothing before. It applies to the app in front when Mobilewright connects, until that app exits ([mobilecli#765](https://github.com/mobile-next/mobilecli/pull/765))
* Fix(Android): accessibility services such as TalkBack keep running while a test runs ([mobilecli#771](https://github.com/mobile-next/mobilecli/pull/771)), thanks to [@YichengQiao](https://github.com/YichengQiao)
* Fix(Android): `getByWebView().page()` works for a web page with a title, and with two web views on the screen `.nth(1)` is the second one ([mobilecli#739](https://github.com/mobile-next/mobilecli/pull/739)), thanks to [@a1573595](https://github.com/a1573595)
* Fix(Android): reading the screen no longer fails on emulators with a debuggable system image when an element disappears meanwhile ([mobilecli#770](https://github.com/mobile-next/mobilecli/pull/770)), thanks to [@YichengQiao](https://github.com/YichengQiao)
* Fix(Android): emulators in `ANDROID_AVD_HOME` are found when it is set ([mobilecli#775](https://github.com/mobile-next/mobilecli/pull/775)), thanks to [@YichengQiao](https://github.com/YichengQiao)
* Chore: upgrade mobilecli to 1.0.32 ([#580](https://github.com/mobile-next/mobilewright/pull/580), [#583](https://github.com/mobile-next/mobilewright/pull/583))

## [1.5.0] (2026-12-26)
* Feat: pass launch arguments and environment variables to the app, with `device.launchApp(id, { args, env })` or `use.appLaunchOptions`. `env` is iOS only ([#505](https://github.com/mobile-next/mobilewright/pull/505))
* Feat: Mobile Next cloud devices apply `use.animations`, and uninstalling an app that is not installed does nothing, as on local devices ([#518](https://github.com/mobile-next/mobilewright/pull/518))
* Feat(codegen): click a text field in the device preview to type into it. A tap followed by a fill of the same field is recorded as one `fill()` ([#535](https://github.com/mobile-next/mobilewright/pull/535))
* Feat(skills): Appium migration guide and the mobilewright-migrate-from-appium skill ([#490](https://github.com/mobile-next/mobilewright/pull/490)), thanks to [@mobile-kevin](https://github.com/mobile-kevin)
* Fix(driver-mobilenext): `getByWebView()` works on Mobile Next cloud devices ([#529](https://github.com/mobile-next/mobilewright/pull/529))
* Fix: the mobilecli server log, which includes the text a test types, is printed only when `DEBUG` enables `mw:driver-mobilecli`, not for any value of `DEBUG` ([#559](https://github.com/mobile-next/mobilewright/pull/559)), thanks to [@a1573595](https://github.com/a1573595)
* Fix(iOS): typing text that contains `%` no longer crashes the agent ([GHSA-28xg-p2fw-5rh8](https://github.com/mobile-next/mobilecli/security/advisories/GHSA-28xg-p2fw-5rh8)), thanks to [@a1573595](https://github.com/a1573595)
* Fix(iOS): clearing app data twice in a row works on simulators ([mobilecli#688](https://github.com/mobile-next/mobilecli/pull/688)), thanks to [@m-landowski](https://github.com/m-landowski)
* Docs: Flutter and Kotlin Multiplatform guides ([#562](https://github.com/mobile-next/mobilewright/pull/562))
* Chore: upgrade mobilecli to 1.0.30 ([#564](https://github.com/mobile-next/mobilewright/pull/564))

## [1.4.0] (2026-12-24)
* Feat(cli): `mobilewright-cli foreground` prints the bundle ID or package name, name, version and activity of the app on screen ([#534](https://github.com/mobile-next/mobilewright/pull/534))
* Feat: `device.getForegroundApp()` returns `activity`, the activity class on Android and the view controller class on iOS ([#534](https://github.com/mobile-next/mobilewright/pull/534))
* Fix: `getByAltText()` and `getByTitle()` honor `exact: true` in web views, on the page, a locator and an iframe ([#553](https://github.com/mobile-next/mobilewright/pull/553)), thanks to [@a1573595](https://github.com/a1573595)
* Fix(codegen): codegen and `mobilewright-cli` never name a text field locator by the text typed into it. They use the field's test ID, label or placeholder, so a recorded locator still matches after `fill()` ([#539](https://github.com/mobile-next/mobilewright/pull/539))
* Feat(skills): the mobilewright-write-tests skill writes tests that read like the user's steps, and names and tags tests for known bugs with `@regression` ([#527](https://github.com/mobile-next/mobilewright/pull/527))

## [1.3.0] (2026-12-17)
* Chore: upgrade mobilecli to 1.0.29 ([#526](https://github.com/mobile-next/mobilewright/pull/526))
* Fix(iOS): reading the screen waits until the app's animations end, for at most 2 seconds, as it already does on Android. A tap on a sheet or alert that has just opened is no longer lost, which fixes tests that started failing on simulators with 1.2.0 ([mobilecli#668](https://github.com/mobile-next/mobilecli/pull/668)), thanks to [@wswebcreation](https://github.com/wswebcreation)
* Fix: a screen with no elements reads as an empty screen instead of failing, on local and Mobile Next cloud devices ([#523](https://github.com/mobile-next/mobilewright/pull/523), [#520](https://github.com/mobile-next/mobilewright/pull/520), [mobilecli#668](https://github.com/mobile-next/mobilecli/pull/668)), thanks to [@philogical](https://github.com/philogical)
* Fix(iOS): `device.setGeolocation(null)` succeeds when no location was set, on iOS 17 and later ([mobilecli#669](https://github.com/mobile-next/mobilecli/pull/669), [mobilecli#670](https://github.com/mobile-next/mobilecli/pull/670))
* Fix(iOS): an app that was just left for the home screen is no longer brought back when the agent starts on a simulator ([mobilecli#666](https://github.com/mobile-next/mobilecli/pull/666), [mobilecli#670](https://github.com/mobile-next/mobilecli/pull/670))
* Docs: the mobilewright-write-tests skill sets up Mobilewright in a project without a package.json ([#524](https://github.com/mobile-next/mobilewright/pull/524))

## [1.2.0] (2026-12-17)
* Chore: upgrade mobilecli to 1.0.28 ([#521](https://github.com/mobile-next/mobilewright/pull/521))
* Perf(Android): reading the screen is 2 to 7 times faster for most apps ([mobilecli#647](https://github.com/mobile-next/mobilecli/pull/647)), thanks to [@wswebcreation](https://github.com/wswebcreation)
* Perf(iOS): reading the screen is faster, about 3 times on a simulator. The status bar is no longer part of the UI tree, so a locator for its clock or battery finds nothing ([mobilecli#656](https://github.com/mobile-next/mobilecli/pull/656)), thanks to [@wswebcreation](https://github.com/wswebcreation)
* Fix: `page.goto()` and a wait after a reload wait for the new page in webviews of an app, instead of returning on the old one ([mobilecli#663](https://github.com/mobile-next/mobilecli/pull/663))
* Fix(iOS): screen recording works on iOS 27 ([mobilecli#660](https://github.com/mobile-next/mobilecli/pull/660))
* Fix(iOS): the app under test stays in front when the agent starts on a simulator ([mobilecli#662](https://github.com/mobile-next/mobilecli/pull/662))
* Fix(iOS): taps land in the right place while an app is busy, and in iPhone-only apps on an iPad in landscape ([mobilecli#654](https://github.com/mobile-next/mobilecli/pull/654)), thanks to [@winchesterdeeplay](https://github.com/winchesterdeeplay)
* Fix(iOS): real devices mount the developer disk image themselves, for example after a restart ([mobilecli#658](https://github.com/mobile-next/mobilecli/pull/658))

## [1.1.0] (2026-12-10)
* Feat: `dialog.tap()` accepts a regular expression for the button caption ([#500](https://github.com/mobile-next/mobilewright/pull/500))
* Fix: web `textContent()`, `innerText()`, `innerHTML()` and `inputValue()` wait for the element to be attached, not visible, like Playwright ([#371](https://github.com/mobile-next/mobilewright/pull/371))
* Chore: upgrade mobilecli to 1.0.27 ([#509](https://github.com/mobile-next/mobilewright/pull/509))
* Fix: agent port availability is checked on 127.0.0.1, where agents listen ([mobilecli#630](https://github.com/mobile-next/mobilecli/pull/630))
* Fix(iOS): crash reports are listed for simulators ([mobilecli#631](https://github.com/mobile-next/mobilecli/pull/631))
* Fix(Android): Chrome is found without waiting on frozen apps ([mobilecli#638](https://github.com/mobile-next/mobilecli/pull/638))

## [1.0.1] (2026-12-06)
* Fix: polyfill `fill()` with `clearText()` and `typeText()` for older drivers that lack it ([#478](https://github.com/mobile-next/mobilewright/pull/478))
* Chore: upgrade mobilecli to 1.0.26 ([#491](https://github.com/mobile-next/mobilewright/pull/491))
* Feat(iOS): iOS 27 support; the minimum supported iOS version is now 15 ([mobilecli#626](https://github.com/mobile-next/mobilecli/pull/626))

## [1.0.0] (2026-12-02)
* Bumping up major version, Mobilewright is STABLE. Big THANKS to over 70 contributors!
* Feat: support playwright >=1.63.0 as a peer dependency ([#474](https://github.com/mobile-next/mobilewright/pull/474))
* Feat: mobilewright-write-tests agent skill, as a plugin and in the npm package ([#451](https://github.com/mobile-next/mobilewright/pull/451))
* Fix: update ws to fix a high-severity memory exhaustion advisory (GHSA-37g9-w4hg-h9qr) ([#475](https://github.com/mobile-next/mobilewright/pull/475))

## [0.0.73] (2026-11-30)
* Chore: upgrade mobilecli to 1.0.25 ([#472](https://github.com/mobile-next/mobilewright/pull/472))
* Feat(Android): screen recording on real Android devices has no 180-second cap, and the files are about 5 times smaller ([mobilecli#608](https://github.com/mobile-next/mobilecli/pull/608))
* Fix(iOS): device info works on real iOS devices without the agent installed ([mobilecli#604](https://github.com/mobile-next/mobilecli/pull/604))
* Fix(iOS): re-signing skips revoked signing certificates ([mobilecli#571](https://github.com/mobile-next/mobilecli/pull/571))
* Fix(iOS): webview automation works in x86_64 simulator apps ([mobilecli#595](https://github.com/mobile-next/mobilecli/pull/595))
* Fix(iOS): setting orientation and skipping apps with unresolved bundle ids no longer fail ([mobilecli#599](https://github.com/mobile-next/mobilecli/pull/599))
* Fix(Android): mobilecli finds adb under `ANDROID_SDK_ROOT` and the default Linux SDK path ([mobilecli#610](https://github.com/mobile-next/mobilecli/pull/610)), thanks to [@viftode4](https://github.com/viftode4)
* Fix(Android): clipboard calls no longer fail on primitive boolean and long params ([mobilecli#613](https://github.com/mobile-next/mobilecli/pull/613)), thanks to [@viftode4](https://github.com/viftode4)
* Fix(Android): a WebView without a label or resource-id stays in the UI hierarchy ([mobilecli#600](https://github.com/mobile-next/mobilecli/pull/600))
* Fix(Android): a webview evaluate fails fast when a navigation drops its result, instead of hanging ([mobilecli#611](https://github.com/mobile-next/mobilecli/pull/611))
* Fix(Android): devices whose Android version cannot be read are still listed ([mobilecli#593](https://github.com/mobile-next/mobilecli/pull/593))
* Fix(Android): on Android 12 and 13, screen video no longer freezes on a static screen when a recording starts ([mobilecli#609](https://github.com/mobile-next/mobilecli/pull/609), [mobilecli#612](https://github.com/mobile-next/mobilecli/pull/612))
* Docs: README quick starts for all four workflows ([#471](https://github.com/mobile-next/mobilewright/pull/471))

## [0.0.72] (2026-11-23)
* Feat: add the `@mobilewright/mcp` package, wrapping `@mobilenext/mobile-mcp` ([#449](https://github.com/mobile-next/mobilewright/pull/449))
* Feat: webview `locator.tap()` is a real native touch, and `pressSequentially()` types through the device keyboard ([#396](https://github.com/mobile-next/mobilewright/pull/396)), thanks to [@MoemenMostafa](https://github.com/MoemenMostafa)
* Fix: checked, selected and focused state work on Mobile Next cloud devices ([#464](https://github.com/mobile-next/mobilewright/pull/464))
* Fix(iOS): the agent installs on a fresh iOS simulator ([#468](https://github.com/mobile-next/mobilewright/pull/468))

## [0.0.71] (2026-11-21)
* Feat: `frameLocator()` and `contentFrame()` reach same-origin iframes inside a webview ([#395](https://github.com/mobile-next/mobilewright/pull/395)), thanks to [@MoemenMostafa](https://github.com/MoemenMostafa)
* Feat: Playwright's `screenshot` option (`'on'`, `'only-on-failure'`, `'on-first-failure'`, `'off'`) controls when device screenshots are attached. It was silently ignored before ([#465](https://github.com/mobile-next/mobilewright/pull/465))
* Feat: `fill(text, { mask: true })` keeps the typed text out of the step title, so secrets stay out of reports ([#458](https://github.com/mobile-next/mobilewright/pull/458))
* Fix: `toBeEnabled`, `toBeDisabled`, `toBeChecked`, `toBeFocused` and `toBeSelected` fail on a missing element even when negated, like Playwright ([#367](https://github.com/mobile-next/mobilewright/pull/367))
* Fix(inspector): codegen records into the test when later code contains `});` ([#463](https://github.com/mobile-next/mobilewright/pull/463))
* Docs: explain which native attribute each locator reads ([#352](https://github.com/mobile-next/mobilewright/pull/352))

## [0.0.70] (2026-11-17)
* Feat: add the `app` test fixture and `device.app(bundleId)`, with `app.clearData()` to reset an app's data and permissions between tests ([#452](https://github.com/mobile-next/mobilewright/pull/452))
* Fix(iOS): screen size, screenshots and the UI tree follow the foreground app's orientation ([devicekit-ios#107](https://github.com/mobile-next/devicekit-ios/pull/107)), thanks to [@edusperoni](https://github.com/edusperoni)
* Fix(iOS): a device paired over both USB and Wi-Fi is used over USB ([mobilecli#541](https://github.com/mobile-next/mobilecli/pull/541)), thanks to [@Raymondhou0917](https://github.com/Raymondhou0917)
* Fix(iOS): the device agent installs with profile-derived bundle identifiers ([mobilecli#544](https://github.com/mobile-next/mobilecli/pull/544)), thanks to [@wackazong](https://github.com/wackazong)
* Fix(iOS): upgrading over an installed app succeeds when signing with a wildcard provisioning profile ([mobilecli#569](https://github.com/mobile-next/mobilecli/pull/569))
* Fix(Android): opening a URL that no app can handle reports an error ([mobilecli#574](https://github.com/mobile-next/mobilecli/pull/574))
* Fix(Android): devices whose adb serial contains a space are listed ([mobilecli#583](https://github.com/mobile-next/mobilecli/pull/583)), thanks to [@malua](https://github.com/malua)
* Fix(Flutter): offstage widgets are left out of the UI dump ([mobilecli#580](https://github.com/mobile-next/mobilecli/pull/580)), thanks to [@miro-park-cupix](https://github.com/miro-park-cupix)
* Chore: upgrade bundled mobilecli to 1.0.24 ([#453](https://github.com/mobile-next/mobilewright/pull/453))

## [0.0.69] (2026-11-11)
* Feat: add `screen.keyboard.isVisible()` and `screen.keyboard.hide()`, with `hide()` working on real iOS devices in debuggable apps. Custom drivers must now implement `isKeyboardVisible()` and `hideKeyboard()` ([#446](https://github.com/mobile-next/mobilewright/pull/446))
* Feat(cli): `mobilewright test` accepts `--repeat-each`, `--max-failures`, `-x`, `--fail-on-flaky-tests`, `--forbid-only` and the `-g`/`-G`/`-j` short flags ([#444](https://github.com/mobile-next/mobilewright/pull/444))
* Fix(Android): System UI is left out of the UI dump, so locators no longer match status bar elements ([mobilecli#556](https://github.com/mobile-next/mobilecli/pull/556))
* Fix(Android): screen size and orientation follow the display rotation ([mobilecli#545](https://github.com/mobile-next/mobilecli/pull/545)), thanks to [@edusperoni](https://github.com/edusperoni)
* Chore: upgrade bundled mobilecli to 1.0.23 ([#447](https://github.com/mobile-next/mobilewright/pull/447))

## [0.0.68] (2026-11-01)
* Feat(Android): `screen.on('dialog')`, `waitForEvent('dialog')` and `getByRole('alert')` detect Jetpack Compose Material3 alert dialogs ([#423](https://github.com/mobile-next/mobilewright/pull/423))
* Fix: `expect(page)` from `@playwright/test` works with a webview page ([#385](https://github.com/mobile-next/mobilewright/pull/385))
* Fix: a missing mobilecli binary is reported with a clear error instead of crashing on an unhandled spawn error ([#378](https://github.com/mobile-next/mobilewright/pull/378))
* Perf(iOS): dumping the UI is about 3x faster on heavy screens ([mobilecli#523](https://github.com/mobile-next/mobilecli/pull/523)), thanks to [@avilashp-sportsbet](https://github.com/avilashp-sportsbet)
* Fix(Flutter): widgets on large Flutter screens are no longer left out of the UI dump ([mobilecli#546](https://github.com/mobile-next/mobilecli/pull/546)), thanks to [@aluedeke](https://github.com/aluedeke)
* Fix(Android): the device agent starts on x86_64 emulators ([mobilecli#547](https://github.com/mobile-next/mobilecli/pull/547)), thanks to [@aluedeke](https://github.com/aluedeke)
* Docs: add CI best practices guide ([#438](https://github.com/mobile-next/mobilewright/pull/438)) and a guide from a Mobile MCP agent session to a Mobilewright test in CI ([#430](https://github.com/mobile-next/mobilewright/pull/430))
* Docs: add Sauce Labs ([#427](https://github.com/mobile-next/mobilewright/pull/427)), thanks to [@diemol](https://github.com/diemol), and TestMu AI ([#431](https://github.com/mobile-next/mobilewright/pull/431)) cloud provider pages
* Docs: explain how to control test file order ([#429](https://github.com/mobile-next/mobilewright/pull/429))
* Chore: upgrade bundled mobilecli to 1.0.22 ([#441](https://github.com/mobile-next/mobilewright/pull/441))

## [0.0.67] (2026-10-18)
* Feat: add `expect.poll()` and `expect(promise).rejects` / `.resolves`, like Playwright ([#415](https://github.com/mobile-next/mobilewright/pull/415))
* Feat(Android): `getByRole('button')` matches Jetpack Compose buttons, and a role's name falls back to its children's text ([#416](https://github.com/mobile-next/mobilewright/pull/416))
* Fix: `fill()` and `clear()` replace the focused field's text in one step, fixing Jetpack Compose text fields; the driver's `clearText()` is replaced by `fill(text)` ([#419](https://github.com/mobile-next/mobilewright/pull/419))
* Fix: relative `installApps` paths resolve against the config file's directory ([#370](https://github.com/mobile-next/mobilewright/pull/370))
* Fix: round `screen.gesture()` coordinates before sending to mobilecli ([#413](https://github.com/mobile-next/mobilewright/pull/413))
* Docs: `is*` locator reads don't wait, prefer the matching assertion ([#420](https://github.com/mobile-next/mobilewright/pull/420))
* Chore: upgrade bundled mobilecli to 1.0.21 ([#421](https://github.com/mobile-next/mobilewright/pull/421))

## [0.0.66] (2026-10-14)
* Feat(Android): add `screen.on('dialog')` for alerts and permission prompts ([#360](https://github.com/mobile-next/mobilewright/pull/360))
* Feat(iOS): dialogs support, plus `screen.waitForEvent('dialog')` ([#407](https://github.com/mobile-next/mobilewright/pull/407))
* Fix: `expect(page).toHaveURL()` reads the live webview URL instead of the cached one ([#375](https://github.com/mobile-next/mobilewright/pull/375))
* Fix: `toHaveText`/`toContainText` normalize whitespace, accept RegExp and `ignoreCase` like Playwright ([#368](https://github.com/mobile-next/mobilewright/pull/368))
* Fix: web `fill()`/`type()` assign through the native value setter so React controlled inputs update ([#372](https://github.com/mobile-next/mobilewright/pull/372))
* Fix(cli): `reporter: 'html'` in the config file writes to `mobilewright-report` like `--reporter html` ([#377](https://github.com/mobile-next/mobilewright/pull/377))
* Fix(iOS): clear text fields with the HID clear key instead of cmd+a ([#406](https://github.com/mobile-next/mobilewright/pull/406))
* Fix: remove the unused `sharp` dependency, which failed to install on many setups ([#405](https://github.com/mobile-next/mobilewright/pull/405))

## [0.0.65] (2026-10-11)
* Feat: support Android (Termux) by mapping the android platform to the linux binaries ([#394](https://github.com/mobile-next/mobilewright/pull/394), [mobilecli#499](https://github.com/mobile-next/mobilecli/pull/499)), thanks to [@Jobians](https://github.com/Jobians)
* Fix: `installApps` accepts cloud storage references (`storage:…` for Sauce Labs, `bs://…` for BrowserStack, `file:…` for Mobile Next) ([#398](https://github.com/mobile-next/mobilewright/pull/398))
* Fix: uninstalling an app that is not installed is a no-op, and a missing app file is reported by path ([#382](https://github.com/mobile-next/mobilewright/pull/382), [mobilecli#500](https://github.com/mobile-next/mobilecli/pull/500))
* Fix(iOS): dumping the UI no longer times out after 10s on heavy screens ([mobilecli#497](https://github.com/mobile-next/mobilecli/pull/497)), thanks to [@Cassian433](https://github.com/Cassian433)
* Docs: add Allure Report integration guide ([#391](https://github.com/mobile-next/mobilewright/pull/391))
* Chore: upgrade bundled mobilecli to 1.0.19 ([#399](https://github.com/mobile-next/mobilewright/pull/399))

## [0.0.64] (2026-10-05)
* Feat: add `locator.check()`, `uncheck()` and `setChecked()` with Playwright semantics ([#379](https://github.com/mobile-next/mobilewright/pull/379))
* Feat(driver-mobilenext): install apps before allocating a cloud device ([#389](https://github.com/mobile-next/mobilewright/pull/389))
* Feat(iOS): drive Safari tabs with the webview commands, on real devices and simulators ([mobilecli#490](https://github.com/mobile-next/mobilecli/pull/490))
* Feat(Android): drive Chrome tabs with the webview commands over CDP ([mobilecli#489](https://github.com/mobile-next/mobilecli/pull/489))
* Fix: round `doubleTap` and `longPress` coordinates before sending to mobilecli ([#364](https://github.com/mobile-next/mobilewright/pull/364))
* Fix(cli): `doctor` no longer reports Android devices as missing an agent ([#381](https://github.com/mobile-next/mobilewright/pull/381))
* Fix(cli): `doctor` gives Linux advice, skips local SDK checks behind a remote ADB server, and no longer fails on Hyper-V or AEHD setups ([#384](https://github.com/mobile-next/mobilewright/pull/384))
* Fix: match log filters case-insensitively, message as a substring ([mobilecli#483](https://github.com/mobile-next/mobilecli/pull/483))
* Fix: accept hardware button names case-insensitively ([mobilecli#479](https://github.com/mobile-next/mobilecli/pull/479))
* Fix(iOS): reset privacy permissions when clearing an app on a simulator ([mobilecli#486](https://github.com/mobile-next/mobilecli/pull/486))
* Fix(iOS): terminating an app on a simulator reports "process not found" or "not installed" instead of a simctl exit status ([mobilecli#493](https://github.com/mobile-next/mobilecli/pull/493))
* Fix(iOS): list only the simulator's own crash reports, not the host's ([mobilecli#482](https://github.com/mobile-next/mobilecli/pull/482))
* Fix(Android): keep the device in touch mode while typing text ([mobilecli#492](https://github.com/mobile-next/mobilecli/pull/492))
* Fix(Android): report a webview behind another screen as not visible ([mobilecli#488](https://github.com/mobile-next/mobilecli/pull/488))
* Chore: upgrade bundled mobilecli to 1.0.18 ([#388](https://github.com/mobile-next/mobilewright/pull/388))

## [0.0.63] (2026-10-01)
* Fix: webview `expect()` keeps polling when the element is not in the DOM yet ([#358](https://github.com/mobile-next/mobilewright/pull/358))
* Fix: no more orphan mobilecli server, signals are forwarded to the binary ([mobilecli#475](https://github.com/mobile-next/mobilecli/pull/475))
* Feat(iOS): listen on multiple addresses, including IPv6, in `DEVICEKIT_LISTEN_HOST` ([devicekit-ios#92](https://github.com/mobile-next/devicekit-ios/pull/92)), thanks to [@hillct](https://github.com/hillct)
* Fix(iOS): webview evaluate no longer crashes the app on a non-JSON result ([mobilecli#473](https://github.com/mobile-next/mobilecli/pull/473))
* Fix(iOS): report the unfolded screen size on foldable simulators ([devicekit-ios#91](https://github.com/mobile-next/devicekit-ios/pull/91))
* Fix(iOS): landscape screenshots are rotated in the pixels, not with an EXIF tag ([devicekit-ios#93](https://github.com/mobile-next/devicekit-ios/pull/93))
* Fix(iOS): fail the test run when the agent server can't start ([devicekit-ios#94](https://github.com/mobile-next/devicekit-ios/pull/94))
* Fix(iOS): resolve symlinks before the simulator file system sandbox check ([mobilecli#477](https://github.com/mobile-next/mobilecli/pull/477))
* Fix(Android): keep the whole URL when opening it, values after `&` were missing ([mobilecli#472](https://github.com/mobile-next/mobilecli/pull/472))
* Fix(Android): stop the device server when idle or when the daemon exits, freeing uiautomator ([mobilecli#476](https://github.com/mobile-next/mobilecli/pull/476))
* Fix(Android): quote package names passed to adb shell ([mobilecli#471](https://github.com/mobile-next/mobilecli/pull/471))
* Feat(driver-mobilenext): `apiKey` defaults to the `MOBILENEXT_API_KEY` environment variable ([#359](https://github.com/mobile-next/mobilewright/pull/359))

## [0.0.62] (2026-09-29)
* Feat: add `device.setFoldState()` to fold and unfold foldable iOS simulators and Android emulators, by state or hinge angle ([#354](https://github.com/mobile-next/mobilewright/pull/354))
* Feat(Flutter): `getByTestId()` matches widget keys such as `Key('login-button')` in debug builds ([#353](https://github.com/mobile-next/mobilewright/pull/353))
* Feat(codegen): record open URL and fill actions, and show failed actions in a toast ([#349](https://github.com/mobile-next/mobilewright/pull/349))
* Feat: slider, text field and switch state is reported consistently on Android and iOS ([mobilecli#455](https://github.com/mobile-next/mobilecli/pull/455))
* Fix(iOS): tap, swipe, gestures, screenshots and view tree frames on folded and unfolded foldable simulators ([devicekit-ios#82](https://github.com/mobile-next/devicekit-ios/pull/82), [devicekit-ios#88](https://github.com/mobile-next/devicekit-ios/pull/88), [devicekit-ios#89](https://github.com/mobile-next/devicekit-ios/pull/89))
* Fix(iOS): tap and swipe coordinates are mapped correctly in landscape ([devicekit-ios#83](https://github.com/mobile-next/devicekit-ios/pull/83)), thanks to [@hakanor](https://github.com/hakanor)
* Fix(iOS): view tree frames are no longer offset when the app is rotated to landscape ([devicekit-ios#86](https://github.com/mobile-next/devicekit-ios/pull/86))
* Fix(iOS): background the test runner on iOS 27 simulators ([devicekit-ios#84](https://github.com/mobile-next/devicekit-ios/pull/84))
* Chore: upgrade bundled mobilecli to 1.0.16 ([#353](https://github.com/mobile-next/mobilewright/pull/353), [#355](https://github.com/mobile-next/mobilewright/pull/355))

## [0.0.61] (2026-09-26)
* Feat: add `mobilewright codegen`, a browser UI that records taps and assertions on a live device screenshot into a test ([#346](https://github.com/mobile-next/mobilewright/pull/346))
* Feat: `autoAppLaunch` terminates the app before launching it in the standalone launcher, matching the test fixture ([#347](https://github.com/mobile-next/mobilewright/pull/347))
* Fix(Android): `getByTestId()` matches short resource-ids such as `password_field`, not only `com.example.app:id/password_field` ([#344](https://github.com/mobile-next/mobilewright/pull/344))
* Fix: plain-value `expect()` assertions are reported as a step in the reporter ([#340](https://github.com/mobile-next/mobilewright/pull/340)), thanks to [@marcomaes](https://github.com/marcomaes)
* Docs: mark Flutter as supported ([#336](https://github.com/mobile-next/mobilewright/pull/336))

## [0.0.60] (2026-09-21)
* Feat: `getByRole()` accepts `progressbar`, `alert` and `combobox` ([#332](https://github.com/mobile-next/mobilewright/pull/332))
* Feat: `Role` type is exported from `mobilewright` and `@mobilewright/test` ([#333](https://github.com/mobile-next/mobilewright/pull/333))
* Feat(inspector): suggest a role locator when duplicate test IDs have unique roles ([#330](https://github.com/mobile-next/mobilewright/pull/330))
* Feat(inspector): resizable panes, arrow-key row navigation, sticky raw attributes and favicon ([#329](https://github.com/mobile-next/mobilewright/pull/329))
* Feat(iOS): slider, picker, alert, list, tab, link and navigation bar elements are returned in the view tree, so `getByRole()` can match them ([mobilecli#440](https://github.com/mobile-next/mobilecli/pull/440))
* Fix: honour `DO_NOT_TRACK` and require Node.js >= 22.12.0 in every package ([#326](https://github.com/mobile-next/mobilewright/pull/326))
* Fix(doctor): stop suggesting a nonexistent `JAVA_HOME` path on Windows ([#325](https://github.com/mobile-next/mobilewright/pull/325))
* Fix(Android): the view tree is no longer stale after fast content changes, such as a Compose `LazyRow` loading its items ([mobilecli#439](https://github.com/mobile-next/mobilecli/pull/439))
* Fix(Android): screen capture works on Android 12 and 13 ([mobilecli#435](https://github.com/mobile-next/mobilecli/pull/435))
* Fix(Android): apps and urls launch on the default display ([mobilecli#442](https://github.com/mobile-next/mobilecli/pull/442))
* Chore: upgrade bundled mobilecli to 1.0.13 ([#331](https://github.com/mobile-next/mobilewright/pull/331), [#334](https://github.com/mobile-next/mobilewright/pull/334))
* Docs: add Windows setup page ([#323](https://github.com/mobile-next/mobilewright/pull/323))

## [0.0.59] (2026-09-16)
* Feat: add `@mobilewright/cli`, a token-efficient agent CLI for driving devices ([#307](https://github.com/mobile-next/mobilewright/pull/307))
* Feat: CLI prints Mobilewright code after every action, adds agent skill, apps, logs, video and element screenshots ([#308](https://github.com/mobile-next/mobilewright/pull/308))
* Feat: report test runs as running while they execute ([#312](https://github.com/mobile-next/mobilewright/pull/312))
* Feat: forward `onTestBegin`, `onStdOut`, `onStdErr` and `onError` to driver `TestObserver` ([#311](https://github.com/mobile-next/mobilewright/pull/311))
* Fix: queue workers on cloud concurrency limit instead of failing tests ([#310](https://github.com/mobile-next/mobilewright/pull/310))
* Fix: log why device allocation silently waits when no device matches ([#313](https://github.com/mobile-next/mobilewright/pull/313))
* Fix: throw clear error in `screen` fixture when device setup did not complete ([#314](https://github.com/mobile-next/mobilewright/pull/314))
* Fix: flatten `screen.gesture()` pointers for mobilecli gestures ([#305](https://github.com/mobile-next/mobilewright/pull/305))
* Fix: fail fast when no device can match the allocation criteria ([#309](https://github.com/mobile-next/mobilewright/pull/309)), thanks to [@rahul-system](https://github.com/rahul-system)
* Fix: keep device allocation alive during slow app uploads ([#315](https://github.com/mobile-next/mobilewright/pull/315))
* Fix: address review comments on the agent CLI ([#316](https://github.com/mobile-next/mobilewright/pull/316))
* Fix: catch synchronous errors in the upload keepalive timer ([#317](https://github.com/mobile-next/mobilewright/pull/317))
* Chore: require Node.js >= 22.12, now tested in CI ([#303](https://github.com/mobile-next/mobilewright/pull/303), [#319](https://github.com/mobile-next/mobilewright/pull/319))
* Chore: upgrade bundled mobilecli to 1.0.11 ([#318](https://github.com/mobile-next/mobilewright/pull/318))
* Perf(Android): tap, long press, swipe, button, keys and text go through the embedded agent instead of `adb shell input` ([mobilecli#412](https://github.com/mobile-next/mobilecli/pull/412)), thanks to [@akexorcist](https://github.com/akexorcist)
* Perf(iOS): stop tearing down and relaunching the agent on every call ([mobilecli#406](https://github.com/mobile-next/mobilecli/pull/406)), thanks to [@bjjeong](https://github.com/bjjeong)
* Fix(iOS): restore iOS 14 support ([devicekit-ios#75](https://github.com/mobile-next/devicekit-ios/pull/75), [devicekit-ios#76](https://github.com/mobile-next/devicekit-ios/pull/76)), thanks to [@hakanor](https://github.com/hakanor)
* Fix(Android): report the real app name for the foreground app, including on devices with more than one display ([mobilecli#403](https://github.com/mobile-next/mobilecli/pull/403), [mobilecli#423](https://github.com/mobile-next/mobilecli/pull/423)), thanks to [@akexorcist](https://github.com/akexorcist)
* Fix: don't hang on a locked keyring when reading credentials ([mobilecli#408](https://github.com/mobile-next/mobilecli/pull/408)), thanks to [@EnglandLobster](https://github.com/EnglandLobster)
* Docs: add TestingBot cloud provider page ([#306](https://github.com/mobile-next/mobilewright/pull/306))

## [0.0.58] (2026-09-10)
* Feat: upgrade playwright to 1.63.0 and adapt to internal runner API changes ([#299](https://github.com/mobile-next/mobilewright/pull/299)), thanks to [@marcomaes](https://github.com/marcomaes)
* Feat: add `expect.soft` for non-fatal assertions ([#300](https://github.com/mobile-next/mobilewright/pull/300))
* Feat: update to telemetry upon `mobilewright test` ([#301](https://github.com/mobile-next/mobilewright/pull/301))

## [0.0.57] (2026-09-08)
* Chore: upgrade playwright to 1.62.1 ([#274](https://github.com/mobile-next/mobilewright/pull/274)), thanks to [@marcomaes](https://github.com/marcomaes)
* Chore: upgrade bundled mobilecli to 1.0.9, the Android on-screen keyboard is no longer returned by `getViewTree` ([#295](https://github.com/mobile-next/mobilewright/pull/295))
* Docs: add geolocation guide ([#296](https://github.com/mobile-next/mobilewright/pull/296))

## [0.0.56] (2026-09-06)
* Feat: add `device.setGeolocation` for overriding the device GPS location ([#279](https://github.com/mobile-next/mobilewright/pull/279))
* Chore: upgrade bundled mobilecli to 1.0.8 and use clip for element screenshots, remove sharp package ([#289](https://github.com/mobile-next/mobilewright/pull/289), [#290](https://github.com/mobile-next/mobilewright/pull/290))
* Chore: require Node.js >= 20.19 ([#291](https://github.com/mobile-next/mobilewright/pull/291))
* Docs: add Requirements and `doctor` check to Installation, correct the scaffold walkthrough ([#292](https://github.com/mobile-next/mobilewright/pull/292))
* Docs: add Cloud Providers section with Mobile Next Cloud and BrowserStack guides ([#285](https://github.com/mobile-next/mobilewright/pull/285))
* Docs: fix typos and update docs ([#287](https://github.com/mobile-next/mobilewright/pull/287)), thanks to [@eilinwis](https://github.com/eilinwis)

## [0.0.55] (2026-09-01)
* Fix: resolve mobilecli binary from its per-platform optional dependency instead of `mobilecli/bin`, and support win32-arm64 ([#282](https://github.com/mobile-next/mobilewright/pull/282))

## [0.0.54] (2026-09-01)
* Feat: add radio role mapping to query engine ([#277](https://github.com/mobile-next/mobilewright/pull/277))
* Chore: update bundled mobilecli to 1.0.7 — npm package split into per-platform binaries, shrinking `node_modules` by ~70MB ([#276](https://github.com/mobile-next/mobilewright/pull/276), [mobilecli#134](https://github.com/mobile-next/mobilecli/pull/134))
* Fix(iOS): don't fail device listing when one connected device is untrusted ([mobilecli#373](https://github.com/mobile-next/mobilecli/pull/373))
* Feat(iOS): surface enabled, selected and focused attributes in UI dumps ([mobilecli#369](https://github.com/mobile-next/mobilecli/pull/369))
* Perf(Android): faster screenshots via on-device agent ([mobilecli#368](https://github.com/mobile-next/mobilecli/pull/368))

## [0.0.53] (2026-08-13)
* Feat: filter device allocation by `deviceType` (simulator/emulator/real) and `osVersion` constraint expressions like `"17"` or `">=17 <19"` ([#269](https://github.com/mobile-next/mobilewright/pull/269))
* Feat: accept driver instances instead of `{type, ...}` config objects ([#260](https://github.com/mobile-next/mobilewright/pull/260)); legacy config objects are converted automatically with a deprecation warning ([#267](https://github.com/mobile-next/mobilewright/pull/267))
* Feat: drivers can observe the test run via `TestObserver` lifecycle hooks (`onRunStart`, `onTestEnd`, `onRunEnd`) ([#267](https://github.com/mobile-next/mobilewright/pull/267))
* Fix: screen and device actions (`screenshot`, `swipe`, `launchApp`, `terminateApp`, …) now appear as steps in the test report ([#267](https://github.com/mobile-next/mobilewright/pull/267))
* Refactor: split the driver contract into `DeviceAllocator` and `MobilewrightSession` interfaces ([#267](https://github.com/mobile-next/mobilewright/pull/267))
* Chore: update brace-expansion package for security ([#261](https://github.com/mobile-next/mobilewright/pull/261))

## [0.0.52] (2026-08-01)
* Feat: add per-project `deviceId` and expose the resolved `device.id` ([#257](https://github.com/mobile-next/mobilewright/pull/257))
* Feat(driver-mobilecli): surface selected, checked, and focused state from UI dumps ([#252](https://github.com/mobile-next/mobilewright/pull/252), [mobilecli#320](https://github.com/mobile-next/mobilecli/pull/320)), thanks to [@sjy](https://github.com/sjy)
* Fix(Android): map `ToggleButton` elements to the `switch` role ([#256](https://github.com/mobile-next/mobilewright/pull/256))
* Perf(driver-mobilecli): check agent status once per device instead of once per test ([#251](https://github.com/mobile-next/mobilewright/pull/251))
* Chore: update bundled mobilecli to 1.0.0 ([#258](https://github.com/mobile-next/mobilewright/pull/258))
* Fix(iOS): select the correct certificate for the given provisioning profile ([mobilecli#325](https://github.com/mobile-next/mobilecli/pull/325))
* Fix(iOS): correct UI element positions inside nested windows ([mobilecli#321](https://github.com/mobile-next/mobilecli/pull/321))
* Fix(iOS): restore Xcode 26.5 testing and simulator agent version checks and upgrades ([mobilecli#324](https://github.com/mobile-next/mobilecli/pull/324))
* Fix(Android): prevent device detection from hanging when `adbd` needs a 'kill-server' ([mobilecli#322](https://github.com/mobile-next/mobilecli/pull/322))

## [0.0.51] (2026-07-29)
* Feat(expect): support a custom message argument, like Playwright ([#241](https://github.com/mobile-next/mobilewright/pull/241))
* Fix(core): match Android fully-qualified widget types in getByRole and export the Role type ([#186](https://github.com/mobile-next/mobilewright/pull/186)), thanks to [@Dhakshath11](https://github.com/Dhakshath11)
* Fix(web-locator): coerce a non-boolean injected verdict so expect() fails cleanly ([#243](https://github.com/mobile-next/mobilewright/pull/243))
* Refactor(inspector): share core's role map and type normalization, so role suggestions match getByRole on Android ([#244](https://github.com/mobile-next/mobilewright/pull/244))
* Chore: update mobilecli to 0.3.88 which fixes app installation timeouts over jsonrpc

## [0.0.50] (2026-07-15)
* Feat(driver-mobilenext): allocate devices via the sessions REST API ([#228](https://github.com/mobile-next/mobilewright/pull/228))
* Feat(inspector): add element attributes in sidebar ([#227](https://github.com/mobile-next/mobilewright/pull/227)), thanks to [@sarang-code2](https://github.com/sarang-code2)
* Fix(inspector): per-op timeouts + partial retry to prevent mobilecli worker pool deadlock ([#229](https://github.com/mobile-next/mobilewright/pull/229)), thanks to [@sarang-code2](https://github.com/sarang-code2)
* Fix: resolve fully-qualified native types in getByRole ([#196](https://github.com/mobile-next/mobilewright/pull/196))
* Fix(test): merge project-level use into config for actionTimeout and other options ([#227](https://github.com/mobile-next/mobilewright/pull/227)), thanks to [@sarang-code2](https://github.com/sarang-code2)

## [0.0.49] (2026-07-11)
* Fix(driver): do not fall back to accessibility name for testId identifier ([#224](https://github.com/mobile-next/mobilewright/pull/224))

## [0.0.48] (2026-07-01)
* Fix(ci): fixed publishing of @mobilewright/inspector
* Fix(ci): run "npm publish --dry-run" on all packages prior to publishing any

## [0.0.47] (2026-06-30)
* Feat: add mobilewright inspect command with browser-based element inspector ([#213](https://github.com/mobile-next/mobilewright/pull/213)), thanks to [@marcomaes](https://github.com/marcomaes)

## [0.0.46] (2026-06-17)
* Feat: device-level settings with animations toggle ([#201](https://github.com/mobile-next/mobilewright/pull/201))
* Chore: update bundled mobilecli to 0.3.85 ([#203](https://github.com/mobile-next/mobilewright/pull/203))

## [0.0.45] (2026-06-15)
* Feat(Locator): `locator.clear()` empties a text field, and `fill()` now auto-clears before typing ([#195](https://github.com/mobile-next/mobilewright/pull/195))
* Feat(Agent): automatically update the agent on `install` when versions differ
* Feat(Android): add placeholder field to Android `dump ui`
* Fix(Android): restore missing Android EditText if it had no value, no hint, no id (but was clickable)
* Feat: return installed app metadata from `apps install`
* Feat(Android): Android `list apps` now includes version and versionCode
* Fix: scale press-keys RPC timeout by key count
* Fix(iOS): match agent bundle id by suffix to support re-signed runner
* Chore: update npm packages for security ([#193](https://github.com/mobile-next/mobilewright/pull/193))
* Chore: update bundled mobilecli to 0.3.84 ([#199](https://github.com/mobile-next/mobilewright/pull/199))

## [0.0.44] (2026-06-12)
* Feat: add `activity` to `LaunchOptions` ([#182](https://github.com/mobile-next/mobilewright/pull/182))
* Feat(driver-mobilenext): upload test report by default unless `uploadReport` is off ([#188](https://github.com/mobile-next/mobilewright/pull/188))
* Feat(driver-mobilenext): log periodic progress during app upload to S3 ([#187](https://github.com/mobile-next/mobilewright/pull/187))

## [0.0.43] (2026-06-12)
* Feat: add `device.screenSize()` returning width, height, scale ([#179](https://github.com/mobile-next/mobilewright/pull/179))
* Feat: expose `doubleTap()`, `longPress()`, `gesture()` on Screen ([#178](https://github.com/mobile-next/mobilewright/pull/178))
* Feat: add `filter()`, `and()`, `or()` to Locator ([#177](https://github.com/mobile-next/mobilewright/pull/177))
* Fix: added missing webview types ([#183](https://github.com/mobile-next/mobilewright/pull/183))

## [0.0.42] (2026-06-09)
* Feat: adding Playwright webview support with `getByWebView()` locator ([#172](https://github.com/mobile-next/mobilewright/pull/172))
* Feat: test result upload to mobilenext.ai ([#147](https://github.com/mobile-next/mobilewright/pull/147))
* Feat: Playwright-idiomatic timeout configuration ([#155](https://github.com/mobile-next/mobilewright/pull/155))
* Feat: collect code snippets from each test step for mobilenext report ([#157](https://github.com/mobile-next/mobilewright/pull/157))
* Feat: additional debug logs around mobilenext test report upload ([#161](https://github.com/mobile-next/mobilewright/pull/161))

## [0.0.41] (2026-05-26)
* Refactor: rename `mobile-use` driver to `mobilenext` ([#146](https://github.com/mobile-next/mobilewright/pull/146))
* Chore(driver-mobilecli): update mobilecli to fix websocket 1006 errors ([#150](https://github.com/mobile-next/mobilewright/pull/150))

## [0.0.39] (2026-05-21)
* Feat: add test step instrumentation for HTML reporter ([#144](https://github.com/mobile-next/mobilewright/pull/144))
* Feat: add Dockerfile for mobilewright image, multi-arch for arm64 and amd64 ([#143](https://github.com/mobile-next/mobilewright/pull/143))
* Fix(locator): `isVisible()` no longer swallows driver/session errors — only returns `false` for element-not-found failures, rethrows all other errors ([#138](https://github.com/mobile-next/mobilewright/pull/138)), thanks to [@JustasMonkev](https://github.com/JustasMonkev)

## [0.0.38] (2026-05-17)
* Fix(ios): call `getForegroundApp()` before `launchApp()` in mobilecli driver to ensure DeviceKit is running first, preventing a race where its startup minimizes the newly-launched app ([#89](https://github.com/mobile-next/mobilewright/issues/89))
* Fix(android): using instruments to get view tree, solves bug when constant UI change would fail "uiautomator dump" (fix is in mobilecli 0.3.74)
* General: skip redundant `mobilecli devices` shell-outs in `connect()` and `installApp()` when device type is already known, reducing test startup time by ~4s
* General: break early if installApps points to non-zip containers, before allocating devices
* General: added plenty of verbose logs when `DEBUG=mw:*`

## [0.0.37] (2026-05-16)
* Feat: add installApps to per-project overrides ([#133](https://github.com/mobile-next/mobilewright/pull/133))
* Feat: export HardwareButton from @mobilewright/core and add LOCK button ([#132](https://github.com/mobile-next/mobilewright/pull/132))
* Fix: use Number.NaN and String.raw in tests ([#93](https://github.com/mobile-next/mobilewright/pull/93)), thanks to [@khanhdodang](https://github.com/khanhdodang)

## [0.0.36] (2026-05-16)
* Feat: add toHaveCount and toBeEmpty assertions ([#122](https://github.com/mobile-next/mobilewright/pull/122)), thanks to [@alexC2K](https://github.com/alexC2K)
* Feat: add device info annotations to test report ([#125](https://github.com/mobile-next/mobilewright/pull/125))
* Feat(test): attach accessibility tree on test failure via saveTreeOnFailure ([#111](https://github.com/mobile-next/mobilewright/pull/111)), thanks to [@farhanlabib](https://github.com/farhanlabib)
* Feat: add eslint with @typescript-eslint and @stylistic rules ([#127](https://github.com/mobile-next/mobilewright/pull/127))
* Fix(driver): reject .ipa installs on iOS simulators with a clear error ([#74](https://github.com/mobile-next/mobilewright/pull/74)), thanks to [@krismuhi](https://github.com/krismuhi)
* Fix: only catch LocatorError in expect assertions, rethrow unexpected errors ([#126](https://github.com/mobile-next/mobilewright/pull/126))
* Fix: respect autoAppLaunch config option in test fixture ([#110](https://github.com/mobile-next/mobilewright/pull/110)), thanks to [@farhanlabib](https://github.com/farhanlabib)

## [0.0.35] (2026-05-12)
* Fix(android): updated mobilecli to 0.3.73 to fix missing elements that had non-null resource-id ([#120](https://github.com/mobile-next/mobilewright/pull/120))

## [0.0.34] (2026-05-12)
* Feat(locator): `locator.exists()` is now available — returns `true` if the element is present in the view tree
* Fix: `--config` flag is now correctly honored in fixtures and device-pool setup ([#109](https://github.com/mobile-next/mobilewright/pull/109))
* Fix(android): moved away from monkey to run apps, fixes apks compiled with 'test' flag

## [0.0.33] (2026-05-07)
* Fix(android): warn and continue when foreground app check fails on launch instead of throwing error, thanks [@farhanlabib](https://github.com/farhanlabib) ([#102](https://github.com/mobile-next/mobilewright/pull/102))

## [0.0.32] (2026-05-05)
* Fix: updated mobilecli to fix 'SYS_KEYS has no physical keys but with factor 2.0%' error on certain Android devices

## [0.0.31] (2026-05-04)
* Feat: `screen.getByPlaceholder()` is now available ([#84](https://github.com/mobile-next/mobilewright/pull/84))
* Feat: `launchApp()` now waits for the app to reach the foreground before continuing; pass `noWaitAfter: true` to skip ([#80](https://github.com/mobile-next/mobilewright/pull/80))
* Feat: Add anonymous telemetry for `test`, `doctor`, and `init` commands - see README for opt-out ([#79](https://github.com/mobile-next/mobilewright/pull/79))
* Feat: `init` example test template now includes a `device` param and doc comments ([#86](https://github.com/mobile-next/mobilewright/pull/86))
* Fix: mobilewright --version now reads from `package.json` instead of the hardcoded `'0.0.1'` ([#78](https://github.com/mobile-next/mobilewright/pull/78))

## [0.0.30] (2026-05-01)
* Fix(config): `loadConfig()` now uses `pathToFileURL` for dynamic import — fixes config not loading on Windows
* Fix(doctor): Suggest `Microsoft.OpenJDK.17` instead of Azul Zulu for Windows JDK installs
* Feat(test): `swipe` on a locator — e.g. swipe left on a list item
* Docs: Added Windows instructions for enabling debug logs (`$env:DEBUG` / `set DEBUG`)

## [0.0.29] (2026-04-30)
* General: mobilecli agent is automatically installed on simulators and emulators at connect time — no manual `mobilewright install` step needed
* Fix(cli): `npx mobilewright init` now works correctly — templates were missing from the published dist
* Fix(driver-mobilecli): Windows 11 is now supported — `win32-x64` resolves to `mobilecli-windows-amd64.exe`

## [0.0.28] (2026-04-29)
* Fix(test): Stream cloud recordings to disk instead of loading into memory — safe for large video files
* Fix(test): Video attachments now work with the cloud drivers
* Fix(cli): Fixed HTML report branding so it now applies when the `html` reporter is configured

## [0.0.27] (2026-04-28)
* General: New worker/device-pool architecture: workers acquire devices from a shared pool instead of each worker owning a dedicated device
* General: Track installed apps per slot to skip re-install when the same worker reuses a device
* General: Per-allocation timeouts via `AbortSignal`; pool shutdown drains waiters and releases all slots
* General: Stack traces from `expect()` failures now omit mobilewright frames — set `MWDEBUGIMPL=1` to see them
* General: Upgrade mobilecli to `0.3.67`
* CLI: Add `--shard` option to the `test` command for multi-host sharding of tests
* CLI: Add `mobilewright merge-reports` command, needed for sharding
* Fix: Fix 'text' field from viewTree to fetch from dump's 'text' instead of 'label', thanks to [emor](https://github.com/emor)
* Fix(allocator-factory): Throw on unknown driver type instead of silently falling back to mobile-use
* Fix(driver-mobile-use): Only call `fleet.release` on disconnect when this instance owns the lease
* Fix(device-pool): Re-queue waiters on `NoDeviceAvailableError`; treat `NaN` `--workers` as 1
* Fix(rpc-client): Close WebSocket nicely with code 1000 and await the close handshake on `disconnect()`

## [0.0.26] (2026-04-22)
* Fix(driver-mobile-use): Device allocation now correctly waits for provisioning to complete 
* Fix(driver-mobile-use): `devices.list` response properly unwrapped from `{ devices: [...] }` envelope
* Fix(driver-mobile-use): `installApp` upload now includes `duplex: 'half'` required by Node.js for stream bodies

## [0.0.25] (2026-04-22)
* General: Add `installApps` config option to install apps before launching
* General: Add `autoAppLaunch` config option to skip automatic app launch (default: `true`)
* Fix: `loadConfig()` now unwraps double-wrapped default exports caused by Playwright's transpiler
* Fix(driver-mobile-use): Handle `allocating` state from mobile-use.com, wait until device is ready
* Fix(driver-mobile-use): `installApp` uploads file via `uploads.create`

## [0.0.24] (2026-04-22)
* General: Add `@mobilewright/driver-mobile-use` package for mobile-use.com cloud device support
* General: Refactor `ConnectionConfig` — replace required `deviceId` with required `platform`, optional `deviceId`, `deviceName`, `osVersion`
* General: Move device resolution into drivers — mobilecli resolves locally
* General: Add missing `scale` field to getScreenSize response
* General: Default `workers: 1` in `defineConfig` — mobile tests target a single device, changeable for cloud
* General: Add `debug` logging to both drivers (`DEBUG=mw:*` to enable)
* General: Improve WebSocket error messages with close code and reason
* General: Add `toMatch`, `toBeInstanceOf`, `toBeDefined`, `toBeGreaterThanOrEqual`, `toBeLessThanOrEqual`, `toBeNaN`, `toContainEqual`, `toHaveLength`, `toHaveProperty`, `toMatchObject`, `toStrictEqual`, `toThrow` assertions
* General: Handle both flat array and `{ apps: [...] }` response in `listApps`, thanks to [emor](https://github.com/emor)
* Docs: Add troubleshooting guide with `DEBUG=mw:*` and `mobilewright doctor` usage
* Tests: Add cross-driver integration test suite (`e2e/`)
* Fix: `LaunchOptions.locale` renamed to `locales` (to match mobilecli server protocol)
* Fix: `gesture()` now sends `actions` param to match OpenRPC spec (was incorrectly sending `pointers`)
* Fix: `startRecording` no longer drops `timeLimit: 0`
* Fix: `disconnect()` now properly awaits WebSocket close

## [0.0.22] (2026-04-16)
* General: Add `mobilewright install` command to install agents on devices ([#29](https://github.com/mobile-next/mobilewright/pull/29))
* General: Switch `listDevices()` to use mobilecli cli instead of launching server ([#29](https://github.com/mobile-next/mobilewright/pull/29))
* General: Upgrade mobilecli to `mobilecli@0.3.66` ([#29](https://github.com/mobile-next/mobilewright/pull/29))
* Doctor: Show mobilecli version and detected devices with agent install status ([#30](https://github.com/mobile-next/mobilewright/pull/30))
* Doctor: Show booted iOS simulators with UDIDs ([#30](https://github.com/mobile-next/mobilewright/pull/30))
* Doctor: Remove Homebrew check ([#30](https://github.com/mobile-next/mobilewright/pull/30))
* CI: Add explicit permissions to docs build workflow ([#28](https://github.com/mobile-next/mobilewright/pull/28))

## [0.0.21] (2026-04-14)
* General: Support plain value assertions in `expect()` — `toBe`, `toEqual`, `toBeTruthy`, `toBeFalsy`, `toContain`, `toMatch`, and more ([#17](https://github.com/mobile-next/mobilewright/pull/17))
* CI: Add explicit permissions and `npm audit` to CI workflow ([#19](https://github.com/mobile-next/mobilewright/pull/19))
* CI: Use `npm ci` instead of `npm install` and add CODEOWNERS ([#20](https://github.com/mobile-next/mobilewright/pull/20))

## [0.0.20] (2026-04-13)
* General: Add `count()`, `all()`, `first()`, `last()`, `nth()` to Locator for collection operations ([#10](https://github.com/mobile-next/mobilewright/pull/10))
* General: Add `screen.goBack()` convenience method for Android ([#11](https://github.com/mobile-next/mobilewright/pull/11))
* General: Add `toBeHidden()` assertion ([#11](https://github.com/mobile-next/mobilewright/pull/11))
* General: Rename `toHaveFocus()` to `toBeFocused()` for naming consistency ([#11](https://github.com/mobile-next/mobilewright/pull/11))
* General: Copy README into mobilewright package before npm publish ([#14](https://github.com/mobile-next/mobilewright/pull/14))

## [0.0.19] (2026-04-13)
* General: Add `screen.viewTree()` to dump the UI view hierarchy ([#12](https://github.com/mobile-next/mobilewright/pull/12))
* General: Add `mobilewright screenshot` CLI command ([#9](https://github.com/mobile-next/mobilewright/pull/9))
* General: Update mobilecli to 0.1.64

## [0.0.18] (2026-04-02)
* General: Fix mobilecli binary resolution using `createRequire` to work reliably from npx caches, global installs, and local node_modules ([#7](https://github.com/mobile-next/mobilewright/pull/7))

## [0.0.17] (2026-04-02)
* General: Add `mobilewright init` command to scaffold config and example test ([#2](https://github.com/mobile-next/mobilewright/pull/2))
* General: Improve html test report template with click-to-fullscreen screenshots ([#6](https://github.com/mobile-next/mobilewright/pull/6))
* General: Add `getByPlaceholder` locator for matching elements by placeholder text ([#4](https://github.com/mobile-next/mobilewright/pull/4))
* General: Add `toBeDisabled`, `toBeSelected`, `toHaveFocus`, `toBeChecked`, and `toHaveValue` assertions ([#4](https://github.com/mobile-next/mobilewright/pull/4))
* General: Add `isSelected`, `isFocused`, `isChecked`, and `getValue` locator queries ([#4](https://github.com/mobile-next/mobilewright/pull/4))
* General: Support `testId` matching against full Android `resourceId` for Appium migration ([#4](https://github.com/mobile-next/mobilewright/pull/4))
* General: Fix swipe command to convert direction to start/end coordinates for mobilecli RPC ([#5](https://github.com/mobile-next/mobilewright/pull/5))
* Android: Map React Native view types (ReactViewGroup, ReactTextView, ReactEditText, ReactImageView, ReactScrollView) to semantic roles ([#4](https://github.com/mobile-next/mobilewright/pull/4))
* Android: Parse `isChecked` state from UI hierarchy ([#4](https://github.com/mobile-next/mobilewright/pull/4))
