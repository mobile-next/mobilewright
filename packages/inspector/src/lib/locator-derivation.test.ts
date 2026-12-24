import { test, expect } from '@playwright/test';
import type { ViewNode } from '@mobilewright/protocol';
import { deriveLocator, deriveLocators, deriveElementList, locatorMatchPosition, isEditable } from './locator-derivation.js';

function node(overrides: Partial<ViewNode> = {}): ViewNode {
  return {
    type: 'statictext',
    isVisible: true,
    isEnabled: true,
    bounds: { x: 0, y: 0, width: 100, height: 30 },
    children: [],
    ...overrides,
  } as ViewNode;
}

function roleName(locator: ReturnType<typeof deriveLocator>): string | undefined {
  return locator?.kind === 'role' ? locator.name : undefined;
}

// ---- Priority order ----

test.describe('deriveLocator — priority order', () => {
  test('testId (identifier) beats role, label, text', () => {
    expect(
      deriveLocator(node({ type: 'button', identifier: 'my-id', label: 'Label', text: 'Text' })),
    ).toEqual({ kind: 'testId', value: 'my-id' });
  });

  test('testId (resourceId) beats role, label, text', () => {
    expect(
      deriveLocator(node({ resourceId: 'com.example:id/btn', label: 'Tap me' })),
    ).toEqual({ kind: 'testId', value: 'com.example:id/btn' });
  });

  test('identifier takes precedence over resourceId', () => {
    expect(
      deriveLocator(node({ identifier: 'first', resourceId: 'second' })),
    ).toEqual({ kind: 'testId', value: 'first' });
  });

  test('role beats label and text', () => {
    const result = deriveLocator(node({ type: 'button', label: 'Tap', text: 'Tap me' }));
    expect(result?.kind).toBe('role');
    expect(result?.value).toBe('button');
  });

  test('label beats text', () => {
    expect(
      deriveLocator(node({ type: 'unknown', label: 'My Label', text: 'My Text' })),
    ).toEqual({ kind: 'label', value: 'My Label' });
  });

  test('text used when no label and no role', () => {
    expect(
      deriveLocator(node({ type: 'unknown', text: 'Hello' })),
    ).toEqual({ kind: 'text', value: 'Hello' });
  });

  test('value used as text fallback', () => {
    expect(
      deriveLocator(node({ type: 'unknown', value: 'typed' })),
    ).toEqual({ kind: 'text', value: 'typed' });
  });

  test('returns null when nothing available', () => {
    expect(deriveLocator(node({ type: 'unknown' }))).toBeNull();
  });
});

// ---- Role: name field ----

test.describe('deriveLocator — role name', () => {
  test('role includes name from label', () => {
    expect(
      deriveLocator(node({ type: 'button', label: 'Submit' })),
    ).toEqual({ kind: 'role', value: 'button', name: 'Submit' });
  });

  test('role includes name from text when no label', () => {
    expect(
      deriveLocator(node({ type: 'button', text: 'OK' })),
    ).toEqual({ kind: 'role', value: 'button', name: 'OK' });
  });

  test('role with no label or text has undefined name', () => {
    expect(
      deriveLocator(node({ type: 'button' })),
    ).toEqual({ kind: 'role', value: 'button', name: undefined });
  });
});

// ---- Role type mapping ----

const roleMappingCases: [string, string][] = [
  ['button',            'button'],
  ['imagebutton',       'button'],
  ['textfield',         'textfield'],
  ['securetextfield',   'textfield'],
  ['edittext',          'textfield'],
  ['searchfield',       'textfield'],
  ['reactedittext',     'textfield'],
  ['statictext',        'text'],
  ['textview',          'text'],
  ['text',              'text'],
  ['image',             'image'],
  ['imageview',         'image'],
  ['reactimageview',    'image'],
  ['switch',            'switch'],
  ['toggle',            'switch'],
  ['checkbox',          'checkbox'],
  ['slider',            'slider'],
  ['seekbar',           'slider'],
  ['table',             'list'],
  ['collectionview',    'list'],
  ['listview',          'list'],
  ['recyclerview',      'list'],
  ['scrollview',        'list'],
  ['reactscrollview',   'list'],
  ['cell',              'listitem'],
  ['linearlayout',      'listitem'],
  ['relativelayout',    'listitem'],
  ['tab',               'tab'],
  ['tabbar',            'tab'],
  ['link',              'link'],
  ['navigationbar',     'header'],
  ['toolbar',           'header'],
  ['header',            'header'],
];

