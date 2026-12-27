import { test, expect } from '@playwright/test';
import { globToRegExp } from './url-match.js';

// the expectations of Playwright's own glob documentation and tests
const CASES: Array<[glob: string, url: string, matches: boolean]> = [
  ['**/*.js', 'https://localhost:8080/foo.js', true],
  ['https://**/*.js', 'https://localhost:8080/c.js', true],
  ['http://localhost:8080/simple/path.js', 'http://localhost:8080/simple/path.js', true],
  ['**/{a,b}.js', 'https://localhost:8080/a.js', true],
  ['**/{a,b}.js', 'https://localhost:8080/c.js', false],
  ['**/*.{png,jpg,jpeg}', 'https://localhost:8080/c.jpeg', true],
  ['**/*.{png,jpg,jpeg}', 'https://localhost:8080/c.css', false],
  ['foo*', 'foo/bar.js', false],
  ['http://localhost:3000/signin-oidc*', 'http://localhost:3000/signin-oidc/foo', false],
  ['http://localhost:3000/signin-oidc*', 'http://localhost:3000/signin-oidcnice', true],
  ['**/api/v[0-9]', 'http://example.com/api/version', false],
  ['**/api\\?param', 'http://example.com/api?param', true],
  ['**/api?param', 'http://example.com/api?param', true],
  ['**/api?param', 'http://example.com/api-param', false],
  ['**/three-columns/settings.html?**id=settings-**', 'http://mydomain:8080/blah/blah/three-columns/settings.html?id=settings-e3c58efe', true],
  ['**/coupons/ZAPHOD.json', 'https://example.com/coupons/ZAPHOD.json', true],
  ['**/coupons/ZAPHOD.json', 'https://example.com/coupons/ZAPHOD.json?a=1', false],
  ['https://Example.com', 'https://example.com/', true],
  ['https://*.Example.com/A/**', 'https://api.example.com/A/b/c', true],
  ['https://*.Example.com/A/**', 'https://api.example.com/a/b/c', false],
  ['http*://example.com/**', 'https://example.com/a', true],
];

for (const [glob, url, matches] of CASES) {
  test(`${glob} ${matches ? 'matches' : 'does not match'} ${url}`, () => {
    expect(globToRegExp(glob).test(url)).toBe(matches);
  });
}

for (const [glob, message] of [['{a,{b,c}}', 'nested \'{\''], ['a}', 'unmatched \'}\''], ['{a', 'unmatched \'{\'']]) {
  test(`${glob} is refused`, () => {
    expect(() => globToRegExp(glob)).toThrow(message);
  });
}
