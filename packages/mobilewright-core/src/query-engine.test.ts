import { test, expect } from '@playwright/test';
import type { ViewNode } from '@mobilewright/protocol';
import { queryAll, WEBVIEW_TYPES, type LocatorStrategy } from './query-engine.js';

function node(
  overrides: Partial<ViewNode> & { type: string },
): ViewNode {
  return {
    isVisible: true,
    isEnabled: true,
    bounds: { x: 0, y: 0, width: 100, height: 44 },
    children: [],
    ...overrides,
  };
}

const sampleTree: ViewNode[] = [
  node({
    type: 'Application',
    children: [
      node({
        type: 'Window',
        children: [
          node({
            type: 'NavigationBar',
            label: 'Login',
            children: [
              node({ type: 'StaticText', label: 'Login', text: 'Login' }),
            ],
          }),
          node({
            type: 'TextField',
            label: 'Email',
            identifier: 'emailField',
            placeholder: 'Enter email',
            bounds: { x: 20, y: 120, width: 350, height: 44 },
          }),
          node({
            type: 'SecureTextField',
            label: 'Password',
            identifier: 'passwordField',
            bounds: { x: 20, y: 180, width: 350, height: 44 },
          }),
          node({
            type: 'Button',
            label: 'Sign In',
            identifier: 'loginButton',
            bounds: { x: 20, y: 250, width: 350, height: 50 },
          }),
          node({
            type: 'Button',
            label: 'Forgot Password?',
            identifier: 'forgotPassword',
            isVisible: false,
            bounds: { x: 20, y: 320, width: 350, height: 30 },
          }),
          node({
            type: 'Switch',
            label: 'Remember Me',
            identifier: 'rememberMe',
            value: '0',
            bounds: { x: 20, y: 370, width: 51, height: 31 },
          }),
        ],
      }),
    ],
  }),
];

test.describe('queryAll', () => {
  test('finds by label (exact)', () => {
    const results = queryAll(sampleTree, { kind: 'label', value: 'Sign In' });
    expect(results).toHaveLength(1);
    expect(results[0].identifier).toBe('loginButton');
  });

  test('finds by label (substring, exact=false)', () => {
    const results = queryAll(sampleTree, {
      kind: 'label',
      value: 'sign in',
      exact: false,
    });
    expect(results).toHaveLength(1);
    expect(results[0].identifier).toBe('loginButton');
  });

  test('finds by testId via flutter widget key before falling back to identifier', () => {
    const flutterTree = [
      node({ type: 'Button', key: 'key-only-button' }),
      node({ type: 'Button', key: 'different-key-button', identifier: 'semantics-id-button' }),
    ];
    const findByTestId = (value: string) => queryAll(flutterTree, { kind: 'testId', value });

    expect(findByTestId('key-only-button')).toHaveLength(1);
    expect(findByTestId('different-key-button')[0].identifier).toBe('semantics-id-button');
    expect(findByTestId('semantics-id-button')[0].key).toBe('different-key-button');
  });

  test('finds by testId', () => {
    const results = queryAll(sampleTree, {
      kind: 'testId',
      value: 'emailField',
    });
    expect(results).toHaveLength(1);
    expect(results[0].label).toBe('Email');
  });

  test.describe('testId on Android fully-qualified resource-ids', () => {
    const androidTree = [
      node({ type: 'android.widget.EditText', identifier: 'com.example.app:id/password_field' }),
    ];

    test('matches the short name', () => {
      const results = queryAll(androidTree, { kind: 'testId', value: 'password_field' });
      expect(results).toHaveLength(1);
    });

    test('still matches the full resource-id', () => {
      const results = queryAll(androidTree, { kind: 'testId', value: 'com.example.app:id/password_field' });
      expect(results).toHaveLength(1);
    });

    test('does not match a partial name', () => {
      const results = queryAll(androidTree, { kind: 'testId', value: 'field' });
      expect(results).toHaveLength(0);
    });
  });

  test('finds by text (exact string)', () => {
    const results = queryAll(sampleTree, {
      kind: 'text',
      value: 'Login',
    });
    // StaticText has text='Login', NavigationBar has label='Login'
    expect(results.length).toBeGreaterThanOrEqual(1);
    expect(results[0].type).toBe('NavigationBar');
  });

  test('finds by text (regex)', () => {
    const results = queryAll(sampleTree, {
      kind: 'text',
      value: /forgot/i,
    });
    expect(results).toHaveLength(1);
    expect(results[0].identifier).toBe('forgotPassword');
  });

  test('finds by type', () => {
    const results = queryAll(sampleTree, {
      kind: 'type',
      value: 'Button',
    });
    expect(results).toHaveLength(2);
  });

  test('type matching is case-insensitive', () => {
    const results = queryAll(sampleTree, {
      kind: 'type',
      value: 'button',
    });
    expect(results).toHaveLength(2);
  });

  test('finds by role (button)', () => {
    const results = queryAll(sampleTree, {
      kind: 'role',
      value: 'button',
    });
    expect(results).toHaveLength(2);
  });

  test('finds by role with name filter', () => {
    const results = queryAll(sampleTree, {
      kind: 'role',
      value: 'button',
      name: 'Sign In',
    });
    expect(results).toHaveLength(1);
    expect(results[0].identifier).toBe('loginButton');
  });

  test('finds by role with regex name filter', () => {
    const results = queryAll(sampleTree, {
      kind: 'role',
      value: 'button',
      name: /forgot/i,
    });
    expect(results).toHaveLength(1);
    expect(results[0].identifier).toBe('forgotPassword');
  });

  test('supports chained queries', () => {
    const strategy: LocatorStrategy = {
      kind: 'chain',
      parent: { kind: 'type', value: 'NavigationBar' },
      child: { kind: 'type', value: 'StaticText' },
    };
    const results = queryAll(sampleTree, strategy);
    expect(results).toHaveLength(1);
    expect(results[0].text).toBe('Login');
  });

  test('returns empty array when nothing matches', () => {
    const results = queryAll(sampleTree, {
      kind: 'testId',
      value: 'nonExistent',
    });
    expect(results).toHaveLength(0);
  });

  test('returns results in document order', () => {
    const results = queryAll(sampleTree, { kind: 'type', value: 'Button' });
    expect(results[0].label).toBe('Sign In');
    expect(results[1].label).toBe('Forgot Password?');
  });
});

