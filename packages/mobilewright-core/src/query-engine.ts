import type { Bounds, ViewNode } from '@mobilewright/protocol';

export type LocatorStrategy =
  | { kind: 'root' }
  | { kind: 'label'; value: string; exact?: boolean }
  | { kind: 'testId'; value: string }
  | { kind: 'text'; value: string | RegExp; exact?: boolean }
  | { kind: 'type'; value: string }
  | { kind: 'role'; value: string; name?: string | RegExp }
  | { kind: 'placeholder'; value: string; exact?: boolean }
  | { kind: 'webview'; testId?: string }
  | { kind: 'chain'; parent: LocatorStrategy; child: LocatorStrategy }
  | { kind: 'nth'; parent: LocatorStrategy; index: number }
  | {
    kind: 'filter';
    parent: LocatorStrategy;
    hasText?: string | RegExp;
    hasNotText?: string | RegExp;
    has?: LocatorStrategy;
    hasNot?: LocatorStrategy;
  }
  | { kind: 'and'; left: LocatorStrategy; right: LocatorStrategy }
  | { kind: 'or'; left: LocatorStrategy; right: LocatorStrategy };

/**
 * Query all ViewNodes in a tree that match a locator strategy.
 * Returns matching nodes in document order.
 */
export function queryAll(
  roots: ViewNode[],
  strategy: LocatorStrategy,
): ViewNode[] {
  if (strategy.kind === 'nth') {
    const all = queryAll(roots, strategy.parent);
    const index = strategy.index < 0 ? all.length + strategy.index : strategy.index;
    const node = all[index];
    return node ? [node] : [];
  }

  if (strategy.kind === 'and') {
    const elementOf = mapToElements(roots);
    const right = new Set(queryAll(roots, strategy.right).map((node) => elementOf.get(node)));
    return queryAll(roots, strategy.left).filter((node) => right.has(elementOf.get(node)));
  }

  if (strategy.kind === 'or') {
    const matched = new Set([
      ...queryAll(roots, strategy.left),
      ...queryAll(roots, strategy.right),
    ]);
    // Return in document order, with each element once: the map lists a view before its nested copies
    const results = new Map<ViewNode, ViewNode>();
    for (const [node, element] of mapToElements(roots)) {
      if (matched.has(node) && !results.has(element)) {
        results.set(element, node);
      }
    }
    return [...results.values()];
  }

  if (strategy.kind === 'filter') {
    const candidates = queryAll(roots, strategy.parent);
    return candidates.filter((node) => matchesFilter(node, roots, strategy));
  }

  if (strategy.kind === 'chain') {
    // Root parent means "search the whole tree" — skip chaining
    if (strategy.parent.kind === 'root') {
      return queryAll(roots, strategy.child);
    }
    const parents = queryAll(roots, strategy.parent);
    const results: ViewNode[] = [];
    for (const parent of parents) {
      // Try tree-based first (works when hierarchy has real children)
      const treeResults = queryAll(parent.children, strategy.child);
      if (treeResults.length > 0) {
        results.push(...treeResults);
        continue;
      }
      // Bounds fallback: find nodes contained within parent's bounds (flat lists)
      const contained = flattenNodes(roots).filter(
        (n) => n !== parent && isContainedWithin(n.bounds, parent.bounds),
      );
      results.push(...queryAll(contained, strategy.child));
    }
    return results;
  }

  const results: ViewNode[] = [];
  // A chain's bounds fallback passes nodes together with their ancestors, so the walk can reach
  // a node twice; count each one once, together with its nested copies.
  const counted = new Set<ViewNode>();
  walkTree(roots, (node) => {
    if (counted.has(node) || !matchesStrategy(node, strategy)) {
      return;
    }
    results.push(node);
    markCounted(node, counted);
  });
  return results;
}

function markCounted(node: ViewNode, counted: Set<ViewNode>): void {
  counted.add(node);
  for (const child of node.children) {
    if (isNestedCopy(child, node)) {
      markCounted(child, counted);
    }
  }
}

/**
 * Maps every node, in document order, to the node that stands for its element: a nested copy to
 * the outermost view it copies, any other node to itself. One side of and() / or() can find the
 * view while the other, a chain from that view, finds the copy.
 */
