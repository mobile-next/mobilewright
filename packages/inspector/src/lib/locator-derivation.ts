// Derives the best mobilewright locator for every node in a ViewNode tree.
// Priority: Test ID > Role > Label > Text. Mirrors @mobilewright/core query-engine.ts,
// and reuses its ROLE_TYPE_MAP so role derivation cannot drift from role matching.

import type { ViewNode } from '@mobilewright/protocol';
import { ROLE_TYPE_MAP, bareTypeName, labelOf, queryAll } from '@mobilewright/core';

// core declares ROLE_TYPE_MAP `as const`, so each value is a readonly tuple of
// string literals. Widen to plain strings once, here, so membership can be tested
// against an arbitrary node type.
const ROLE_TYPES: [string, readonly string[]][] = Object.entries(ROLE_TYPE_MAP);

// Types that ROLE_TYPE_MAP matches on purpose but that must not be *suggested*:
// iOS reports generic containers as "other", so deriving getByRole('listitem')
// from one would hand the user a locator matching much of the tree.
const TYPES_TOO_GENERIC_TO_SUGGEST = new Set(['other']);

/** Discriminated union of the locator strategies the Inspector suggests. */
export type Locator =
  | { kind: 'testId'; value: string }
  | { kind: 'role';   value: string; name: string | undefined }
  | { kind: 'label';  value: string }
  | { kind: 'placeholder'; value: string }
  | { kind: 'text';   value: string };

export interface ElementEntry {
  node: ViewNode;
  locator: Locator | null;
  locators: Locator[];
  /** Nesting level in the view tree; roots are 0. With the depth-first order this rebuilds the tree. */
  depth: number;
}

/** Whether text can be typed into the node: the same types getByRole('textfield') matches. */
export function isEditable(node: ViewNode): boolean {
  return (ROLE_TYPE_MAP.textfield as readonly string[]).includes(bareTypeName(node.type ?? ''));
}

/** Map node.type to a mobilewright role string. Returns null for unmapped types. */
function deriveRole(node: ViewNode): string | null {
  // Same normalization core applies before matching: strips the Android package
  // path ("android.widget.EditText") and the iOS "XCUIElementType" prefix.
  const type = bareTypeName(node.type ?? '');

  if (type === 'reactviewgroup') {
    const isClickable = node.raw?.['clickable'] === 'true' || node.raw?.['accessible'] === 'true';
    return isClickable ? 'button' : null;
  }

  if (TYPES_TOO_GENERIC_TO_SUGGEST.has(type)) {
    return null;
  }

  for (const [role, types] of ROLE_TYPES) {
    if (types.includes(type)) {
      return role;
    }
  }
  return null;
}

/**
 * Derive all matching mobilewright locators for a single ViewNode.
 * Returns array ordered by priority: testId > role > label > text.
 * Empty array when no supported locator field is present.
 */
export function deriveLocators(node: ViewNode): Locator[] {
  const testId = node.key || node.identifier || node.resourceId;
  const testIdLocators: Locator[] = testId ? [{ kind: 'testId', value: testId }] : [];

  if (isEditable(node)) {
    return [...testIdLocators, ...deriveTextFieldLocators(node)];
  }

  const locators = testIdLocators;
  const role = deriveRole(node);
  if (role) {
    const name = node.label || node.text || undefined;
    locators.push({ kind: 'role', value: role, name });
  }

  if (node.label) locators.push({ kind: 'label', value: node.label });

  const text = node.text ?? (node.value != null ? String(node.value) : undefined);
  if (text) locators.push({ kind: 'text', value: text });

  return locators;
}

/**
 * Locators for a text field, after its test ID. What the field contains (its text and value)
 * changes as soon as someone types, so it never names the field and is never offered as a text
 * locator. Priority: role named by the label > label > placeholder > role alone.
 */
function deriveTextFieldLocators(node: ViewNode): Locator[] {
  // The label the query engine matches a text field's name against, so the two cannot drift;
  // it covers a Jetpack Compose field, whose floating label is a child node.
  const name = labelOf(node) || undefined;
  const placeholder: Locator[] = node.placeholder ? [{ kind: 'placeholder', value: node.placeholder }] : [];
  // Without a label the role is not named, and so matches every text field: .nth() tells them apart.
  const labelled: Locator[] = [{ kind: 'role', value: 'textfield', name }];
  if (node.label) {
    labelled.push({ kind: 'label', value: node.label });
  }
  // iOS can report the placeholder as the label too; the placeholder is then the surer of the two.
  const isPlaceholderFirst = name === undefined || name === node.placeholder;
  return isPlaceholderFirst ? [...placeholder, ...labelled] : [...labelled, ...placeholder];
}

