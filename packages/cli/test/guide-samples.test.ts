import { existsSync, readFileSync } from 'node:fs';
import { basename, dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';

// Each adapter guide's "What is counted" section lists the cases its adapter handles, counted or
// not, and links each one to a line in samples/ that shows it. That line has an `expect:` marker,
// so expected.test.ts checks the scan counts it, or, for `expect: none`, that it counts nothing there.

const DOCS = join(dirname(fileURLToPath(import.meta.url)), '../../../docs');
const GUIDES = ['react.md', 'react-native.md', 'vue.md', 'angular.md', 'web-components.md'];
const LINK = /\[`([^`]+):(\d+)`\]\((\.\.\/samples\/apps\/[^)#]+)#L(\d+)\)/g;

/** The guide's "What is counted" section, up to the next heading of the same level. */
export function whatIsCounted(markdown: string): string {
  const start = markdown.search(/^## What is counted/m);
  if (start < 0) return '';
  const rest = markdown.slice(start + 1);
  const end = rest.search(/^## /m);
  return end < 0 ? rest : rest.slice(0, end);
}

/** Its cases: every list item and every table row but the header. */
export function cases(section: string): string[] {
  const lines = section.split('\n');
  return lines.filter((line, i) => {
    if (line.startsWith('- ')) return true;
    if (!line.startsWith('|') || /^\|\s*-/.test(line)) return false;
    // A table's header is the row above its |---| separator.
    return !/^\|\s*-/.test(lines[i + 1] ?? '');
  });
}

/** The samples a case links to, as `file:line` with the path from the guide. */
export function sampleLinks(text: string): { label: string; line: number; href: string; hrefLine: number }[] {
  return [...text.matchAll(LINK)].map((m) => ({ label: m[1]!, line: Number(m[2]), href: m[3]!, hrefLine: Number(m[4]) }));
}

describe.each(GUIDES)('%s', (guide) => {
  const section = whatIsCounted(readFileSync(join(DOCS, guide), 'utf8'));

  it('has a "What is counted" section with cases', () => {
    expect(cases(section).length).toBeGreaterThan(3);
  });

  it('links every case to a sample', () => {
    const without = cases(section).filter((c) => sampleLinks(c).length === 0);
    expect(without).toEqual([]);
  });

  it('links to sample lines that exist and have an expect: marker', () => {
    const problems: string[] = [];
    for (const { label, line, href, hrefLine } of sampleLinks(section)) {
      const path = join(DOCS, href);
      if (label !== basename(href) || line !== hrefLine) problems.push(`${label}:${line} links to ${href}#L${hrefLine}`);
      else if (!existsSync(path)) problems.push(`${href} doesn't exist`);
      else if (!/expect:/.test(readFileSync(path, 'utf8').split('\n')[line - 1] ?? '')) {
        problems.push(`${href}#L${line} has no expect: marker`);
      }
    }
    expect(problems).toEqual([]);
  });
});

describe('reading a guide', () => {
  const guide = [
    '## What is counted',
    '',
    '| Written as | Sample |',
    '| --- | --- |',
    '| A JSX tag | [`App.tsx:18`](../samples/apps/web-react/src/App.tsx#L18) |',
    '',
    '**Not counted:**',
    '',
    '- Fragments. Sample: [`App.tsx:40`](../samples/apps/web-react/src/App.tsx#L40).',
    '- Something with no sample.',
    '',
    '## Where each component comes from',
    '',
    '- Not in the section.',
  ].join('\n');

  it('finds the cases of the section only, without the table header', () => {
    expect(cases(whatIsCounted(guide))).toEqual([
      '| A JSX tag | [`App.tsx:18`](../samples/apps/web-react/src/App.tsx#L18) |',
      '- Fragments. Sample: [`App.tsx:40`](../samples/apps/web-react/src/App.tsx#L40).',
      '- Something with no sample.',
    ]);
  });

  it('reads the sample links of a case', () => {
    expect(sampleLinks('- Fragments. Sample: [`App.tsx:40`](../samples/apps/web-react/src/App.tsx#L40).')).toEqual([
      { label: 'App.tsx', line: 40, href: '../samples/apps/web-react/src/App.tsx', hrefLine: 40 },
    ]);
  });
});