function mapToElements(roots: ViewNode[]): Map<ViewNode, ViewNode> {
  const elementOf = new Map<ViewNode, ViewNode>();
  const visit = (node: ViewNode, element: ViewNode): void => {
    // A chain's bounds fallback also lists descendants as roots; keep what their ancestor gave them
    if (elementOf.has(node)) {
      return;
    }
    elementOf.set(node, element);
    for (const child of node.children) {
      visit(child, isNestedCopy(child, node) ? element : child);
    }
  };
  for (const root of roots) {
    visit(root, root);
  }
  return elementOf;
}

/**
 * iOS's snapshot can list one element twice, as seen with React Native views: the element, and
 * a child with the same type, label and bounds that repeats its identifier or has none. A child
 * with neither a label nor an identifier is a plain wrapper and stays apart.
 */
function isNestedCopy(child: ViewNode, parent: ViewNode): boolean {
  const sameElement = child.identifier === undefined
    ? child.label !== undefined
    : child.identifier === parent.identifier;
  return (
    sameElement &&
    (child.key === undefined || child.key === parent.key) &&
    (child.resourceId === undefined || child.resourceId === parent.resourceId) &&
    child.type === parent.type &&
    child.label === parent.label &&
    child.text === parent.text &&
    child.value === parent.value &&
    child.bounds.x === parent.bounds.x &&
    child.bounds.y === parent.bounds.y &&
    child.bounds.width === parent.bounds.width &&
    child.bounds.height === parent.bounds.height
  );
}

function walkTree(
  nodes: ViewNode[],
  visitor: (node: ViewNode) => void,
): void {
  for (const node of nodes) {
    visitor(node);
    walkTree(node.children, visitor);
  }
}

export const WEBVIEW_TYPES = new Set([
  'WKWebView',
  'WebView', // mobilecli iOS dump strips the XCUIElementType prefix
  'XCUIElementTypeWebView',
  'android.webkit.WebView',
  'RCTWebView',
  'RNCWebView',
]);

function matchesStrategy(
  node: ViewNode,
  strategy: LocatorStrategy,
): boolean {
  switch (strategy.kind) {
    case 'root':
      return true;

    case 'label': {
      const label = labelOf(node);
      if (!label) return false;
      return strategy.exact === false
        ? label.toLowerCase().includes(strategy.value.toLowerCase())
        : label === strategy.value;
    }

    case 'testId':
      if (node.key === strategy.value) {
        return true;
      }
      if (node.identifier === strategy.value) {
        return true;
      }
      if (node.resourceId && node.resourceId === strategy.value) {
        return true;
      }
      // Android reports "<package>:id/<name>"; let getByTestId('<name>') match it.
      if (node.identifier?.endsWith(`:id/${strategy.value}`)) {
        return true;
      }
      return false;

    case 'text': {
      const nodeText = node.text ?? node.label ?? node.value ?? '';
      if (strategy.value instanceof RegExp) {
        return strategy.value.test(nodeText);
      }
      return strategy.exact === false
        ? nodeText.toLowerCase().includes(strategy.value.toLowerCase())
        : nodeText === strategy.value;
    }

    case 'type':
      return (
        node.type.toLowerCase() === strategy.value.toLowerCase()
      );

    case 'role':
      if (!matchesRole(node, strategy.value)) return false;
      if (strategy.name !== undefined) {
        // Accessible-name order (label before text) is intentionally the reverse of
        // the `text` locator above: an explicit label/accessibilityLabel outranks
        // displayed text, mirroring ARIA accessible-name computation.
        const nodeLabel = NAME_FROM_CONTENT_ROLES.has(strategy.value.toLowerCase())
          ? accessibleName(node)
          : labelOf(node) ?? node.text ?? '';
        if (strategy.name instanceof RegExp) {
          return strategy.name.test(nodeLabel);
        }
        return nodeLabel === strategy.name;
      }
      return true;

    case 'placeholder':
      if (!node.placeholder) return false;
      return strategy.exact === false
        ? node.placeholder.toLowerCase().includes(strategy.value.toLowerCase())
        : node.placeholder === strategy.value;

    case 'webview':
      if (!WEBVIEW_TYPES.has(node.type)) {
        return false;
      }
      if (strategy.testId !== undefined) {
        return node.identifier === strategy.testId || node.resourceId === strategy.testId;
      }
      return true;

    case 'chain':
    case 'filter':
    case 'and':
    case 'or':
      // Handled above in queryAll
      return false;

    default:
      throw new Error(`Unknown strategy kind: ${(strategy as any).kind}`);
  }
}

