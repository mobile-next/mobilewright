import { DetailPane, Inspector, ScreenshotPane, applyTheme, escQ, locatorCode, makeResizable } from './app.js'
import { ViewTreePane } from './view-tree.js'
import { insertBeforeBodyEnd, replaceLastBodyLine } from './codegen-source.js'
import { fieldOf, findSameField, isSameField } from './codegen-field.js'

// What the generated code runs under: the @mobilewright/test runner, or a plain script using the library.
// Recorded lines are the same for both, since each exposes `device` and `screen`; only the wrapper differs.
const TARGETS = {
  test: {
    render: (platform, body) => `import { test, expect } from '@mobilewright/test';

test('test', async ({ device, screen }) => {
${body}});
`,
    bodyEnd: '});',
    indent: '  ',
  },
  library: {
    render: (platform, body) => `import { ${platform}, expect } from 'mobilewright';

const device = await ${platform}.launch();
const { screen } = device;

${body}await device.close();
`,
    bodyEnd: 'await device.close();',
    indent: '',
  },
}

const DEFAULT_TARGET = 'test'

const DEFAULT_PLATFORM = 'ios'

const TREE_OPEN_STORAGE_KEY = 'mobilewright-codegen-tree-open'

const TARGET_STORAGE_KEY = 'mobilewright-codegen-target'

const COPIED_FEEDBACK_MS = 1500

const ERROR_TOAST_MS = 5000

const SCREEN_UNREAD_ERROR = 'Fill skipped: could not read the screen'
const SCREEN_CHANGED_ERROR = 'Fill skipped: the screen changed before it could run'
const FIELD_GONE_ERROR = 'Fill skipped: the text field is no longer on screen'

const GESTURE_NAMES = { tap: 'Tap', doubleTap: 'Double tap', longPress: 'Long press' }

// The Inspector hides its detail pane on every refresh, which continuous refresh would do constantly,
// so it gets a no-op stand-in and the Recorder drives the real DetailPane itself.
const noDetailPane = { onClose() {}, show() {}, hide() {} }

// Only elements whose locator the query engine resolves back to them can be recorded by locator.
function hasRecordableLocator(el) {
  return Boolean(el.locator && el.match)
}

// What each click mode records. Text and value mirror locator.getText() / getValue() in core,
// so the generated assertion compares against exactly what the test will read.
const CLICK_MODES = {
  tap: {
    accepts: hasRecordableLocator,
  },
  assertText: {
    accepts: el => hasRecordableLocator(el) && textOf(el) !== '',
    code: el => `await expect(screen.${locatorCode(el)}).toHaveText('${escQ(textOf(el))}');`,
  },
  assertValue: {
    accepts: el => hasRecordableLocator(el) && el.value !== null,
    code: el => `await expect(screen.${locatorCode(el)}).toHaveValue('${escQ(String(el.value))}');`,
  },
}

function textOf(el) {
  return String(el.text ?? el.label ?? el.value ?? '')
}

function canFill(el) {
  return el.isEditable && el.isEnabled !== false && hasArea(el) && hasRecordableLocator(el)
}

function hasArea(el) {
  return Boolean(el.bounds && el.bounds.width > 0 && el.bounds.height > 0)
}

function readTarget() {
  try {
    const target = localStorage.getItem(TARGET_STORAGE_KEY)
    return target in TARGETS ? target : DEFAULT_TARGET
  } catch {
    return DEFAULT_TARGET
  }
}

function renderSource(target, platform, lines) {
  const { render, indent } = TARGETS[target]
  return render(platform, lines.map(line => `${indent}${line}\n`).join(''))
}

function readTreeOpen() {
  try {
    return localStorage.getItem(TREE_OPEN_STORAGE_KEY) === 'true'
  } catch {
    return false
  }
}

function centerOf({ x, y, width, height }) {
  return { x: Math.round(x + width / 2), y: Math.round(y + height / 2) }
}

