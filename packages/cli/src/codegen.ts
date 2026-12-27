import type { ViewNode } from '@mobilewright/protocol';
import type { LocatorStrategy } from '@mobilewright/core';
import { ROLE_TYPE_MAP, bareTypeName, queryAll } from '@mobilewright/core';

const ROLES_WITH_NAME = new Set(['button', 'textfield', 'switch', 'checkbox', 'radio', 'slider', 'tab', 'link']);

function q(value: string | RegExp): string {
  if (value instanceof RegExp) {
    return value.toString();
  }
  const escaped = value
    .replace(/\\/g, '\\\\')
    .replace(/'/g, '\\\'')
    .replace(/\n/g, '\\n')
    .replace(/\r/g, '\\r')
    .replace(/[\u0000-\u001f\u2028\u2029]/g, (c) => `\\u${c.charCodeAt(0).toString(16).padStart(4, '0')}`);
  return `'${escaped}'`;
}

function roleOf(node: ViewNode): string | undefined {
  const bare = bareTypeName(node.type);
  for (const [role, types] of Object.entries(ROLE_TYPE_MAP)) {
    if ((types as readonly string[]).includes(bare)) {
      return role;
    }
  }
  return undefined;
}

/**
 * The locator a test would use for this node, most specific first.
 * ponytail: uniqueness is not checked, except for text fields (see textFieldLocator); the agent
 * sees the snapshot and can refine.
 * `roots` is the tree the node is in, needed to tell apart text fields that share a locator.
 */
export function locatorForNode(node: ViewNode, roots: ViewNode[] = [node]): string {
  if (node.key) { return `screen.getByTestId(${q(node.key)})`; }
  if (node.identifier) { return `screen.getByTestId(${q(node.identifier)})`; }
  const role = roleOf(node);
  if (role && ROLES_WITH_NAME.has(role) && node.label) { return `screen.getByRole(${q(role)}, { name: ${q(node.label)} })`; }
  if (node.label) { return `screen.getByLabel(${q(node.label)})`; }
  if (role === 'textfield') { return textFieldLocator(node, roots); }
  if (node.text) { return `screen.getByText(${q(node.text)})`; }
  if (node.placeholder) { return `screen.getByPlaceholder(${q(node.placeholder)})`; }
  return `screen.getByType(${q(node.type)})`;
}

/**
 * A text field without a test ID or label: by its placeholder, else by its role alone. What it
 * contains changes when someone types in it, so that never locates it. Fields are then easily
 * alike, so when several match, .nth() says which one this is.
 */
function textFieldLocator(node: ViewNode, roots: ViewNode[]): string {
  const strategy: LocatorStrategy = node.placeholder
    ? { kind: 'placeholder', value: node.placeholder }
    : { kind: 'role', value: 'textfield' };
  const code = node.placeholder ? `screen.getByPlaceholder(${q(node.placeholder)})` : 'screen.getByRole(\'textfield\')';
  const matches = queryAll(roots, strategy);
  return matches.length > 1 ? `${code}.nth(${matches.indexOf(node)})` : code;
}

function exactArg(exact: boolean | undefined): string {
  return exact ? ', { exact: true }' : '';
}

/** Render a LocatorStrategy (from find/expect flags) as chained test code. */
export function locatorForStrategy(strategy: LocatorStrategy): string {
  switch (strategy.kind) {
    case 'root': return 'screen';
    case 'text': return `screen.getByText(${q(strategy.value)}${exactArg(strategy.exact)})`;
    case 'label': return `screen.getByLabel(${q(strategy.value)}${exactArg(strategy.exact)})`;
    case 'placeholder': return `screen.getByPlaceholder(${q(strategy.value)}${exactArg(strategy.exact)})`;
    case 'testId': return `screen.getByTestId(${q(strategy.value)})`;
    case 'type': return `screen.getByType(${q(strategy.value)})`;
    case 'role': return strategy.name === undefined
      ? `screen.getByRole(${q(strategy.value)})`
      : `screen.getByRole(${q(strategy.value)}, { name: ${q(strategy.name)} })`;
    case 'and': return `${locatorForStrategy(strategy.left)}.and(${locatorForStrategy(strategy.right)})`;
    case 'or': return `${locatorForStrategy(strategy.left)}.or(${locatorForStrategy(strategy.right)})`;
    case 'nth': {
      const parent = locatorForStrategy(strategy.parent);
      if (strategy.index === 0) { return `${parent}.first()`; }
      if (strategy.index === -1) { return `${parent}.last()`; }
      return `${parent}.nth(${strategy.index})`;
    }
    case 'filter': {
      const parts: string[] = [];
      if (strategy.hasText !== undefined) { parts.push(`hasText: ${q(strategy.hasText)}`); }
      if (strategy.hasNotText !== undefined) { parts.push(`hasNotText: ${q(strategy.hasNotText)}`); }
      return `${locatorForStrategy(strategy.parent)}.filter({ ${parts.join(', ')} })`;
    }
    default: return 'screen';
  }
}

export function quote(value: string): string {
  return q(value);
}