export const ROLE_TYPE_MAP = {
  button: ['button', 'imagebutton', 'floatingactionbutton', 'materialbutton', 'appcompatbutton'],
  textfield: ['textfield', 'securetextfield', 'searchfield', 'edittext', 'appcompatedittext', 'textinputedittext', 'reactedittext'],
  text: ['statictext', 'textview', 'appcompattextview', 'materialtextview', 'text', 'reacttextview'],
  image: ['image', 'imageview', 'appcompatimageview', 'shapeableimageview', 'reactimageview'],
  switch: ['switch', 'toggle', 'togglebutton'],
  checkbox: ['checkbox'],
  radio: ['radio', 'radiobutton', 'appcompatradiobutton'],
  slider: ['slider', 'seekbar'],
  progressbar: ['progressindicator', 'activityindicator', 'progressbar'],
  alert: ['alert', 'sheet'],
  combobox: ['picker', 'pickerwheel', 'spinner', 'appcompatspinner'],
  list: ['table', 'collectionview', 'listview', 'recyclerview', 'scrollview', 'reactscrollview'],
  listitem: ['cell', 'linearlayout', 'relativelayout', 'other'],
  tab: ['tab', 'tabbar'],
  link: ['link'],
  header: ['navigationbar', 'toolbar', 'header'],
} as const satisfies Record<string, readonly string[]>;

/**
 * Semantic UI roles understood by mobilewright. Inspired by ARIA but adapted
 * for native iOS / Android / RN widget vocabularies — not a 1:1 subset of W3C
 * ARIA (e.g. mobilewright uses `textfield`, not ARIA's `textbox`).
 */
export type Role = keyof typeof ROLE_TYPE_MAP;

/**
 * Reduce a raw native type to the bare name ROLE_TYPE_MAP is keyed on, so a single
 * getByRole works across platforms. mobilecli reports types verbatim: Android keeps
 * the full package path ("android.widget.EditText") and iOS may keep the
 * "XCUIElementType" prefix ("XCUIElementTypeTextField"). getByType still matches the
 * raw type — only role resolution normalizes.
 */
export function bareTypeName(type: string): string {
  const lower = type.toLowerCase();
  const afterPackage = lower.includes('.') ? lower.slice(lower.lastIndexOf('.') + 1) : lower;
  return afterPackage.startsWith('xcuielementtype')
    ? afterPackage.slice('xcuielementtype'.length)
    : afterPackage;
}

/** Roles that ARIA lets take their name from their content; a list or a text field never does. */
const NAME_FROM_CONTENT_ROLES = new Set(['button', 'link', 'tab', 'header', 'switch', 'checkbox', 'radio']);

/**
 * The name a name-from-content role matches against: the node's own label, then its own text,
 * then the text of its descendants. The last step mirrors ARIA's name-from-content,
 * and covers Jetpack Compose buttons, which keep their caption on a child node.
 */
export function accessibleName(node: ViewNode): string {
  const ownName = node.label || node.text;
  if (ownName) {
    return ownName;
  }
  return node.children
    .map(accessibleName)
    .filter((name) => name !== '')
    .join(' ');
}

/**
 * A node's label. A text field without one is labelled by its children, which is
 * where a Jetpack Compose TextField keeps its floating label.
 */
export function labelOf(node: ViewNode): string | undefined {
  if (node.label || !matchesRole(node, 'textfield')) {
    return node.label;
  }
  return node.children.map(accessibleName).filter((name) => name !== '').join(' ') || undefined;
}

/** mobilecli reports clickable as a boolean, Appium-style drivers as a string. */
export function isClickable(node: ViewNode): boolean {
  return node.raw?.['clickable'] === true || node.raw?.['clickable'] === 'true';
}

/**
 * Material3 marks an AlertDialog's container with the pane title "Dialog"; it is the only
 * sign of a Compose dialog, which has none of android.app.AlertDialog's ids.
 */
export function isComposeDialogPane(node: ViewNode): boolean {
  // ponytail: Material3's English string, so other locales go undetected; match the localized
  // m3c_dialog string if that matters
  return node.raw?.['paneTitle'] === 'Dialog';
}

