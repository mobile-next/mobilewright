import { test, expect } from '@playwright/test';
import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';

// The migration guide tells users to install this skill as a plugin, or to point an agent at
// the file in the installed npm package, so it must stay exported and keep its sections.
const SKILL_NAME = 'mobilewright-migrate-from-appium';
const SKILL_SPECIFIER = `mobilewright/skills/${SKILL_NAME}/SKILL.md`;
const SKILL_PATH = fileURLToPath(new URL(`../skills/${SKILL_NAME}/SKILL.md`, import.meta.url));
const GUIDE_PATH = fileURLToPath(new URL('../../../docs/src/guides/migrate-from-appium.md', import.meta.url));

const REQUIRED_SECTIONS = [
  '## 1. When to use this skill',
  '## 2. Rules for every stage',
  '## 3. Set up: add Mobilewright next to Appium',
  '## 4. Convert one suite',
  '## 5. Appium calls in Mobilewright',
  '## 6. Waits and sleeps',
  '## 7. Cloud: run on a cloud provider',
  '## 8. CI: run both suites',
  '## 9. Delete: remove the Appium version of a suite',
  '## 10. What Mobilewright doesn\'t support',
  '## 11. Final message to the user',
];

function skillFrontmatter(): Record<string, string> {
  const block = readFileSync(SKILL_PATH, 'utf8').split(/---\r?\n/)[1];
  const fields = block.split(/\r?\n/).filter(Boolean).map((line) => {
    const separator = line.indexOf(': ');
    return [line.slice(0, separator), line.slice(separator + 2)];
  });
  return Object.fromEntries(fields);
}

function sectionHeadingsInSkill(): string[] {
  return readFileSync(SKILL_PATH, 'utf8')
    .split(/\r?\n/)
    .filter((line) => line.startsWith('## '));
}

// The first cell of each row in the Markdown table that starts with the given header row.
function firstColumnOfTable(markdown: string, headerRow: string): string[] {
  const lines = markdown.split(/\r?\n/).map((line) => line.trim());
  const rows: string[] = [];
  for (let i = lines.indexOf(headerRow) + 2; lines[i]?.startsWith('|'); i++) {
    rows.push(lines[i].split(' | ')[0]);
  }
  return rows;
}

test.describe('mobilewright-migrate-from-appium skill', () => {
  test('resolves through the package exports', () => {
    expect(createRequire(import.meta.url).resolve(SKILL_SPECIFIER)).toBe(SKILL_PATH);
  });

  test('has a name matching its directory and a description', () => {
    const frontmatter = skillFrontmatter();
    expect(frontmatter.name).toBe(SKILL_NAME);
    expect(frontmatter.description).toBeTruthy();
  });

  test('has every required section, in order', () => {
    expect(sectionHeadingsInSkill()).toEqual(REQUIRED_SECTIONS);
  });

  // The guide and the skill each carry the mapping tables. A row added to one must go in the other.
  for (const headerRow of ['| Appium capability | Mobilewright |', '| Appium (Python) | Mobilewright |']) {
    test(`maps the same Appium items as the guide in "${headerRow}"`, () => {
      const inSkill = firstColumnOfTable(readFileSync(SKILL_PATH, 'utf8'), headerRow);
      const inGuide = firstColumnOfTable(readFileSync(GUIDE_PATH, 'utf8'), headerRow);
      expect(inSkill.length).toBeGreaterThan(0);
      expect(inSkill).toEqual(inGuide);
    });
  }
});