/** Keep single-locator derive for backward compat — returns highest priority match or null. */
export function deriveLocator(node: ViewNode): Locator | null {
  return deriveLocators(node)[0] ?? null;
}

type RoleLocator = Extract<Locator, { kind: 'role' }>;

function roleKey(role: RoleLocator): string {
  return `${role.value}:${role.name ?? ''}`;
}

function roleLocatorOf(locators: Locator[]): RoleLocator | undefined {
  return locators.find((l): l is RoleLocator => l.kind === 'role');
}

/**
 * When several elements share a test ID, getByTestId cannot tell them apart.
 * If every element of such a group has a role locator that matches nothing else
 * in the tree, promote role to the primary locator for the whole group.
 */
function preferUniqueRolesOverDuplicateTestIds(entries: ElementEntry[]): ElementEntry[] {
  const testIdCounts = new Map<string, number>();
  const roleCounts = new Map<string, number>();
  const groupCanUseRoles = new Map<string, boolean>();

  for (const { locator, locators } of entries) {
    if (locator?.kind === 'testId') {
      testIdCounts.set(locator.value, (testIdCounts.get(locator.value) ?? 0) + 1);
    }
    const role = roleLocatorOf(locators);
    if (role) {
      roleCounts.set(roleKey(role), (roleCounts.get(roleKey(role)) ?? 0) + 1);
    }
  }

  for (const { locator, locators } of entries) {
    if (locator?.kind !== 'testId') {
      continue;
    }
    const role = roleLocatorOf(locators);
    // A text field without a name is located by its role alone, which matches every text field,
    // named or not; counting role keys cannot tell that it is unique.
    const isBareTextField = role?.value === 'textfield' && role.name === undefined;
    const hasUniqueRole = role !== undefined && !isBareTextField && roleCounts.get(roleKey(role)) === 1;
    groupCanUseRoles.set(locator.value, (groupCanUseRoles.get(locator.value) ?? true) && hasUniqueRole);
  }

  return entries.map(entry => {
    const { locator, locators } = entry;
    const role = roleLocatorOf(locators);
    const isDuplicateTestId = locator?.kind === 'testId' && (testIdCounts.get(locator.value) ?? 0) > 1;
    if (!isDuplicateTestId || !role || !groupCanUseRoles.get(locator.value)) {
      return entry;
    }
    return { ...entry, locator: role, locators: [role, ...locators.filter(l => l !== role)] };
  });
}

/**
 * Flatten a ViewNode tree depth-first and annotate each node with its locators.
 * Nodes with no locatable field are included with locators: [].
 */
export function deriveElementList(roots: ViewNode[]): ElementEntry[] {
  const result: ElementEntry[] = [];

  function walk(nodes: ViewNode[], depth: number): void {
    for (const node of nodes) {
      const nodeLocators = deriveLocators(node);
      result.push({ node, locator: nodeLocators[0] ?? null, locators: nodeLocators, depth });
      if (node.children?.length) {
        walk(node.children, depth + 1);
      }
    }
  }

  walk(roots, 0);
  return preferUniqueRolesOverDuplicateTestIds(result);
}

/** Where a node sits among every node its locator matches. */
export interface MatchPosition {
  index: number;
  count: number;
}

/**
 * Position of `node` among all matches of `locator`, computed with core's own query
 * engine, so `index` is exactly what `.nth(index)` resolves to when the test runs.
 * Returns null when the locator does not match the node at all.
 * ponytail: one full-tree query per element, O(n²) per refresh; index the tree if screens get huge.
 */
export function locatorMatchPosition(roots: ViewNode[], node: ViewNode, locator: Locator): MatchPosition | null {
  const matches = queryAll(roots, locator);
  const index = matches.indexOf(node);
  if (index === -1) {
    return null;
  }
  return { index, count: matches.length };
}