export function matchesRole(node: ViewNode, role: string): boolean {
  const normalizedType = bareTypeName(node.type);
  // ROLE_TYPE_MAP is `as const`, so its keys are a closed union; widen for the
  // arbitrary caller-supplied role, and keep `| undefined` explicit because
  // noUncheckedIndexedAccess is off.
  const roleTypes: readonly string[] | undefined = (ROLE_TYPE_MAP as Record<string, readonly string[]>)[role.toLowerCase()];

  // React Native's ReactViewGroup is used for everything — only treat it as a
  // button when the element is explicitly marked clickable or accessible.
  if (normalizedType === 'reactviewgroup') {
    if (role.toLowerCase() === 'button') {
      return node.raw?.['clickable'] === 'true' || node.raw?.['accessible'] === 'true';
    }
    return false;
  }

  if (role.toLowerCase() === 'alert' && isComposeDialogPane(node)) {
    return true;
  }

  // Jetpack Compose only reports android.widget.Button for a button without
  // children, so a Button { Text(...) } shows up as a clickable plain View.
  if (normalizedType === 'view' && role.toLowerCase() === 'button') {
    return isClickable(node);
  }

  if (roleTypes) {
    return roleTypes.includes(normalizedType);
  }
  // Fallback: direct type match
  return normalizedType === role.toLowerCase();
}

type FilterStrategy = Extract<LocatorStrategy, { kind: 'filter' }>;

/** Decide whether a candidate node passes a filter strategy's conditions. */
function matchesFilter(
  node: ViewNode,
  roots: ViewNode[],
  strategy: FilterStrategy,
): boolean {
  if (strategy.hasText !== undefined && !subtreeContainsText(node, roots, strategy.hasText)) {
    return false;
  }
  if (strategy.hasNotText !== undefined && subtreeContainsText(node, roots, strategy.hasNotText)) {
    return false;
  }
  if (strategy.has !== undefined && !subtreeContainsMatch(node, roots, strategy.has)) {
    return false;
  }
  if (strategy.hasNot !== undefined && subtreeContainsMatch(node, roots, strategy.hasNot)) {
    return false;
  }
  return true;
}

/** The nodes that count as "inside" a candidate: tree descendants, or — for flat
 *  hierarchies with no children — nodes contained within the candidate's bounds. */
function descendantsOf(node: ViewNode, roots: ViewNode[]): ViewNode[] {
  if (node.children.length > 0) {
    return flattenNodes(node.children);
  }
  return flattenNodes(roots).filter(
    (n) => n !== node && isContainedWithin(n.bounds, node.bounds),
  );
}

/** True if the candidate or any of its descendants contains the given text. */
function subtreeContainsText(
  node: ViewNode,
  roots: ViewNode[],
  value: string | RegExp,
): boolean {
  const candidates = [node, ...descendantsOf(node, roots)];
  return candidates.some((n) => {
    const text = n.text ?? n.label ?? n.value ?? '';
    if (value instanceof RegExp) {
      return value.test(text);
    }
    return text.toLowerCase().includes(value.toLowerCase());
  });
}

/** True if a descendant of the candidate matches the inner strategy. Mirrors the
 *  chain query's tree-first, bounds-fallback resolution. */
function subtreeContainsMatch(
  node: ViewNode,
  roots: ViewNode[],
  childStrategy: LocatorStrategy,
): boolean {
  const treeResults = queryAll(node.children, childStrategy);
  if (treeResults.length > 0) {
    return true;
  }
  const contained = flattenNodes(roots).filter(
    (n) => n !== node && isContainedWithin(n.bounds, node.bounds),
  );
  return queryAll(contained, childStrategy).length > 0;
}

/** Flatten a ViewNode tree into a single array. */
function flattenNodes(roots: ViewNode[]): ViewNode[] {
  const result: ViewNode[] = [];
  walkTree(roots, (node) => result.push(node));
  return result;
}

/** Check if inner bounds are fully contained within outer bounds. */
function isContainedWithin(inner: Bounds, outer: Bounds): boolean {
  return (
    inner.x >= outer.x &&
    inner.y >= outer.y &&
    inner.x + inner.width <= outer.x + outer.width &&
    inner.y + inner.height <= outer.y + outer.height
  );
}