test.describe('queryAll with flat hierarchy (bounds-based chains)', () => {
  // Simulates mobilecli's flat element list — no children, all at root level
  const flatList: ViewNode[] = [
    node({
      type: 'Cell',
      label: 'Row 1',
      bounds: { x: 0, y: 0, width: 400, height: 100 },
    }),
    node({
      type: 'StaticText',
      label: 'Title 1',
      text: 'Title 1',
      bounds: { x: 10, y: 10, width: 200, height: 30 },
    }),
    node({
      type: 'Button',
      label: 'Delete',
      identifier: 'delete1',
      bounds: { x: 300, y: 10, width: 80, height: 30 },
    }),
    node({
      type: 'Cell',
      label: 'Row 2',
      bounds: { x: 0, y: 100, width: 400, height: 100 },
    }),
    node({
      type: 'StaticText',
      label: 'Title 2',
      text: 'Title 2',
      bounds: { x: 10, y: 110, width: 200, height: 30 },
    }),
    node({
      type: 'Button',
      label: 'Delete',
      identifier: 'delete2',
      bounds: { x: 300, y: 110, width: 80, height: 30 },
    }),
  ];

  test('chain finds elements within parent bounds', () => {
    const strategy: LocatorStrategy = {
      kind: 'chain',
      parent: { kind: 'label', value: 'Row 1' },
      child: { kind: 'role', value: 'button' },
    };
    const results = queryAll(flatList, strategy);
    expect(results).toHaveLength(1);
    expect(results[0].identifier).toBe('delete1');
  });

  test('chain finds text within specific row', () => {
    const strategy: LocatorStrategy = {
      kind: 'chain',
      parent: { kind: 'label', value: 'Row 2' },
      child: { kind: 'type', value: 'StaticText' },
    };
    const results = queryAll(flatList, strategy);
    expect(results).toHaveLength(1);
    expect(results[0].text).toBe('Title 2');
  });

  test('chain returns empty when no children in parent bounds', () => {
    const strategy: LocatorStrategy = {
      kind: 'chain',
      parent: { kind: 'label', value: 'Row 1' },
      child: { kind: 'type', value: 'Image' },
    };
    const results = queryAll(flatList, strategy);
    expect(results).toHaveLength(0);
  });

  test('does not match parent itself as a child result', () => {
    const strategy: LocatorStrategy = {
      kind: 'chain',
      parent: { kind: 'label', value: 'Row 1' },
      child: { kind: 'type', value: 'Cell' },
    };
    const results = queryAll(flatList, strategy);
    // Row 2 is NOT within Row 1's bounds, and Row 1 should not match itself
    expect(results).toHaveLength(0);
  });
});

