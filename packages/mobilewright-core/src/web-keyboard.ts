const KEY_CODES: Record<string, number> = {
  Backspace: 8, Tab: 9, Enter: 13, Escape: 27, ' ': 32,
  ArrowLeft: 37, ArrowUp: 38, ArrowRight: 39, ArrowDown: 40, Delete: 46,
};

// Playwright key syntax: "Shift+Enter", "Control+a", "Meta+ArrowLeft", "a".
// A trailing "+" is the key itself: "+" and "Shift++" both press "+".
interface KeyChord {
  key: string;
  alt: boolean;
  ctrl: boolean;
  meta: boolean;
  shift: boolean;
}

function parseKeyChord(chord: string): KeyChord {
  const plusIsKey = chord.endsWith('+');
  const parts = (plusIsKey ? chord.slice(0, -1) : chord).split('+');
  const lastPart = parts.pop() ?? chord;
  const key = plusIsKey ? '+' : lastPart === 'Space' ? ' ' : lastPart;
  const has = (name: string): boolean => parts.includes(name);
  return {
    key,
    alt: has('Alt'),
    ctrl: has('Control') || has('ControlOrMeta'),
    meta: has('Meta') || has('ControlOrMeta'),
    shift: has('Shift'),
  };
}

// These functions execute in the WebView, where synthetic key events do not
// invoke the browser's default editing or activation behavior.
const KEY_DEFAULTS = `
const textInputTypes = ['text', 'search', 'email', 'url', 'tel', 'password'];
const editableInputTypes = [...textInputTypes, 'number'];
const implicitSubmissionTypes = [
  ...editableInputTypes, 'date', 'month', 'week', 'time', 'datetime-local',
];

function submitFromInput(el) {
  const form = el.form;
  if (!form) { return; }
  // form.elements omits image submit buttons. The default may also sit outside
  // the form and belong to it via the HTML form attribute.
  const controls = Array.from(form.getRootNode().querySelectorAll('button, input'))
    .filter(control => control.form === form);
  const submitter = controls.find(control => control.type === 'submit' || control.type === 'image');
  if (submitter) {
    if (!submitter.matches(':disabled')) { submitter.click(); }
    return;
  }
  const blockingFields = controls.filter(control =>
    control.tagName === 'INPUT' && implicitSubmissionTypes.includes(control.type));
  if (blockingFields.length <= 1) {
    const requestSubmit = form.ownerDocument?.defaultView?.HTMLFormElement.prototype.requestSubmit ?? form.requestSubmit;
    if (typeof requestSubmit === 'function') { requestSubmit.call(form); }
  }
}

function inputSelection(el) {
  if (typeof el.selectionStart === 'number' && typeof el.selectionEnd === 'number') {
    return [el.selectionStart, el.selectionEnd];
  }
  // Some text inputs (such as email) do not expose a selection.
  return [el.value.length, el.value.length];
}

function characterStart(text, end) {
  const tail = Array.from(text.slice(0, end)).pop();
  return end - (tail?.length ?? 0);
}

function editTextInput(el, inputType, data) {
  const [start, end] = inputSelection(el);
  const from = inputType === 'deleteContentBackward' && start === end
    ? characterStart(el.value, start) : start;
  const inserted = data ?? (inputType === 'insertLineBreak' ? '\\n' : '');
  const next = el.value.slice(0, from) + inserted + el.value.slice(end);
  if (next === el.value && from === end) { return false; }
  if (el.maxLength >= 0 && next.length > el.maxLength && next.length > el.value.length) {
    return false;
  }
  // A number input can display intermediate text that its value API cannot
  // represent. Keep the existing value when the native setter would erase it.
  if (el.type === 'number' && next !== '') {
    const candidate = el.ownerDocument.createElement('input');
    candidate.type = 'number';
    candidate.value = next;
    if (candidate.value !== next) { return false; }
  }
  const setter = Object.getOwnPropertyDescriptor(Object.getPrototypeOf(el), 'value')?.set;
  if (setter) { setter.call(el, next); } else { el.value = next; }
  if (typeof el.selectionStart === 'number') {
    const caret = from + inserted.length;
    el.setSelectionRange(caret, caret);
  }
  return true;
}

function editContent(el, inputType, data) {
  const doc = el.ownerDocument;
  const selection = doc.getSelection();
  if (!selection) { return false; }
  const activeRange = selection.rangeCount > 0 ? selection.getRangeAt(0) : null;
  let range;
  if (activeRange && el.contains(activeRange.startContainer) && el.contains(activeRange.endContainer)) {
    range = activeRange.cloneRange();
  } else {
    if (inputType === 'deleteContentBackward') { return false; }
    range = doc.createRange();
    const firstText = doc.createTreeWalker(el, NodeFilter.SHOW_TEXT).nextNode();
    range.setStart(firstText ?? el, 0);
    range.collapse(true);
  }
  if (inputType === 'deleteContentBackward' && range.collapsed) {
    const node = range.startContainer;
    if (node.nodeType !== Node.TEXT_NODE || range.startOffset === 0) { return false; }
    range.setStart(node, characterStart(node.data, range.startOffset));
  }
  const locked = el.querySelectorAll('[contenteditable="false" i]');
  if (Array.from(locked).some(node => range.intersectsNode(node))) { return false; }
  range.deleteContents();
  if (inputType === 'insertLineBreak') {
    const lineBreak = doc.createElement('br');
    range.insertNode(lineBreak);
    range.setStartAfter(lineBreak);
  } else if (inputType === 'insertText') {
    const text = doc.createTextNode(data);
    range.insertNode(text);
    range.setStart(text, text.length);
  }
  range.collapse(true);
  selection.removeAllRanges();
  selection.addRange(range);
  return true;
}

function isActionTarget(el) {
  return el.isConnected !== false && !el.matches?.(':disabled');
}

function isEditable(el) {
  return isActionTarget(el) && (el.isContentEditable || (!el.readOnly && (
    el.tagName === 'TEXTAREA' || (el.tagName === 'INPUT' && editableInputTypes.includes(el.type))
  )));
}

function edit(el, inputType, data) {
  const init = { bubbles: true, composed: true, inputType, data };
  const allowed = el.dispatchEvent(new InputEvent('beforeinput', { ...init, cancelable: true }));
  if (!allowed || !isEditable(el)) { return; }
  const changed = el.isContentEditable ? editContent(el, inputType, data) : editTextInput(el, inputType, data);
  if (changed) { el.dispatchEvent(new InputEvent('input', init)); }
}

const buttonInputTypes = ['button', 'submit', 'reset', 'image'];

function spaceActivates(el, key) {
  return key === ' ' && (el.tagName === 'BUTTON'
    || (el.tagName === 'INPUT' && [...buttonInputTypes, 'checkbox', 'radio'].includes(el.type)));
}

function performDefault(el, key) {
  const tag = el.tagName;
  const editable = isEditable(el);
  if (key.key === 'Enter') {
    if (editable && (tag === 'TEXTAREA' || (el.isContentEditable && key.shiftKey))) {
      edit(el, 'insertLineBreak', null);
    } else if (tag === 'INPUT' && implicitSubmissionTypes.includes(el.type)) {
      submitFromInput(el);
    } else if (tag === 'BUTTON' || (tag === 'A' && el.hasAttribute('href'))
        || (tag === 'INPUT' && buttonInputTypes.includes(el.type))) {
      el.click();
    }
  } else if (editable && key.key === 'Backspace') {
    edit(el, 'deleteContentBackward', null);
  } else if (editable && key.key.length === 1) {
    edit(el, 'insertText', key.key);
  }
}
`;