test.describe('deriveLocator — role type mapping', () => {
  for (const [type, expectedRole] of roleMappingCases) {
    test(`${type} -> ${expectedRole}`, () => {
      const result = deriveLocator(node({ type }));
      expect(result?.kind).toBe('role');
      expect(result?.value).toBe(expectedRole);
    });
  }

  test('unknown type does not get a role', () => {
    expect(deriveLocator(node({ type: 'unknownwidget' }))?.kind).not.toBe('role');
  });

  test('other type does not map to listitem', () => {
    const result = deriveLocator(node({ type: 'other' }));
    expect(result?.value).not.toBe('listitem');
  });
});

// mobilecli reports native types verbatim, so a real Android dump is full of
// fully-qualified names and iOS may keep the XCUIElementType prefix. Derivation
// must normalize them the same way core's getByRole matching does, otherwise the
// Inspector suggests no role for nodes getByRole would happily match.
test.describe('deriveLocator — fully-qualified native types', () => {
  const fullyQualifiedCases: [string, string][] = [
    ['android.widget.Button',                                                    'button'],
    ['android.widget.EditText',                                                  'textfield'],
    ['android.widget.TextView',                                                  'text'],
    ['androidx.appcompat.widget.AppCompatTextView',                              'text'],
    ['com.google.android.material.floatingactionbutton.FloatingActionButton',    'button'],
    ['XCUIElementTypeButton',                                                    'button'],
    ['XCUIElementTypeSecureTextField',                                           'textfield'],
  ];

  for (const [type, expectedRole] of fullyQualifiedCases) {
    test(`${type} -> ${expectedRole}`, () => {
      const result = deriveLocator(node({ type }));
      expect(result?.kind).toBe('role');
      expect(result?.value).toBe(expectedRole);
    });
  }
});

// ---- Case-insensitive type ----

test.describe('deriveLocator — case insensitive type', () => {
  test('BUTTON maps to button role', () => {
    const result = deriveLocator(node({ type: 'BUTTON' }));
    expect(result?.kind).toBe('role');
    expect(result?.value).toBe('button');
  });

  test('MixedCase maps correctly', () => {
    const result = deriveLocator(node({ type: 'StaticText' }));
    expect(result?.kind).toBe('role');
    expect(result?.value).toBe('text');
  });
});

// ---- reactviewgroup special case ----

test.describe('deriveLocator — reactviewgroup', () => {
  test('clickable=true -> button role', () => {
    expect(
      deriveLocator(node({ type: 'reactviewgroup', raw: { clickable: 'true' } })),
    ).toEqual({ kind: 'role', value: 'button', name: undefined });
  });

  test('accessible=true -> button role', () => {
    expect(
      deriveLocator(node({ type: 'reactviewgroup', raw: { accessible: 'true' } })),
    ).toEqual({ kind: 'role', value: 'button', name: undefined });
  });

  test('clickable=false falls through to label', () => {
    expect(
      deriveLocator(node({ type: 'reactviewgroup', label: 'wrapper', raw: { clickable: 'false' } })),
    ).toEqual({ kind: 'label', value: 'wrapper' });
  });

  test('no raw prop falls through to label', () => {
    expect(
      deriveLocator(node({ type: 'reactviewgroup', label: 'wrapper' })),
    ).toEqual({ kind: 'label', value: 'wrapper' });
  });

  test('non-clickable with no label returns null', () => {
    expect(deriveLocator(node({ type: 'reactviewgroup' }))).toBeNull();
  });
});

// ---- deriveElementList ----

test.describe('deriveElementList', () => {
  test('empty input returns empty array', () => {
    expect(deriveElementList([])).toEqual([]);
  });

  test('flattens nested tree depth-first', () => {
    const roots = [
      node({ type: 'table', identifier: 'list', children: [
        node({ type: 'cell', label: 'Row 1', children: [] }),
        node({ type: 'cell', label: 'Row 2', children: [] }),
      ] }),
    ];
    const result = deriveElementList(roots);
    expect(result.length).toBe(3);
    expect(result[0].locator?.kind).toBe('testId');
    expect(result[0].locator?.value).toBe('list');
    expect(result[1].locator?.kind).toBe('role');
    expect(result[1].locator?.value).toBe('listitem');
    expect(roleName(result[1].locator)).toBe('Row 1');
    expect(roleName(result[2].locator)).toBe('Row 2');
  });

  test('includes nodes with no locator', () => {
    const result = deriveElementList([node({ type: 'unknown' })]);
    expect(result.length).toBe(1);
    expect(result[0].locator).toBeNull();
  });

  test('each entry has node and locator fields', () => {
    const root = node({ type: 'button', label: 'Go' });
    const result = deriveElementList([root]);
    expect('node' in result[0]).toBe(true);
    expect('locator' in result[0]).toBe(true);
    expect(result[0].node).toBe(root);
  });

  test('deeply nested tree flattened correctly', () => {
    const deep = node({ type: 'button', label: 'Deep', children: [] });
    const mid = node({ type: 'statictext', text: 'Mid', children: [deep] });
    const root = node({ identifier: 'root', children: [mid] });
    const result = deriveElementList([root]);
    expect(result.length).toBe(3);
    expect(result[0].locator?.value).toBe('root');
    expect(result[1].locator?.kind).toBe('role');
    expect(roleName(result[1].locator)).toBe('Mid');
    expect(result[2].locator?.kind).toBe('role');
    expect(roleName(result[2].locator)).toBe('Deep');
  });
});