test.describe('queryAll with iOS nested duplicates', () => {
  // mobilecli's iOS dump of a React Native screen lists an accessible view twice: the view, and a
  // child with the same type, label and bounds that repeats the identifier (buttons, tabs) or has
  // none (text)
  function iosPair(overrides: Partial<ViewNode> & { type: string }): ViewNode {
    const { identifier, ...shared } = overrides;
    const copyIdentifier = shared.type === 'StaticText' ? undefined : identifier;
    return node({ ...shared, identifier, children: [node({ ...shared, identifier: copyIdentifier })] });
  }

  const chips = [
    iosPair({ type: 'Button', label: 'Link', identifier: 'b_link', bounds: { x: 16, y: 131, width: 45, height: 29 } }),
    iosPair({ type: 'Button', label: 'Timer', identifier: 'b_timer', bounds: { x: 67, y: 131, width: 55, height: 29 } }),
    iosPair({ type: 'Button', label: 'Marquee', identifier: 'b_marquee', bounds: { x: 128, y: 131, width: 75, height: 29 } }),
  ];
  const iosTree: ViewNode[] = [
    iosPair({ type: 'StaticText', label: 'Page title', identifier: 'b_title', bounds: { x: 64, y: 73, width: 302, height: 28 } }),
    // the block that holds the chips, listed without children, so chains into it use bounds
    node({ type: 'Other', identifier: 'b_chips', bounds: { x: 0, y: 120, width: 430, height: 60 } }),
    node({
      type: 'Other',
      bounds: { x: 0, y: 120, width: 430, height: 800 },
      // the row lies inside the block, so the bounds fallback lists it and its chips
      children: [node({ type: 'Other', bounds: { x: 0, y: 125, width: 430, height: 40 }, children: chips })],
    }),
    iosPair({ type: 'Other', identifier: 'tab-home', bounds: { x: 0, y: 849, width: 107, height: 44 } }),
  ];

  test('counts an unlabelled view whose child repeats its identifier once', () => {
    expect(queryAll(iosTree, { kind: 'testId', value: 'tab-home' })).toHaveLength(1);
  });

  test('counts a labelled view and its identical child once, as the view', () => {
    const results = queryAll(iosTree, { kind: 'text', value: 'Page title', exact: true });
    expect(results).toHaveLength(1);
    expect(results[0].identifier).toBe('b_title');
  });

  test('counts a button whose child repeats its identifier once', () => {
    const results = queryAll(iosTree, { kind: 'testId', value: 'b_link' });
    expect(results).toHaveLength(1);
    expect(results[0].children).toHaveLength(1);
  });

  test('counts N rows of pairs as N, and nth() indexes rows', () => {
    const buttons: LocatorStrategy = { kind: 'role', value: 'button' };
    expect(queryAll(iosTree, buttons).map((match) => match.label)).toEqual(['Link', 'Timer', 'Marquee']);
    const second = queryAll(iosTree, { kind: 'nth', parent: buttons, index: 1 });
    expect(second.map((match) => match.label)).toEqual(['Timer']);
  });

  test('a chain from the view still finds its child', () => {
    const results = queryAll(iosTree, {
      kind: 'chain',
      parent: { kind: 'testId', value: 'b_link' },
      child: { kind: 'text', value: 'Link', exact: true },
    });
    expect(results).toHaveLength(1);
    expect(results[0].children).toHaveLength(0);
  });

  test('a chain through the bounds fallback counts each row once', () => {
    const results = queryAll(iosTree, {
      kind: 'chain',
      parent: { kind: 'testId', value: 'b_chips' },
      child: { kind: 'role', value: 'button' },
    });
    expect(results.map((match) => match.label)).toEqual(['Link', 'Timer', 'Marquee']);
  });

  test.describe('and() / or() when one side is a chain that finds the copy', () => {
    const button: LocatorStrategy = { kind: 'role', value: 'button' };
    const linkInView: LocatorStrategy = {
      kind: 'chain',
      parent: { kind: 'testId', value: 'b_link' },
      child: { kind: 'text', value: 'Link', exact: true },
    };

    test('and() matches the element, whichever side the chain is on', () => {
      expect(queryAll(iosTree, { kind: 'and', left: linkInView, right: button })).toHaveLength(1);
      expect(queryAll(iosTree, { kind: 'and', left: button, right: linkInView })).toHaveLength(1);
    });

    test('and() does not match a different element', () => {
      const timer: LocatorStrategy = { kind: 'testId', value: 'b_timer' };
      expect(queryAll(iosTree, { kind: 'and', left: linkInView, right: timer })).toHaveLength(0);
    });

    test('or() counts the element once, as the view', () => {
      const view: LocatorStrategy = { kind: 'testId', value: 'b_link' };
      const results = queryAll(iosTree, { kind: 'or', left: linkInView, right: view });
      expect(results).toHaveLength(1);
      expect(results[0].children).toHaveLength(1);
    });

    test('and() and or() count each element once through the bounds fallback', () => {
      const chips: LocatorStrategy = { kind: 'testId', value: 'b_chips' };
      const timer: LocatorStrategy = { kind: 'text', value: 'Timer', exact: true };
      const both = queryAll(iosTree, { kind: 'chain', parent: chips, child: { kind: 'and', left: button, right: timer } });
      expect(both.map((match) => match.label)).toEqual(['Timer']);
      const either = queryAll(iosTree, { kind: 'chain', parent: chips, child: { kind: 'or', left: button, right: timer } });
      expect(either.map((match) => match.label)).toEqual(['Link', 'Timer', 'Marquee']);
      const viewAndCopy = queryAll(iosTree, { kind: 'chain', parent: chips, child: { kind: 'and', left: linkInView, right: button } });
      expect(viewAndCopy.map((match) => match.label)).toEqual(['Link']);
    });
  });

  test('and() and or() keep a plain wrapper apart from the view it holds', () => {
    const bounds = { x: 0, y: 0, width: 100, height: 40 };
    const tree: ViewNode[] = [node({ type: 'Other', bounds, children: [node({ type: 'Other', placeholder: 'inner', bounds })] })];
    const other: LocatorStrategy = { kind: 'type', value: 'Other' };
    const inner: LocatorStrategy = { kind: 'placeholder', value: 'inner' };
    expect(queryAll(tree, { kind: 'and', left: other, right: inner })).toEqual([tree[0].children[0]]);
    expect(queryAll(tree, { kind: 'or', left: other, right: inner })).toHaveLength(2);
  });

  test('keeps a child with its own key or resource id', () => {
    const shared = { type: 'Text', label: 'Save', bounds: { x: 0, y: 0, width: 100, height: 40 } };
    const text: LocatorStrategy = { kind: 'text', value: 'Save', exact: true };
    const inner: LocatorStrategy = { kind: 'testId', value: 'inner' };
    const keyed = [node({ ...shared, key: 'outer', children: [node({ ...shared, key: 'inner' })] })];
    const withResourceId = [node({ ...shared, resourceId: 'outer', children: [node({ ...shared, resourceId: 'inner' })] })];
    for (const tree of [keyed, withResourceId]) {
      expect(queryAll(tree, text)).toHaveLength(2);
      expect(queryAll(tree, { kind: 'and', left: text, right: inner })).toHaveLength(1);
    }
  });

  test('keeps a child that differs in label, bounds, type or identifier', () => {
    const bounds = { x: 0, y: 0, width: 100, height: 40 };
    const tree: ViewNode[] = [
      node({ type: 'Button', label: 'Save', bounds, children: [node({ type: 'Button', label: 'Save draft', bounds })] }),
      node({ type: 'Button', label: 'Save', bounds, children: [node({ type: 'Button', label: 'Save', bounds: { ...bounds, width: 90 } })] }),
      node({ type: 'Other', label: 'Save', bounds, children: [node({ type: 'Button', label: 'Save', bounds })] }),
      node({ type: 'Button', label: 'Save', bounds, children: [node({ type: 'Button', label: 'Save', identifier: 'inner', bounds })] }),
    ];
    expect(queryAll(tree, { kind: 'text', value: 'Save', exact: false })).toHaveLength(8);
  });

  test('keeps siblings that share type, label and bounds', () => {
    const bounds = { x: 20, y: 200, width: 300, height: 400 };
    const stacked: ViewNode[] = [
      node({ type: 'Other', children: [node({ type: 'Other', label: 'Card', bounds }), node({ type: 'Other', label: 'Card', bounds })] }),
    ];
    expect(queryAll(stacked, { kind: 'label', value: 'Card' })).toHaveLength(2);
  });

  test('keeps nested views at the same bounds that have neither label nor identifier', () => {
    const bounds = { x: 0, y: 0, width: 390, height: 844 };
    const wrappers: ViewNode[] = [node({ type: 'Other', bounds, children: [node({ type: 'Other', bounds })] })];
    expect(queryAll(wrappers, { kind: 'type', value: 'Other' })).toHaveLength(2);
  });
});

