// Playwright's URL glob rules (packages/isomorphic/urlMatch.ts), without a baseURL.

/**
 * The parts of the standard URLPattern class that are used here. Node.js has it since version 24, and its types
 * may lack it, so this also describes the class of a polyfill.
 */
export interface UrlPatternLike {
  readonly protocol: string;
  readonly hostname: string;
  readonly pathname: string;
  test(url: string): boolean;
  exec(url: string): unknown;
}

/** Not `instanceof URLPattern`, which would not recognize a polyfill that is not global. */
export function isURLPattern(value: unknown): value is UrlPatternLike {
  const pattern = value as Partial<UrlPatternLike> | null;
  return typeof pattern === 'object' && pattern !== null
    && typeof pattern.test === 'function' && typeof pattern.exec === 'function' && typeof pattern.pathname === 'string';
}

const REGEX_CHARS = new Set(['$', '^', '+', '.', '*', '(', ')', '|', '\\', '?', '{', '}', '[', ']']);
const OPAQUE_SCHEMES = ['about:', 'data:', 'chrome:', 'edge:', 'file:'];

function escapeChar(char: string): string {
  return REGEX_CHARS.has(char) ? `\\${char}` : char;
}

/**
 * Bring a glob to the form URLs have, as Playwright does: `https://Example.com` becomes
 * `https://example.com/`. Parts with glob characters pass through the URL parser as placeholders.
 */
function normalizeGlob(glob: string): string {
  if (glob.startsWith('*')) {
    return glob;
  }
  const unescaped = glob.replaceAll('\\\\?', '?');
  if (OPAQUE_SCHEMES.some((scheme) => unescaped.startsWith(scheme))) {
    return unescaped;
  }
  const originals = new Map<string, string>();
  const placeholder = (original: string, replacement: string): string => {
    if (original !== '') {
      originals.set(replacement, original);
      return replacement;
    }
    return '';
  };
  const parseable = unescaped.split('/').map((part, index) => {
    if (index === 0 && part.endsWith(':')) {
      return /[*{]/.test(part) ? placeholder(part, 'http:') : part;
    }
    if (!/[*?{}\\]/.test(part)) {
      return part;
    }
    const query = part.indexOf('?');
    if (query === -1) {
      return placeholder(part, `$_${index}_$`);
    }
    return placeholder(part.slice(0, query), `$_${index}_$`) + placeholder(part.slice(query), `?$_${index}_$`);
  }).join('/');

  if (!URL.canParse(parseable)) {
    return unescaped;
  }
  const url = new URL(parseable);
  let normalized = url.toString();
  for (const [replacement, original] of originals) {
    // the scheme and host of a URL are lower-case
    const text = url.origin.includes(replacement) ? original.toLowerCase() : original;
    normalized = normalized.replace(replacement, () => text);
  }
  return normalized;
}

/** Throws when the glob is malformed. */
export function globToRegExp(glob: string): RegExp {
  const pattern = normalizeGlob(glob);
  let source = '';
  let inGroup = false;
  for (let i = 0; i < pattern.length; i++) {
    const char = pattern[i];
    if (char === '\\' && i + 1 < pattern.length) {
      source += escapeChar(pattern[++i]);
    } else if (char === '*') {
      const before = pattern[i - 1];
      const start = i;
      while (pattern[i + 1] === '*') {
        i++;
      }
      if (i === start) {
        source += '([^/]*)';
      } else if (pattern[i + 1] === '/') {
        source += before === '/' ? '((.+/)|)' : '(.*/)';
        i++;
      } else {
        source += '(.*)';
      }
    } else if (char === '{') {
      if (inGroup) {
        throw new Error(`Invalid glob pattern ${JSON.stringify(glob)}: nested '{' is not supported`);
      }
      inGroup = true;
      source += '(';
    } else if (char === '}') {
      if (!inGroup) {
        throw new Error(`Invalid glob pattern ${JSON.stringify(glob)}: unmatched '}'`);
      }
      inGroup = false;
      source += ')';
    } else if (char === ',' && inGroup) {
      source += '|';
    } else {
      source += escapeChar(char);
    }
  }
  if (inGroup) {
    throw new Error(`Invalid glob pattern ${JSON.stringify(glob)}: unmatched '{'`);
  }
  return new RegExp(`^${source}$`);
}