// ---- Duplicate test IDs ----

const SHARED_TEST_ID = 'PXGGridLayout-Info';

function primaryKinds(roots: ViewNode[]): (string | undefined)[] {
  return deriveElementList(roots).map(entry => entry.locator?.kind);
}

test.describe('deriveElementList — duplicate test IDs', () => {
  test('shows role instead of testId when every duplicate has a unique role', () => {
    const save = node({ type: 'button', identifier: SHARED_TEST_ID, label: 'Save' });
    const cancel = node({ type: 'button', identifier: SHARED_TEST_ID, label: 'Cancel' });

    const result = deriveElementList([save, cancel]);

    expect(result.map(entry => roleName(entry.locator))).toEqual(['Save', 'Cancel']);
    expect(result[0].locators.map(l => l.kind)).toEqual(['role', 'testId', 'label']);
  });

  test('keeps testId when two duplicates share the same role and name', () => {
    const first = node({ type: 'button', identifier: SHARED_TEST_ID, label: 'Save' });
    const second = node({ type: 'button', identifier: SHARED_TEST_ID, label: 'Save' });
    const third = node({ type: 'button', identifier: SHARED_TEST_ID, label: 'Cancel' });

    expect(primaryKinds([first, second, third])).toEqual(['testId', 'testId', 'testId']);
  });

  test('keeps testId when one duplicate has no role', () => {
    const withRole = node({ type: 'button', identifier: SHARED_TEST_ID, label: 'Save' });
    const withoutRole = node({ type: 'unknownwidget', identifier: SHARED_TEST_ID });

    expect(primaryKinds([withRole, withoutRole])).toEqual(['testId', 'testId']);
  });

  test('keeps testId when a role also matches an element outside the duplicate group', () => {
    const save = node({ type: 'button', identifier: SHARED_TEST_ID, label: 'Save' });
    const cancel = node({ type: 'button', identifier: SHARED_TEST_ID, label: 'Cancel' });
    const otherSave = node({ type: 'button', identifier: 'other', label: 'Save' });

    expect(primaryKinds([save, cancel, otherSave])).toEqual(['testId', 'testId', 'testId']);
  });

  test('leaves a unique testId alone', () => {
    const only = node({ type: 'button', identifier: 'only-one', label: 'Save' });

    expect(primaryKinds([only])).toEqual(['testId']);
  });
});

// ---- locatorMatchPosition ----

test.describe('locatorMatchPosition', () => {
  test('a locator that matches one element is at position 0 of 1', () => {
    const ok = node({ text: 'OK' });
    const tree = [node({ text: 'Cancel' }), ok];
    expect(locatorMatchPosition(tree, ok, { kind: 'text', value: 'OK' })).toEqual({ index: 0, count: 1 });
  });

  test('the second of two identical buttons is at position 1 of 2', () => {
    const first = node({ type: 'button', label: 'Delete' });
    const second = node({ type: 'button', label: 'Delete' });
    const tree = [node({ type: 'other', children: [first] }), second];
    expect(locatorMatchPosition(tree, second, { kind: 'label', value: 'Delete' })).toEqual({ index: 1, count: 2 });
  });

  test('counts elements the query engine matches even when their own locator differs', () => {
    // getByText also matches labels, so the label-only node counts as a match too.
    const labelled = node({ label: 'Save' });
    const text = node({ text: 'Save' });
    expect(locatorMatchPosition([labelled, text], text, { kind: 'text', value: 'Save' })).toEqual({ index: 1, count: 2 });
  });

  test('returns null when the locator does not match the element itself', () => {
    const el = node({ text: 'Hello' });
    expect(locatorMatchPosition([el], el, { kind: 'text', value: 'Goodbye' })).toBeNull();
  });
});

// ---- deriveElementList depth ----

test.describe('deriveElementList — depth', () => {
  test('reports how deep each element sits in the view tree', () => {
    const tree = [
      node({ type: 'window', children: [
        node({ type: 'other', children: [node({ text: 'Profit!' })] }),
        node({ type: 'button', label: 'Add' }),
      ] }),
    ];
    const depths = deriveElementList(tree).map(entry => [entry.node.type, entry.depth]);
    expect(depths).toEqual([['window', 0], ['other', 1], ['statictext', 2], ['button', 1]]);
  });
});