test.describe('React Native Android role mapping', () => {
  const rnTree: ViewNode[] = [
    node({
      type: 'ReactViewGroup',
      label: 'Login',
      raw: { clickable: 'true', accessible: 'true' },
      children: [
        node({ type: 'ReactTextView', text: 'Hello World' }),
        node({
          type: 'ReactEditText',
          placeholder: 'Enter email',
          raw: { hint: 'Enter email' },
        }),
        node({ type: 'ReactImageView', label: 'Avatar' }),
        node({
          type: 'ReactScrollView',
          children: [
            node({ type: 'ReactTextView', text: 'Item 1' }),
          ],
        }),
      ],
    }),
    node({
      type: 'ReactViewGroup',
      label: 'Container',
      raw: { clickable: 'false', accessible: 'false' },
    }),
  ];

  test('ReactViewGroup with clickable=true matches button role', () => {
    const results = queryAll(rnTree, { kind: 'role', value: 'button' });
    expect(results).toHaveLength(1);
    expect(results[0].label).toBe('Login');
  });

  test('ReactViewGroup without clickable does not match button role', () => {
    const results = queryAll(rnTree, { kind: 'role', value: 'button', name: 'Container' });
    expect(results).toHaveLength(0);
  });

  test('ReactTextView matches text role', () => {
    const results = queryAll(rnTree, { kind: 'role', value: 'text' });
    expect(results).toHaveLength(2);
  });

  test('ReactEditText matches textfield role', () => {
    const results = queryAll(rnTree, { kind: 'role', value: 'textfield' });
    expect(results).toHaveLength(1);
  });

  test('ReactImageView matches image role', () => {
    const results = queryAll(rnTree, { kind: 'role', value: 'image' });
    expect(results).toHaveLength(1);
    expect(results[0].label).toBe('Avatar');
  });

  test('ReactScrollView matches list role', () => {
    const results = queryAll(rnTree, { kind: 'role', value: 'list' });
    expect(results).toHaveLength(1);
  });
});