class Recorder {
  #editor = document.getElementById('code-editor')
  #recordBtn = document.getElementById('record-btn')
  #errorToast = document.getElementById('error-toast')
  #errorToastTimer = null
  // Every control above the device screen, and the subset that are hardware buttons.
  #deviceControls = [...document.querySelectorAll('.device-btn')]
  #hardwareButtons = [...document.querySelectorAll('.device-btn[data-button]')]
  #assertButtons = [...document.querySelectorAll('.assert-btn')]
  #treeBtn = document.getElementById('tree-btn')
  #copyBtn = document.getElementById('copy-btn')
  #treePane = document.getElementById('tree-pane')
  #geoForm = document.getElementById('geo-popover')
  #urlForm = document.getElementById('url-popover')
  #fillForm = document.getElementById('fill-popover')
  #fillBtn = document.getElementById('fill-btn')
  #detailPane = new DetailPane()
  #gestureButtons = [...document.querySelectorAll('.gesture-btn[data-gesture]')]
  #detailElement = null
  // The element Fill was clicked for; kept apart since a refresh can change the detail element meanwhile.
  #fillElement = null
  #screenshotPane
  // The elements on screen as of the latest capture.
  #elements = []
  // The box typed into over a text field on the screenshot. While it is open: the field as last
  // seen on screen, what identifies it across captures, and a promise that settles once the tap
  // that opened it is done and a capture from after it is shown (false without the capture, null
  // without the tap), and whether Enter was pressed before that.
  #inlineInput = document.getElementById('inline-fill')
  #inlineElement = null
  #inlineField = null
  #inlineReady = null
  #isInlineSubmitted = false
  // The last recorded line when it is a tap on a text field: a fill of that field, coming right
  // after, replaces it, since fill() taps the field itself.
  #pendingTap = null
  #actionsStarted = 0
  // Settles when the latest action is done and the screen was refreshed after it.
  #lastAction = Promise.resolve(true)
  // Counts hand edits of the code, so a line the user may have changed is not rewritten.
  #editorRevision = 0
  #deviceId = null
  // Counts device switches, so what was started on one device is not continued on another.
  #deviceChanges = 0
  #viewTree
  #isRecording = true
  #clickMode = 'tap'
  #inspector
  #targetSelect = document.getElementById('target-select')
  #target = readTarget()
  #platform = DEFAULT_PLATFORM
  // Every recorded line, so switching target can rebuild the source around them.
  #lines = []