// ---- Editable elements (codegen Fill) ----

test.describe('isEditable', () => {
  const editableTypes = ['TextField', 'SecureTextField', 'SearchField', 'XCUIElementTypeTextField', 'android.widget.EditText', 'com.google.android.material.textfield.TextInputEditText'];
  for (const type of editableTypes) {
    test(`${type} is editable`, () => {
      expect(isEditable(node({ type }))).toBe(true);
    });
  }

  const nonEditableTypes = ['Button', 'StaticText', 'android.widget.TextView', 'Cell', 'Other'];
  for (const type of nonEditableTypes) {
    test(`${type} is not editable`, () => {
      expect(isEditable(node({ type }))).toBe(false);
    });
  }
});

// What a text field contains changes as soon as someone types in it, so it never identifies
// the field: a locator recorded as { name: '27' } stopped matching after fill('20').
test.describe('deriveLocators — text fields are not named by what they contain', () => {
  function quantityField(overrides: Partial<ViewNode> = {}): ViewNode {
    return node({ type: 'android.widget.EditText', text: '27', value: '27', ...overrides });
  }

  function kinds(viewNode: ViewNode): string[] {
    return deriveLocators(viewNode).map(l => l.kind);
  }

  test('a filled field without label or hint is a bare textfield role', () => {
    expect(deriveLocators(quantityField())).toEqual([{ kind: 'role', value: 'textfield', name: undefined }]);
  });

  test('the locator is the same before and after the field is filled', () => {
    const before = quantityField({ placeholder: 'Quantity' });
    const after = quantityField({ placeholder: 'Quantity', text: '20', value: '20' });

    expect(deriveLocators(after)).toEqual(deriveLocators(before));
  });

  test('a label names the field', () => {
    expect(deriveLocator(quantityField({ label: 'Quantity' }))).toEqual({ kind: 'role', value: 'textfield', name: 'Quantity' });
  });

  test('a Compose field is named by its floating label, not by the text typed next to it', () => {
    const floatingLabel = node({ type: 'android.widget.TextView', text: 'Quantity' });
    const field = quantityField({ children: [floatingLabel] });

    expect(deriveLocator(field)).toEqual({ kind: 'role', value: 'textfield', name: 'Quantity' });
  });

  test('a hint comes before the bare role', () => {
    expect(deriveLocators(quantityField({ placeholder: 'Quantity' }))).toEqual([
      { kind: 'placeholder', value: 'Quantity' },
      { kind: 'role', value: 'textfield', name: undefined },
    ]);
  });

  test('a label that only repeats the hint gives way to the hint', () => {
    expect(kinds(quantityField({ label: 'Quantity', placeholder: 'Quantity' }))).toEqual(['placeholder', 'role', 'label']);
  });

  test('a test ID still comes first', () => {
    expect(kinds(quantityField({ resourceId: 'com.example:id/quantity', label: 'Quantity', placeholder: 'Amount' }))).toEqual(['testId', 'role', 'label', 'placeholder']);
  });

  test('an iOS field that reports only a value is a bare textfield role', () => {
    expect(deriveLocators(node({ type: 'XCUIElementTypeTextField', value: 'alice@example.com' }))).toEqual([{ kind: 'role', value: 'textfield', name: undefined }]);
  });

  test('text that is not a field keeps its text locator', () => {
    expect(kinds(node({ type: 'android.widget.TextView', text: '27' }))).toContain('text');
  });

  test('the bare role counts every text field on screen, labelled or not', () => {
    const labelled = quantityField({ label: 'Name' });
    const unlabelled = quantityField();
    const [, second] = deriveElementList([labelled, unlabelled]);

    expect(locatorMatchPosition([labelled, unlabelled], unlabelled, second.locator!)).toEqual({ index: 1, count: 2 });
  });

  test('a placeholder locator finds its field', () => {
    const email = quantityField({ placeholder: 'Email' });
    const emailAddress = quantityField({ placeholder: 'Email address' });

    expect(locatorMatchPosition([email, emailAddress], email, { kind: 'placeholder', value: 'Email' })).toEqual({ index: 0, count: 1 });
  });

  test('duplicate test IDs are not replaced by a bare role, which matches every field', () => {
    const first = quantityField({ identifier: SHARED_TEST_ID });
    const second = quantityField({ identifier: SHARED_TEST_ID, label: 'Other' });

    expect(primaryKinds([first, second])).toEqual(['testId', 'testId']);
  });
});