test.describe('fully-qualified native types from real device dumps', () => {
  // mobilecli reports the platform's raw native type: Android keeps the full
  // package path (android.widget.EditText), and iOS may keep the XCUIElementType
  // prefix. getByRole must resolve both to the same cross-platform role so a single
  // test works on both platforms.
  const androidScreen: ViewNode[] = [
    node({ type: 'android.widget.EditText', label: 'text_field', text: 'Text Field' }),
    node({ type: 'android.widget.EditText', label: 'password_field', text: 'Password' }),
    node({ type: 'android.widget.EditText', label: 'multiline_text', text: 'Multiline text' }),
    node({ type: 'android.widget.Switch', label: 'toggle' }),
    node({ type: 'android.widget.ToggleButton', label: 'Wi-Fi' }),
    node({ type: 'android.widget.Button', text: 'RESET COUNTER' }),
    node({ type: 'android.widget.ImageButton', label: 'Navigate up' }),
  ];

  test('fully-qualified android EditTexts match the textfield role', () => {
    const results = queryAll(androidScreen, { kind: 'role', value: 'textfield' });
    expect(results).toHaveLength(3);
  });

  test('fully-qualified android Switch and ToggleButton match the switch role', () => {
    const results = queryAll(androidScreen, { kind: 'role', value: 'switch' });
    expect(results).toHaveLength(2);
  });

  test('fully-qualified android Button and ImageButton match the button role', () => {
    const results = queryAll(androidScreen, { kind: 'role', value: 'button' });
    expect(results).toHaveLength(2);
  });

  test('XCUIElementType-prefixed iOS TextField matches the textfield role', () => {
    const iosScreen: ViewNode[] = [
      node({ type: 'XCUIElementTypeTextField', label: 'Email' }),
      node({ type: 'XCUIElementTypeSecureTextField', label: 'Password' }),
    ];
    const results = queryAll(iosScreen, { kind: 'role', value: 'textfield' });
    expect(results).toHaveLength(2);
  });
});

// The Material / AppCompat widget aliases added alongside these roles: base
// android.widget.* types are covered above, these are the vendor subclasses.
test.describe('material and appcompat widget aliases', () => {
  test('Material FloatingActionButton matches the button role', () => {
    const tree = [node({
      type: 'com.google.android.material.floatingactionbutton.FloatingActionButton',
      label: 'Create contact',
    })];
    const results = queryAll(tree, { kind: 'role', value: 'button', name: 'Create contact' });
    expect(results).toHaveLength(1);
  });

  test('AppCompatTextView matches the text role', () => {
    const tree = [node({ type: 'androidx.appcompat.widget.AppCompatTextView', text: 'Hi' })];
    const results = queryAll(tree, { kind: 'role', value: 'text' });
    expect(results).toHaveLength(1);
  });

  test('short iOS type names keep matching unchanged', () => {
    const tree = [
      node({ type: 'Button', label: 'OK' }),
      node({ type: 'StaticText', text: 'Hi' }),
      node({ type: 'TextField', label: 'Email' }),
    ];
    expect(queryAll(tree, { kind: 'role', value: 'button' })).toHaveLength(1);
    expect(queryAll(tree, { kind: 'role', value: 'text' })).toHaveLength(1);
    expect(queryAll(tree, { kind: 'role', value: 'textfield' })).toHaveLength(1);
  });
});

test.describe('progressbar, alert and combobox roles', () => {
  test('progressbar matches iOS indicators and Android ProgressBar', () => {
    const tree = [
      node({ type: 'ProgressIndicator' }),
      node({ type: 'ActivityIndicator' }),
      node({ type: 'android.widget.ProgressBar' }),
      node({ type: 'Button' }),
    ];
    expect(queryAll(tree, { kind: 'role', value: 'progressbar' })).toHaveLength(3);
  });

  test('alert matches iOS Alert and Sheet', () => {
    const tree = [
      node({ type: 'Alert', label: 'Delete photo?' }),
      node({ type: 'Sheet' }),
      node({ type: 'StaticText', text: 'Delete photo?' }),
    ];
    expect(queryAll(tree, { kind: 'role', value: 'alert' })).toHaveLength(2);
  });

  test('combobox matches iOS pickers and Android spinners', () => {
    const tree = [
      node({ type: 'Picker' }),
      node({ type: 'PickerWheel' }),
      node({ type: 'android.widget.Spinner' }),
      node({ type: 'androidx.appcompat.widget.AppCompatSpinner' }),
      node({ type: 'android.widget.EditText' }),
    ];
    expect(queryAll(tree, { kind: 'role', value: 'combobox' })).toHaveLength(4);
  });
});