  constructor() {
    const screenshotPane = new ScreenshotPane({ showAllHighlights: false })
    const viewTree = new ViewTreePane(document.getElementById('view-tree'))
    this.#viewTree = viewTree
    this.#screenshotPane = screenshotPane
    this.#inspector = new Inspector({
      screenshotPane,
      elementsPane: viewTree,
      detailPane: noDetailPane,
      onActiveDeviceChange: device => {
        this.#enableDeviceControlsFor(device)
        this.#setPlatform(device?.platform ?? this.#platform)
        this.#setDeviceId(device?.id ?? null)
      },
      onElementsChange: elements => this.#followElements(elements),
      continuousRefresh: true,
    })
    this.#targetSelect.value = this.#target
    this.#renderSource()
    this.#targetSelect.addEventListener('change', () => this.#setTarget(this.#targetSelect.value))
    this.#recordBtn.addEventListener('click', () => this.#setRecording(!this.#isRecording))
    for (const btn of this.#assertButtons) {
      btn.addEventListener('click', () => this.#setClickMode(this.#clickMode === btn.dataset.mode ? 'tap' : btn.dataset.mode))
    }
    screenshotPane.onScreenHover((x, y) => {
      screenshotPane.showHoverBox(x === null ? null : screenshotPane.elementAt(x, y, CLICK_MODES[this.#clickMode].accepts))
    })
    screenshotPane.onScreenTap((x, y) => {
      const el = screenshotPane.elementAt(x, y, CLICK_MODES[this.#clickMode].accepts)
      // Show what was clicked in the view tree: the element acted on, or, for a tap recorded by
      // coordinates, whatever element is there. A click that does nothing selects nothing.
      const isCoordinateTap = !el && this.#clickMode === 'tap'
      this.#revealInTree(isCoordinateTap ? screenshotPane.elementAt(x, y, hasArea) : el)
      if (el && this.#clickMode === 'tap' && canFill(el)) {
        this.#tapThenOfferFill(el)
        return
      }
      if (el) {
        this.#clickElement(el)
        return
      }
      if (this.#clickMode === 'tap') {
        this.#perform('Tap', '/api/tap', { x, y }, `await screen.tap(${x}, ${y});`)
      }
    })
    viewTree.onElementHover(el => screenshotPane.showHoverBox(el && hasArea(el) ? el : null))
    viewTree.onRowClick(el => {
      // An armed assertion takes the click; otherwise the row just shows its details.
      if (this.#clickMode !== 'tap') {
        this.#clickElement(el)
        return
      }
      viewTree.selectElement(el)
      this.#showDetail(el)
    })
    viewTree.onSelectedElementChange(el => this.#showDetail(el))
    this.#detailPane.onClose(() => {
      this.#detailElement = null
      viewTree.clearSelection()
    })
    for (const btn of this.#gestureButtons) {
      btn.addEventListener('click', () => this.#performGesture(btn.dataset.gesture, this.#detailElement))
    }
    this.#treeBtn.addEventListener('click', () => this.#setTreeOpen(this.#treePane.hidden))
    this.#copyBtn.addEventListener('click', () => this.#copyTest())
    this.#setTreeOpen(readTreeOpen())
    for (const btn of this.#hardwareButtons) {
      const button = btn.dataset.button
      btn.addEventListener('click', () => this.#perform(btn.title, '/api/press-button', { button }, `await screen.pressButton('${button}');`))
    }
    this.#geoForm.addEventListener('submit', e => {
      e.preventDefault()
      const latitude = Number(this.#geoForm.elements.latitude.value)
      const longitude = Number(this.#geoForm.elements.longitude.value)
      this.#setGeolocation({ latitude, longitude }, `await device.setGeolocation({ latitude: ${latitude}, longitude: ${longitude} });`)
    })
    document.getElementById('geo-reset-btn').addEventListener('click', () => {
      this.#setGeolocation(null, 'await device.setGeolocation(null);')
    })
    this.#urlForm.addEventListener('submit', e => {
      e.preventDefault()
      this.#openUrl(this.#urlForm.elements.url.value.trim())
    })
    this.#fillForm.addEventListener('submit', e => {
      e.preventDefault()
      this.#fill(this.#fillElement, this.#fillForm.elements.text.value)
    })
    this.#fillBtn.addEventListener('click', () => {
      this.#fillElement = this.#detailElement
    })
    this.#editor.addEventListener('input', () => {
      this.#editorRevision++
    })
    screenshotPane.onLayoutChange(() => this.#positionInlineFill())
    this.#inlineInput.addEventListener('keydown', e => {
      // Enter that only confirms an IME composition is not a submit.
      if (e.key === 'Enter' && !e.isComposing) {
        e.preventDefault()
        this.#submitInlineFill()
      } else if (e.key === 'Escape') {
        this.#closeInlineFill()
      }
    })
    this.#inlineInput.addEventListener('blur', () => {
      // Switching to another window blurs the box too; it gets focus back on return, so keep it.
      if (document.hasFocus()) {
        this.#closeInlineFill()
      }
    })
  }

  // A click on a text field: tap it, as any other element, and open a box over it to type into.
  // The box opens at once, so nothing typed during the tap is lost; Enter waits for the tap.
  async #tapThenOfferFill(el) {
    const field = fieldOf(el, locatorCode)
    const ready = this.#performGesture('tap', el)
    this.#inlineElement = el
    this.#inlineField = field
    this.#inlineReady = ready
    this.#isInlineSubmitted = false
    this.#inlineInput.value = ''
    this.#inlineInput.hidden = false
    this.#positionInlineFill()
    this.#inlineInput.focus()
    const isReady = await ready
    if (isReady || this.#inlineReady !== ready) {
      return
    }
    // Enter was pressed during the tap: its fill will not run, which a failed tap has already explained.
    const isFillDropped = this.#isInlineSubmitted && isReady === false
    this.#closeInlineFill()
    if (isFillDropped) {
      this.#showError(SCREEN_UNREAD_ERROR)
    }
  }

  async #submitInlineFill() {
    const ready = this.#inlineReady
    if (ready === null) {
      return
    }
    const text = this.#inlineInput.value
    this.#isInlineSubmitted = true
    const isReady = await ready
    // Closed meanwhile, or opened for another field. Escape and a click elsewhere are the user's
    // choice; a lost field or a device switch has already said that the fill was skipped.
    if (!isReady || this.#inlineReady !== ready) {
      return
    }
    const el = this.#inlineElement
    this.#closeInlineFill()
    await this.#fill(el, text)
  }

  // Closing never undoes the tap: the field stays focused on the device and the tap stays recorded.
  #closeInlineFill() {
    if (this.#inlineReady === null) {
      return
    }
    this.#inlineReady = null
    this.#isInlineSubmitted = false
    this.#inlineElement = null
    this.#inlineField = null
    this.#inlineInput.hidden = true
  }

  // Closes the box because its fill can no longer run. Says so when Enter was already pressed:
  // the typed text is lost, and unlike Escape or a click elsewhere the user did not choose that.
  #dropInlineFill(message) {
    const isFillDropped = this.#isInlineSubmitted
    this.#closeInlineFill()
    if (isFillDropped) {
      this.#showError(message)
    }
  }

  #positionInlineFill() {
    if (!this.#inlineElement) {
      return
    }
    const box = this.#screenshotPane.containerBoxOf(this.#inlineElement.bounds)
    if (!box) {
      this.#closeInlineFill()
      return
    }
    for (const side of ['left', 'top', 'width', 'height']) {
      this.#inlineInput.style[side] = `${box[side]}px`
    }
  }

  // Every new capture: keep the open box on its field, which the keyboard may have moved,
  // and close it once the field cannot be found again. A tap on a field that is gone is no
  // longer one a fill may replace, with or without a box open.
  #followElements(elements) {
    this.#elements = elements
    if (this.#pendingTap && !findSameField(this.#pendingTap.field, elements, locatorCode)) {
      this.#pendingTap = null
    }
    if (!this.#inlineField) {
      return
    }
    const el = findSameField(this.#inlineField, elements, locatorCode)
    if (!el) {
      this.#pendingTap = null
      this.#dropInlineFill(FIELD_GONE_ERROR)
      return
    }
    this.#inlineElement = el
    this.#positionInlineFill()
  }

  #setDeviceId(deviceId) {
    if (deviceId === this.#deviceId) {
      return
    }
    this.#deviceId = deviceId
    this.#deviceChanges++
    this.#pendingTap = null
    this.#dropInlineFill(SCREEN_CHANGED_ERROR)
    // A field picked on the previous device must not be filled on this one.
    this.#fillElement = null
    if (this.#fillForm.matches(':popover-open')) {
      this.#fillForm.hidePopover()
    }
  }

  // Same outcome whether the element was clicked on the screenshot or in the view tree.
  #clickElement(el) {
    const mode = CLICK_MODES[this.#clickMode]
    if (this.#clickMode !== 'tap') {
      // Assertions only read the screen; an element without text/value does nothing.
      if (mode.accepts(el)) {
        if (this.#isRecording) {
          this.#appendLine(mode.code(el))
        }
        this.#setClickMode('tap')
      }
      return
    }
    this.#performGesture('tap', el)
  }

  // Performs the gesture at the element's center, the same point the locator action hits when
  // the test runs; records it by locator when there is one, by coordinates otherwise.
  // Resolves as #perform does, and to null when there is nothing to perform the gesture on.
  async #performGesture(gesture, el) {
    if (!el || !hasArea(el)) {
      return null
    }
    const center = centerOf(el.bounds)
    const code = hasRecordableLocator(el)
      ? `await screen.${locatorCode(el)}.${gesture}();`
      : `await screen.${gesture}(${center.x}, ${center.y});`
    const tapsField = gesture === 'tap' && canFill(el) ? fieldOf(el, locatorCode) : null
    // A fill may follow and needs the field's place after the tap, which the keyboard can change.
    return this.#perform(GESTURE_NAMES[gesture], '/api/tap', { ...center, gesture }, code, { tapsField, awaitFreshScreen: tapsField !== null })
  }

  // Select the element in the view tree and show its details. Only while the tree is open:
  // a click is first of all an action on the device, and must not reopen a tree the user closed.
  #revealInTree(el) {
    if (!el || this.#treePane.hidden) {
      return
    }
    // Details first: opening them shrinks the tree, and the row is scrolled into what is left.
    this.#showDetail(el)
    this.#viewTree.selectElement(el)
  }

  #showDetail(el) {
    this.#detailElement = el
    if (!el) {
      this.#detailPane.hide()
      return
    }
    this.#detailPane.show(el)
    for (const btn of this.#gestureButtons) {
      btn.disabled = !hasArea(el)
    }
    // Only text fields can be filled, and the screen has no typing API, so fill is recorded by locator.
    this.#fillBtn.disabled = !canFill(el)
  }

  async #openUrl(url) {
    this.#urlForm.hidePopover()
    await this.#perform('Open URL', '/api/open-url', { url }, `await device.openUrl('${escQ(url)}');`)
  }

  // Taps, clears and types at the element's center, the same steps locator.fill() takes.
  async #fill(el, text) {
    this.#fillForm.hidePopover()
    this.#fillForm.reset()
    if (!el || !canFill(el)) {
      return
    }
    // A tap just before may still be moving the field; wait for the screen after it.
    const previousAction = this.#lastAction
    const deviceChanges = this.#deviceChanges
    const isScreenCurrent = await previousAction
    // Meanwhile the device was switched or another action started: this fill was aimed at a screen that is gone.
    if (deviceChanges !== this.#deviceChanges || previousAction !== this.#lastAction) {
      this.#showError(SCREEN_CHANGED_ERROR)
      return
    }
    const isScreenRead = isScreenCurrent || await this.#inspector.refreshFromNow()
    // Checked first: a tap started meanwhile is not this fill's to forget.
    if (deviceChanges !== this.#deviceChanges || previousAction !== this.#lastAction) {
      this.#showError(SCREEN_CHANGED_ERROR)
      return
    }
    if (!isScreenRead) {
      this.#pendingTap = null
      this.#showError(SCREEN_UNREAD_ERROR)
      return
    }
    // The element was picked a while ago (popover or box open while typing): fill where the field
    // is now, and not at all if it cannot be found on the current screen.
    const field = fieldOf(el, locatorCode)
    const current = findSameField(field, this.#elements, locatorCode)
    if (!current) {
      this.#pendingTap = null
      this.#showError(FIELD_GONE_ERROR)
      return
    }
    const code = `await screen.${locatorCode(current)}.fill('${escQ(text)}');`
    await this.#perform('Fill', '/api/fill', { ...centerOf(current.bounds), text }, code, { fillsField: field })
  }

  async #setGeolocation(geolocation, codeLine) {
    this.#geoForm.hidePopover()
    await this.#perform('Set location', '/api/geolocation', { geolocation }, codeLine)
  }

  async #copyTest() {
    const icon = this.#copyBtn.querySelector('.codicon')
    try {
      await navigator.clipboard.writeText(this.#editor.value)
    } catch (err) {
      this.#showError(`Copy failed: ${err.message}`)
      return
    }
    icon.classList.replace('codicon-files', 'codicon-check')
    this.#copyBtn.title = 'Copied'
    setTimeout(() => {
      icon.classList.replace('codicon-check', 'codicon-files')
      this.#copyBtn.title = 'Copy test'
    }, COPIED_FEEDBACK_MS)
  }

  #setTreeOpen(isOpen) {
    this.#treePane.hidden = !isOpen
    this.#treeBtn.setAttribute('aria-pressed', String(isOpen))
    try {
      localStorage.setItem(TREE_OPEN_STORAGE_KEY, String(isOpen))
    } catch {
      // storage unavailable (private mode); the toggle still works for this page
    }
  }

  // One assertion per click on an assert button, then back to tapping, like Playwright's recorder.
  #setClickMode(clickMode) {
    this.#clickMode = clickMode
    for (const btn of this.#assertButtons) {
      btn.setAttribute('aria-pressed', String(btn.dataset.mode === clickMode))
    }
    document.body.dataset.clickMode = clickMode
  }

  #showError(message) {
    this.#errorToast.textContent = message
    this.#errorToast.hidden = false
    clearTimeout(this.#errorToastTimer)
    this.#errorToastTimer = setTimeout(() => {
      this.#errorToast.hidden = true
    }, ERROR_TOAST_MS)
  }

  // Inserted into the editor rather than re-rendered, so edits made by hand are kept.
  #appendLine(codeLine) {
    const { bodyEnd, indent } = TARGETS[this.#target]
    this.#pendingTap = null
    this.#lines.push(codeLine)
    this.#editor.value = insertBeforeBodyEnd(this.#editor.value, bodyEnd, `${indent}${codeLine}`)
  }

  // Records a fill in place of the tap that focused its field. False, with nothing changed,
  // when the tap is no longer the untouched last line of the body.
  #replaceTapLine(tapLine, fillLine) {
    const { bodyEnd, indent } = TARGETS[this.#target]
    const source = replaceLastBodyLine(this.#editor.value, bodyEnd, `${indent}${tapLine}`, `${indent}${fillLine}`)
    if (source === null) {
      return false
    }
    this.#lines[this.#lines.length - 1] = fillLine
    this.#editor.value = source
    return true
  }

  // Whether a fill, numbered as an action, comes right after `tap` on the same field with nothing
  // changed in between and no action started since (a newer tap would record an identical line).
  #isFillOfTappedField(tap, fillsField, actionNumber) {
    return Boolean(tap && fillsField) &&
      tap.actionNumber === actionNumber - 1 &&
      actionNumber === this.#actionsStarted &&
      tap.deviceChanges === this.#deviceChanges &&
      tap.editorRevision === this.#editorRevision &&
      this.#lines.at(-1) === tap.line &&
      isSameField(tap.field, fillsField)
  }

  // Rebuilds the whole source from the recorded lines; edits made by hand are lost.
  #renderSource() {
    this.#editor.value = renderSource(this.#target, this.#platform, this.#lines)
  }

  #setTarget(target) {
    this.#target = target
    try {
      localStorage.setItem(TARGET_STORAGE_KEY, target)
    } catch {
      // storage unavailable (private mode); the choice still applies to this page
    }
    this.#renderSource()
  }

  // The library script launches by platform, so its source follows the selected device.
  #setPlatform(platform) {
    if (platform === this.#platform) {
      return
    }
    this.#platform = platform
    if (this.#target === 'library') {
      this.#renderSource()
    }
  }

  #setRecording(isRecording) {
    this.#pendingTap = null
    this.#isRecording = isRecording
    this.#recordBtn.setAttribute('aria-pressed', String(isRecording))
    this.#recordBtn.title = isRecording ? 'Stop recording' : 'Start recording'
  }

  // iOS has no back or app-switch button, so those stay disabled there.
  #enableDeviceControlsFor(device) {
    for (const btn of this.#deviceControls) {
      const isAndroidOnly = 'androidOnly' in btn.dataset
      btn.disabled = !device || (isAndroidOnly && device.platform !== 'android')
    }
  }

  // Runs an action on the device, records its code line, then refreshes the screenshot.
  // Resolves to null when the action failed, otherwise to true, or with awaitFreshScreen to whether
  // a capture taken after it is shown.
  // tapsField: the action is a tap on this text field. fillsField: it is a fill of this one.
  #perform(actionName, url, body, codeLine, options = {}) {
    const action = this.#runAction(actionName, url, body, codeLine, options)
    this.#lastAction = action
    return action
  }

  async #runAction(actionName, url, body, codeLine, { tapsField = null, fillsField = null, awaitFreshScreen = false }) {
    const actionNumber = ++this.#actionsStarted
    // The device may be switched while the request runs, even away and back.
    const deviceChanges = this.#deviceChanges
    // Any action ends the chance to replace an earlier tap, except the fill that replaces it.
    const tap = this.#pendingTap
    this.#pendingTap = null
    try {
      const res = await fetch(url, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(body),
      })
      if (!res.ok) {
        const err = await res.json()
        throw new Error(err.error ?? res.statusText)
      }
    } catch (err) {
      this.#showError(`${actionName} failed: ${err.message}`)
      return null
    }
    if (this.#isRecording) {
      // Checked now, not when the action started: the code may have changed while it ran.
      const isReplaced = this.#isFillOfTappedField(tap, fillsField, actionNumber) && this.#replaceTapLine(tap.line, codeLine)
      if (!isReplaced) {
        this.#appendLine(codeLine)
      }
      // A tap that finished after a device switch is recorded, but no fill on the new device replaces it.
      if (tapsField && actionNumber === this.#actionsStarted && deviceChanges === this.#deviceChanges) {
        this.#pendingTap = { actionNumber, line: codeLine, field: tapsField, deviceChanges, editorRevision: this.#editorRevision }
      }
    }
    if (awaitFreshScreen) {
      return this.#inspector.refreshFromNow()
    }
    await this.#inspector.refresh()
    return true
  }
}

makeResizable(document.getElementById('screenshot-splitter'), document.getElementById('screenshot-pane'), '--screenshot-width', 1)
makeResizable(document.getElementById('tree-splitter'), document.getElementById('tree-pane'), '--tree-width', -1)
makeResizable(document.getElementById('detail-splitter'), document.getElementById('detail-pane'), '--detail-height', -1, 'y')

applyTheme(localStorage.getItem('mobilewright-inspector-theme') || 'void')
new Recorder()