export function pressKeyScript(chord: string): string {
  const { key, alt, ctrl, meta, shift } = parseKeyChord(chord);
  const keyCode = KEY_CODES[key] ?? (key.length === 1 ? key.toUpperCase().charCodeAt(0) : 0);
  const code = key === ' ' ? 'Space'
    : /^[a-z]$/i.test(key) ? `Key${key.toUpperCase()}` : /^\d$/.test(key) ? `Digit${key}` : key;
  const init = {
    key, code, keyCode, which: keyCode, altKey: alt, ctrlKey: ctrl, metaKey: meta,
    shiftKey: shift, bubbles: true, cancelable: true, composed: true,
  };
  return `${KEY_DEFAULTS}
const init = ${JSON.stringify(init, null, 2)};
let activateOnKeyUp = false;
try {
  const keyDown = new KeyboardEvent('keydown', init);
  if (el.dispatchEvent(keyDown) && !(init.altKey || init.ctrlKey || init.metaKey)) {
    const firesKeyPress = init.key === 'Enter' || init.key.length === 1;
    const charCode = init.key === 'Enter' ? 13 : init.key.charCodeAt(0);
    const allowed = !firesKeyPress || el.dispatchEvent(new KeyboardEvent('keypress', { ...init, charCode }));
    if (allowed && isActionTarget(el)) {
      activateOnKeyUp = spaceActivates(el, init.key);
      if (!activateOnKeyUp) { performDefault(el, init); }
    }
  }
} finally {
  const allowed = el.dispatchEvent(new KeyboardEvent('keyup', init));
  if (allowed && activateOnKeyUp && isActionTarget(el)) { el.click(); }
}`;
}
