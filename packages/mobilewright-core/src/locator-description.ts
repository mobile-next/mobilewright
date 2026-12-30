import type { LocatorStrategy } from './query-engine.js';

// A locator as the test wrote it, e.g. getByRole('button', { name: 'OK' }).first().
// Built from the strategy alone: it says what was asked for, not what was found on screen.
export function describeStrategy(strategy: LocatorStrategy): string {
  switch (strategy.kind) {
    case 'root':
      return '';
    case 'label':
      return `getByLabel(${quoted(strategy.value)}${exactOption(strategy.exact)})`;
    case 'testId':
      return `getByTestId(${quoted(strategy.value)})`;
    case 'text':
      return `getByText(${quoted(strategy.value)}${exactOption(strategy.exact)})`;
    case 'type':
      return `getByType(${quoted(strategy.value)})`;
    case 'role':
      return strategy.name === undefined
        ? `getByRole(${quoted(strategy.value)})`
        : `getByRole(${quoted(strategy.value)}, { name: ${quoted(strategy.name)} })`;
    case 'placeholder':
      return `getByPlaceholder(${quoted(strategy.value)}${exactOption(strategy.exact)})`;
    case 'webview':
      return strategy.testId === undefined ? 'getByWebView()' : `getByWebView({ testId: ${quoted(strategy.testId)} })`;
    case 'chain':
      return chained(strategy.parent, describeStrategy(strategy.child));
    case 'nth':
      return chained(strategy.parent, nthCall(strategy.index));
    case 'filter':
      return chained(strategy.parent, `filter(${filterOptions(strategy)})`);
    case 'and':
      return chained(strategy.left, `and(${describeStrategy(strategy.right)})`);
    case 'or':
      return chained(strategy.left, `or(${describeStrategy(strategy.right)})`);
  }
}

// The root locator is the screen itself and has no text of its own.
function chained(parent: LocatorStrategy, call: string): string {
  const parentText = describeStrategy(parent);
  return parentText === '' ? call : `${parentText}.${call}`;
}

function nthCall(index: number): string {
  if (index === 0) {
    return 'first()';
  }
  if (index === -1) {
    return 'last()';
  }
  return `nth(${index})`;
}

function filterOptions(strategy: Extract<LocatorStrategy, { kind: 'filter' }>): string {
  const options = [
    strategy.hasText !== undefined && `hasText: ${quoted(strategy.hasText)}`,
    strategy.hasNotText !== undefined && `hasNotText: ${quoted(strategy.hasNotText)}`,
    strategy.has !== undefined && `has: ${describeStrategy(strategy.has)}`,
    strategy.hasNot !== undefined && `hasNot: ${describeStrategy(strategy.hasNot)}`,
  ].filter(Boolean);
  return options.length === 0 ? '' : `{ ${options.join(', ')} }`;
}

function exactOption(exact: boolean | undefined): string {
  return exact ? ', { exact: true }' : '';
}

function quoted(value: string | RegExp): string {
  if (value instanceof RegExp) {
    return String(value);
  }
  // Escaped as a JavaScript string, so the description can be pasted back into a test.
  const escaped = value
    .replace(/\\/g, '\\\\')
    .replace(/'/g, '\\\'')
    .replace(/\n/g, '\\n')
    .replace(/\r/g, '\\r');
  return `'${escaped}'`;
}