test.describe('placeholder strategy', () => {
  const tree: ViewNode[] = [
    node({ type: 'TextField', placeholder: 'Enter email' }),
    node({ type: 'TextField', placeholder: 'Enter password' }),
    node({ type: 'Button', label: 'Submit' }),
  ];

  test('finds by exact placeholder', () => {
    const results = queryAll(tree, { kind: 'placeholder', value: 'Enter email' });
    expect(results).toHaveLength(1);
    expect(results[0].placeholder).toBe('Enter email');
  });

  test('finds by substring placeholder (exact=false)', () => {
    const results = queryAll(tree, { kind: 'placeholder', value: 'enter', exact: false });
    expect(results).toHaveLength(2);
  });

  test('returns empty when no placeholder matches', () => {
    const results = queryAll(tree, { kind: 'placeholder', value: 'Phone' });
    expect(results).toHaveLength(0);
  });
});

test.describe('webview strategy', () => {
  function webviewNode(type: string, identifier: string): ViewNode {
    return node({ type, identifier, bounds: { x: 0, y: 100, width: 390, height: 600 } });
  }

  const treeWithWebViews: ViewNode[] = [
    node({ type: 'Application', children: [
      node({ type: 'Window', children: [
        node({ type: 'Button', label: 'Open', identifier: 'openBtn' }),
        webviewNode('WKWebView', 'webview1'),
        webviewNode('WKWebView', 'webview2'),
      ] }),
    ] }),
  ];

  test('finds WKWebView by webview strategy', () => {
    const results = queryAll(treeWithWebViews, { kind: 'webview' });
    expect(results).toHaveLength(2);
    expect(results[0].identifier).toBe('webview1');
    expect(results[1].identifier).toBe('webview2');
  });

  test('finds XCUIElementTypeWebView', () => {
    const results = queryAll([webviewNode('XCUIElementTypeWebView', 'wv')], { kind: 'webview' });
    expect(results).toHaveLength(1);
  });

  test('finds WebView (mobilecli iOS dump strips the XCUIElementType prefix)', () => {
    const results = queryAll([webviewNode('WebView', 'wv')], { kind: 'webview' });
    expect(results).toHaveLength(1);
  });

  test('finds android.webkit.WebView', () => {
    const results = queryAll([webviewNode('android.webkit.WebView', 'wv')], { kind: 'webview' });
    expect(results).toHaveLength(1);
  });

  test('finds RCTWebView', () => {
    const results = queryAll([webviewNode('RCTWebView', 'wv')], { kind: 'webview' });
    expect(results).toHaveLength(1);
  });

  test('finds RNCWebView', () => {
    const results = queryAll([webviewNode('RNCWebView', 'wv')], { kind: 'webview' });
    expect(results).toHaveLength(1);
  });

  test('does not match non-webview types', () => {
    const results = queryAll(treeWithWebViews, { kind: 'webview' });
    const types = results.map((n) => n.type);
    expect(types.every((t) => WEBVIEW_TYPES.has(t))).toBe(true);
  });

  test('chained parent getByWebView finds webview inside a container', () => {
    const tree: ViewNode[] = [
      node({ type: 'View', identifier: 'tab1', bounds: { x: 0, y: 0, width: 390, height: 800 }, children: [
        webviewNode('WKWebView', 'wv-in-tab1'),
      ] }),
      node({ type: 'View', identifier: 'tab2', bounds: { x: 390, y: 0, width: 390, height: 800 }, children: [
        webviewNode('WKWebView', 'wv-in-tab2'),
      ] }),
    ];
    const strategy: LocatorStrategy = {
      kind: 'chain',
      parent: { kind: 'testId', value: 'tab2' },
      child: { kind: 'webview' },
    };
    const results = queryAll(tree, strategy);
    expect(results).toHaveLength(1);
    expect(results[0].identifier).toBe('wv-in-tab2');
  });

  test('returns empty when no webviews in tree', () => {
    const results = queryAll(sampleTree, { kind: 'webview' });
    expect(results).toHaveLength(0);
  });
});

