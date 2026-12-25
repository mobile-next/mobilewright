import { test, expect } from '@playwright/test';
// @ts-expect-error: plain browser module without type declarations
import { fieldOf, findSameField } from '../public/js/codegen-field.js';

interface Element {
  type: string;
  code: string;
  bounds: { x: number; y: number; width: number; height: number };
  isEditable: boolean;
  isVisible: boolean;
  isEnabled: boolean;
}

const codeOf = (el: Element) => el.code;

function textField(overrides: Partial<Element> = {}): Element {
  return {
    type: 'android.widget.EditText',
    code: 'getByTestId(\'quantity\')',
    bounds: { x: 40, y: 900, width: 300, height: 48 },
    isEditable: true,
    isVisible: true,
    isEnabled: true,
    ...overrides,
  };
}

function movedTo(y: number, el: Element = textField()): Element {
  return { ...el, bounds: { ...el.bounds, y } };
}

const tapped = fieldOf(textField(), codeOf);

test('finds the field where it was tapped', () => {
  const same = textField();
  expect(findSameField(tapped, [same], codeOf)).toBe(same);
});

test('follows the field when the keyboard pushes it up', () => {
  const pushedUp = movedTo(420);
  expect(findSameField(tapped, [textField({ code: 'getByTestId(\'other\')' }), pushedUp], codeOf)).toBe(pushedUp);
});

test('loses the field when its locator changes', () => {
  expect(findSameField(tapped, [textField({ code: 'getByTestId(\'quantity\').nth(1)' })], codeOf)).toBeNull();
});

test('loses the field when another screen has a same-named field of another size', () => {
  const searchScreenField = textField({ bounds: { x: 16, y: 60, width: 360, height: 40 } });
  expect(findSameField(tapped, [searchScreenField], codeOf)).toBeNull();
});

test('loses the field when two candidates match', () => {
  expect(findSameField(tapped, [textField(), movedTo(420)], codeOf)).toBeNull();
});

test('loses the field when it is hidden, disabled or no longer editable', () => {
  expect(findSameField(tapped, [textField({ isVisible: false })], codeOf)).toBeNull();
  expect(findSameField(tapped, [textField({ isEnabled: false })], codeOf)).toBeNull();
  expect(findSameField(tapped, [textField({ isEditable: false })], codeOf)).toBeNull();
});

test('loses the field when its type changes', () => {
  expect(findSameField(tapped, [textField({ type: 'android.widget.AutoCompleteTextView' })], codeOf)).toBeNull();
});

test('an element without a locator is not a field', () => {
  expect(fieldOf(textField(), () => null)).toBeNull();
});