test.describe('testId with resourceId', () => {
  const tree: ViewNode[] = [
    node({
      type: 'EditText',
      identifier: 'login_button',
      resourceId: 'com.example:id/login_button',
    }),
  ];

  test('matches short identifier', () => {
    const results = queryAll(tree, { kind: 'testId', value: 'login_button' });
    expect(results).toHaveLength(1);
  });

  test('matches full resourceId', () => {
    const results = queryAll(tree, { kind: 'testId', value: 'com.example:id/login_button' });
    expect(results).toHaveLength(1);
  });

  test('does not match partial resourceId', () => {
    const results = queryAll(tree, { kind: 'testId', value: 'example:id/login_button' });
    expect(results).toHaveLength(0);
  });
});

test.describe('and strategy', () => {
  test('matches only elements satisfying both locators', () => {
    const results = queryAll(sampleTree, {
      kind: 'and',
      left: { kind: 'role', value: 'button' },
      right: { kind: 'label', value: 'Sign In' },
    });
    expect(results).toHaveLength(1);
    expect(results[0].identifier).toBe('loginButton');
  });

  test('returns empty when the two locators never overlap', () => {
    const results = queryAll(sampleTree, {
      kind: 'and',
      left: { kind: 'role', value: 'button' },
      right: { kind: 'type', value: 'TextField' },
    });
    expect(results).toHaveLength(0);
  });

  test('preserves document order of the left locator', () => {
    const results = queryAll(sampleTree, {
      kind: 'and',
      left: { kind: 'role', value: 'button' },
      right: { kind: 'role', value: 'button' },
    });
    expect(results.map((n) => n.identifier)).toEqual(['loginButton', 'forgotPassword']);
  });
});

test.describe('or strategy', () => {
  test('matches elements satisfying either locator', () => {
    const results = queryAll(sampleTree, {
      kind: 'or',
      left: { kind: 'type', value: 'TextField' },
      right: { kind: 'type', value: 'SecureTextField' },
    });
    expect(results.map((n) => n.identifier)).toEqual(['emailField', 'passwordField']);
  });

  test('deduplicates elements matched by both locators', () => {
    const results = queryAll(sampleTree, {
      kind: 'or',
      left: { kind: 'role', value: 'button' },
      right: { kind: 'label', value: 'Sign In' },
    });
    // loginButton matches both sides but appears once, in document order
    expect(results.map((n) => n.identifier)).toEqual(['loginButton', 'forgotPassword']);
  });
});

test.describe('filter strategy', () => {
  test('hasText keeps elements whose own text matches', () => {
    const results = queryAll(sampleTree, {
      kind: 'filter',
      parent: { kind: 'type', value: 'Button' },
      hasText: 'Forgot',
    });
    expect(results).toHaveLength(1);
    expect(results[0].identifier).toBe('forgotPassword');
  });

  test('hasText keeps elements whose descendant text matches', () => {
    const results = queryAll(sampleTree, {
      kind: 'filter',
      parent: { kind: 'type', value: 'NavigationBar' },
      hasText: 'Login',
    });
    expect(results).toHaveLength(1);
    expect(results[0].type).toBe('NavigationBar');
  });

  test('hasNotText drops elements containing the text', () => {
    const results = queryAll(sampleTree, {
      kind: 'filter',
      parent: { kind: 'role', value: 'button' },
      hasNotText: 'Forgot',
    });
    expect(results).toHaveLength(1);
    expect(results[0].identifier).toBe('loginButton');
  });

  test('has keeps elements with a matching descendant', () => {
    const results = queryAll(sampleTree, {
      kind: 'filter',
      parent: { kind: 'type', value: 'NavigationBar' },
      has: { kind: 'type', value: 'StaticText' },
    });
    expect(results).toHaveLength(1);
    expect(results[0].type).toBe('NavigationBar');
  });

  test('hasNot drops elements with a matching descendant', () => {
    const results = queryAll(sampleTree, {
      kind: 'filter',
      parent: { kind: 'type', value: 'NavigationBar' },
      hasNot: { kind: 'type', value: 'StaticText' },
    });
    expect(results).toHaveLength(0);
  });
});

test.describe('filter strategy on flat hierarchy (bounds-based)', () => {
  const flatList: ViewNode[] = [
    node({ type: 'Cell', label: 'Row 1', bounds: { x: 0, y: 0, width: 400, height: 100 } }),
    node({ type: 'StaticText', label: 'Title 1', text: 'Title 1', bounds: { x: 10, y: 10, width: 200, height: 30 } }),
    node({ type: 'Button', label: 'Delete', identifier: 'delete1', bounds: { x: 300, y: 10, width: 80, height: 30 } }),
    node({ type: 'Cell', label: 'Row 2', bounds: { x: 0, y: 100, width: 400, height: 100 } }),
    node({ type: 'StaticText', label: 'Title 2', text: 'Title 2', bounds: { x: 10, y: 110, width: 200, height: 30 } }),
  ];

  test('has uses bounds containment when there are no tree children', () => {
    const results = queryAll(flatList, {
      kind: 'filter',
      parent: { kind: 'type', value: 'Cell' },
      has: { kind: 'role', value: 'button' },
    });
    expect(results).toHaveLength(1);
    expect(results[0].label).toBe('Row 1');
  });

  test('hasText uses bounds containment when there are no tree children', () => {
    const results = queryAll(flatList, {
      kind: 'filter',
      parent: { kind: 'type', value: 'Cell' },
      hasText: 'Title 2',
    });
    expect(results).toHaveLength(1);
    expect(results[0].label).toBe('Row 2');
  });
});

test.describe('Jetpack Compose role mapping', () => {
  // Compose reports Button { Text("New Order") } as a clickable View with the caption on a child
  const composeTree: ViewNode[] = [
    node({
      type: 'android.view.View',
      raw: { clickable: true },
      children: [node({ type: 'android.widget.TextView', text: 'New Order' })],
    }),
    node({
      type: 'android.view.View',
      raw: { clickable: true },
      children: [node({ type: 'android.view.View', label: 'Account' })],
    }),
    node({
      type: 'android.view.View',
      children: [node({ type: 'android.widget.TextView', text: 'Welcome to Milliways' })],
    }),
  ];

  test('a clickable View matches the button role', () => {
    const results = queryAll(composeTree, { kind: 'role', value: 'button' });
    expect(results).toHaveLength(2);
  });

  test('a View that is not clickable does not match the button role', () => {
    const results = queryAll(composeTree, { kind: 'role', value: 'button', name: 'Welcome to Milliways' });
    expect(results).toHaveLength(0);
  });

  test('a button is named by the text of its children', () => {
    const results = queryAll(composeTree, { kind: 'role', value: 'button', name: 'New Order' });
    expect(results).toHaveLength(1);
    expect(results[0]).toBe(composeTree[0]);
  });

  test('a button is named by the label of its children', () => {
    const results = queryAll(composeTree, { kind: 'role', value: 'button', name: 'Account' });
    expect(results).toHaveLength(1);
    expect(results[0]).toBe(composeTree[1]);
  });

  test('a list is not named by the text of its children', () => {
    const list = node({
      type: 'android.widget.ListView',
      children: [node({ type: 'android.widget.TextView', text: 'Coffee' })],
    });
    expect(queryAll([list], { kind: 'role', value: 'list', name: 'Coffee' })).toHaveLength(0);
  });

  test('a list is still named by its own label', () => {
    const list = node({
      type: 'android.widget.ListView',
      label: 'Menu',
      children: [node({ type: 'android.widget.TextView', text: 'Coffee' })],
    });
    expect(queryAll([list], { kind: 'role', value: 'list', name: 'Menu' })).toEqual([list]);
  });

  test('a button name regex matches the text of its children', () => {
    const results = queryAll(composeTree, { kind: 'role', value: 'button', name: /order/i });
    expect(results).toHaveLength(1);
  });
});

test.describe('Jetpack Compose text field labels', () => {
  // Compose reports a TextField's floating label as a child of the EditText
  const composeForm: ViewNode[] = [
    node({
      type: 'android.widget.EditText',
      text: 'Glorpax',
      children: [node({ type: 'android.widget.TextView', text: 'Display name' })],
    }),
    node({
      type: 'android.widget.EditText',
      text: '',
      children: [node({ type: 'android.widget.TextView', text: 'Phone' })],
    }),
    node({
      type: 'android.view.View',
      children: [node({ type: 'android.widget.TextView', text: 'Profile' })],
    }),
  ];

  test('getByLabel finds a text field by its floating label', () => {
    const results = queryAll(composeForm, { kind: 'label', value: 'Display name' });
    expect(results).toHaveLength(1);
    expect(results[0]).toBe(composeForm[0]);
  });

  test('getByLabel with exact: false finds a text field by part of its floating label', () => {
    const results = queryAll(composeForm, { kind: 'label', value: 'display', exact: false });
    expect(results).toHaveLength(1);
    expect(results[0]).toBe(composeForm[0]);
  });

  test('a floating label does not label a node that is not a text field', () => {
    const results = queryAll(composeForm, { kind: 'label', value: 'Profile' });
    expect(results).toHaveLength(0);
  });

  test('an empty text field is named by its floating label', () => {
    const results = queryAll(composeForm, { kind: 'role', value: 'textfield', name: 'Phone' });
    expect(results).toHaveLength(1);
    expect(results[0]).toBe(composeForm[1]);
  });
});

test.describe('Jetpack Compose alert role', () => {
  const dialogPane = node({ type: 'android.view.View', raw: { paneTitle: 'Dialog' } });
  const bottomSheetPane = node({ type: 'android.view.View', raw: { paneTitle: 'Bottom Sheet' } });

  test('a Material3 dialog pane matches the alert role', () => {
    expect(queryAll([dialogPane, bottomSheetPane], { kind: 'role', value: 'alert' })).toEqual([dialogPane]);
  });
});
