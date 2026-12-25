import { mkdir, mkdtemp, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { loadTokens } from '../src/tokens/dtcg.js';
import { measureTokens } from '../src/tokens/measure.js';

// Tailwind: its theme, read without running it, and each class use counted where it's written.

const TOKENS_JSON = {
  color: {
    $type: 'color',
    brand: { primary: { $value: '#5b2bd6' } },
    text: { muted: { $value: '#5c5770' } },
    surface: { default: { $value: '#ffffff' } },
  },
  space: { $type: 'dimension', 1: { $value: '4px' }, 2: { $value: '8px' }, 3: { $value: '12px' }, 4: { $value: '16px' } },
  radius: { $type: 'dimension', md: { $value: '8px' } },
  font: { size: { $type: 'dimension', sm: { $value: '0.875rem' } } },
};

const PREFIXES = { css: '--failte-', sass: '$failte-', less: '@failte-' };

/** A repo with files at their paths; only `scanned` are given to the scan, as an entry's paths would. */
async function measure(files: Record<string, string>, scanned = Object.keys(files).filter((f) => !/tailwind\.(config|preset)|node_modules|package\.json/.test(f))) {
  const root = await mkdtemp(join(tmpdir(), 'tailwind-'));
  await writeFile(join(root, 'tokens.json'), JSON.stringify(TOKENS_JSON));
  for (const [file, text] of Object.entries(files)) {
    await mkdir(dirname(join(root, file)), { recursive: true });
    await writeFile(join(root, file), text);
  }
  const loaded = loadTokens(root, ['tokens.json']);
  expect(loaded.problems).toEqual([]);
  return measureTokens(root, scanned.sort().map((file) => ({ file, entries: ['app'] })), loaded.tokens, PREFIXES, ['app'], { modules: ['@failte/tokens'] });
}

type Result = Awaited<ReturnType<typeof measure>>;
const rows = (r: Result) => r.values.map((v) => [v.property, v.value, v.kind, v.suggestion?.code ?? null]);
const counts = (r: Result) => Object.fromEntries(Object.entries(r.coverage.repo).filter(([k]) => k !== 'all').map(([k, c]) => [k, [c.tokens, c.hardcoded, c.unresolved]]));

const V4 = { 'package.json': '{"devDependencies":{"tailwindcss":"^4.1.0"}}' };
const v4css = (theme = '') => `@import "tailwindcss";\n@theme {\n${theme}\n}\n`;
const V3 = { 'package.json': '{"devDependencies":{"tailwindcss":"^3.4.0"}}' };

describe('Tailwind 4', () => {
  it("reads @theme over the default theme, and counts each class by the value it's given", async () => {
    const r = await measure({
      ...V4,
      'src/app.css': v4css('--color-primary: var(--failte-color-brand-primary);\n--color-legacy: #6d4bd1;\n--radius-card: 8px;'),
      'src/index.html': '<div class="bg-primary bg-legacy rounded-card p-2 p-4 text-sm bg-red-500 shadow-md w-full card">x</div>',
    });
    expect(rows(r)).toEqual([
      ['bg-legacy', '#6d4bd1', 'hardcoded', 'bg-primary'],
      ['bg-red-500', 'oklch(63.7% 0.237 25.331)', 'hardcoded', null],
      ['shadow-md', '0 4px 6px -1px rgb(0 0 0 / 0.1), 0 2px 4px -2px rgb(0 0 0 / 0.1)', 'hardcoded', null],
    ]);
    // p-2 and p-4 are steps of --spacing, 0.25rem: 8px and 16px, the tokens' values. text-sm is 0.875rem.
    expect(counts(r)).toEqual({ color: [1, 2, 0], spacing: [2, 0, 0], type: [1, 0, 0], radius: [1, 0, 0], shadow: [0, 1, 0] });
  });

  it('follows @import, resets a namespace with initial, and takes a theme variable that names another', async () => {
    const r = await measure({
      ...V4,
      'src/app.css': `@import "tailwindcss";\n@import "./theme.css";\n`,
      'src/theme.css': '@theme {\n  --color-*: initial;\n  --color-ink: var(--color-muted);\n  --color-muted: #5c5770;\n  --spacing: 4px;\n}',
      'src/index.html': '<p class="text-ink bg-blue-500 p-3 m-[5px]">x</p>',
    });
    // bg-blue-500 is gone with the reset, and so isn't a class; p-3 is 3 steps of 4px.
    expect(rows(r)).toEqual([['m-[5px]', '5px', 'hardcoded', 'm-1']]);
    expect(counts(r)).toMatchObject({ color: [1, 0, 0], spacing: [1, 1, 0] });
  });

  it("writes Tailwind 4's prefix as a variant, and an arbitrary token as (--name)", async () => {
    const r = await measure({
      ...V4,
      'src/app.css': `@import "tailwindcss" prefix(tw);\n`,
      'src/index.html': '<p class="tw:p-[13px] p-[13px] tw:md:text-[15px] tw:p-(--failte-space-2)">x</p>',
    });
    expect(rows(r)).toEqual([
      ['tw:p-[13px]', '13px', 'hardcoded', 'tw:p-3'],
      ['tw:md:text-[15px]', '15px', 'hardcoded', 'tw:md:text-sm'],
    ]);
    expect(counts(r).spacing).toEqual([1, 1, 0]);
  });
});

describe('Tailwind 3', () => {
  it('reads the config, its presets and extend, token groups, DEFAULT keys and tuples', async () => {
    const r = await measure({
      ...V3,
      'tailwind.preset.js': `const { color } = require('@failte/tokens');\nmodule.exports = { theme: { extend: { colors: { brand: color.brand } } } };`,
      'tailwind.config.js': [
        `module.exports = {`,
        `  presets: [require('./tailwind.preset')],`,
        `  theme: {`,
        `    padding: { tight: '4px' },`,
        `    extend: {`,
        `      colors: { ink: { DEFAULT: '#5c5770', soft: '#5e5973' } },`,
        `      fontSize: { body: ['0.875rem', { lineHeight: '1.5' }] },`,
        `    },`,
        `  },`,
        `};`,
      ].join('\n'),
      'src/App.tsx': `export const A = () => <p className="bg-brand-primary text-ink text-ink-soft text-body p-tight p-4 m-4">x</p>;`,
    });
    // padding replaces spacing for p-*, so p-4 isn't a class; m-4 is still spacing's 1rem.
    expect(rows(r)).toEqual([['text-ink-soft', '#5e5973', 'hardcoded', 'text-ink']]);
    expect(counts(r)).toMatchObject({ color: [2, 1, 0], spacing: [2, 0, 0], type: [1, 0, 0] });
  });

  it('warns about the theme keys that can only be read by running the config, and leaves their classes unresolved', async () => {
    const r = await measure({
      ...V3,
      'tailwind.config.js': `const colors = require('tailwindcss/colors');\nmodule.exports = { theme: { extend: { colors: { ...colors, ink: '#5c5770' } } } };`,
      'src/App.tsx': `export const A = () => <p className="text-ink text-gray-500 text-brand-teal p-4">x</p>;`,
    });
    expect(r.diagnostics.map((d) => d.message)).toEqual([
      "tailwind.config.js:2:49: Tailwind's theme.colors can't be read without running the config (...colors), so classes that use it are unresolved.",
    ]);
    // gray-500 is in the default theme; brand-teal may be in the spread.
    expect(rows(r)).toEqual([
      ['text-gray-500', '#6b7280', 'hardcoded', null],
      ['text-brand-teal', 'text-brand-teal', 'unresolved', null],
    ]);
  });

  it("says when the config can't be read at all", async () => {
    const r = await measure({ ...V3, 'tailwind.config.js': `module.exports = makeConfig();`, 'src/App.tsx': `export const A = () => <p className="text-ink p-4">x</p>;` });
    expect(r.diagnostics.map((d) => d.message)).toEqual(["tailwind.config.js: Tailwind's config can't be read without running it, so classes that use its theme are unresolved."]);
    // p-4 is in the default spacing, which the config may replace.
    expect(rows(r)).toEqual([
      ['text-ink', 'text-ink', 'unresolved', null],
      ['p-4', 'p-4', 'unresolved', null],
    ]);
  });

  it('reads the prefix, and ignores a config when the Tailwind installed is 4', async () => {
    const prefixed = await measure({ ...V3, 'tailwind.config.js': `module.exports = { prefix: 'tw-' };`, 'src/App.tsx': `export const A = () => <p className="tw-p-[3px] p-[3px] md:!-tw-mt-2">x</p>;` });
    expect(rows(prefixed)).toEqual([['tw-p-[3px]', '3px', 'hardcoded', 'tw-p-1']]);
    expect(counts(prefixed).spacing).toEqual([1, 1, 0]);
    const ignored = await measure({ ...V4, 'tailwind.config.js': `module.exports = {};`, 'src/App.tsx': `export const A = () => <p className="p-[3px]">x</p>;` });
    expect(ignored.values).toEqual([]);
  });
});

describe('classes', () => {
  it('reads variants, the important mark, negative values, opacity modifiers and arbitrary values with a type', async () => {
    const r = await measure({
      ...V3,
      'tailwind.config.js': `module.exports = { theme: { extend: { colors: { muted: '#5c5770' } } } };`,
      'src/index.html': '<p class="hover:md:bg-muted/50 !p-2 p-4! -mt-1 text-[length:13px] text-[#5b2bd7] border-[3px] bg-transparent">x</p>',
    });
    expect(rows(r)).toEqual([
      ['text-[length:13px]', '13px', 'hardcoded', 'text-sm'],
      ['text-[#5b2bd7]', '#5b2bd7', 'hardcoded', 'text-[var(--failte-color-brand-primary)]'],
    ]);
    // border-[3px] is a width, and bg-transparent a keyword: neither is counted.
    expect(counts(r)).toMatchObject({ color: [1, 1, 0], spacing: [3, 0, 0], type: [0, 1, 0] });
  });

  it('reads JSX, clsx, cva and template literals, following names to where classes are written', async () => {
    const r = await measure({
      ...V3,
      'tailwind.config.js': `module.exports = {};`,
      'src/styles.ts': `export const card = 'p-[13px]';`,
      'src/App.tsx': [
        `import clsx from 'clsx';`,
        `import { cva } from 'class-variance-authority';`,
        `import { card } from './styles';`,
        `const button = cva('m-[5px]', { variants: { size: { sm: 'gap-[5px]', lg: 'gap-[9px]' } }, defaultVariants: { size: 'sm' } });`,
        `export const A = ({ on, size }) => (`,
        `  <div className={clsx(card, on ? 'px-[13px]' : 'py-[13px]', { 'mx-[13px]': on }, [\`my-[13px] \${on ? 'mt-[13px]' : ''}\`], \`mb-\${size}\`)}>`,
        `    <p className={card} />`,
        `  </div>`,
        `);`,
      ].join('\n'),
    });
    expect(r.values.map((v) => [v.file, v.line, v.property, v.kind])).toEqual([
      ['src/App.tsx', 4, 'm-[5px]', 'hardcoded'],
      ['src/App.tsx', 4, 'gap-[5px]', 'hardcoded'],
      ['src/App.tsx', 4, 'gap-[9px]', 'hardcoded'],
      ['src/App.tsx', 6, 'px-[13px]', 'hardcoded'],
      ['src/App.tsx', 6, 'py-[13px]', 'hardcoded'],
      ['src/App.tsx', 6, 'mx-[13px]', 'hardcoded'],
      ['src/App.tsx', 6, 'my-[13px]', 'hardcoded'],
      ['src/App.tsx', 6, 'mt-[13px]', 'hardcoded'],
      ['src/App.tsx', 6, 'mb-${…}', 'unresolved'],
      // Written once, in another file, though two elements use it.
      ['src/styles.ts', 1, 'p-[13px]', 'hardcoded'],
    ]);
  });

  it("reads Vue's :class, Angular's [ngClass] and [class.x], and @apply", async () => {
    const r = await measure({
      ...V3,
      'tailwind.config.js': `module.exports = {};`,
      'src/Pill.vue': `<template>\n  <i class="p-[3px]" :class="[big ? 'm-[3px]' : '', { 'gap-[3px]': wide }]" />\n</template>\n<script setup lang="ts">\ndefineProps<{ big: boolean; wide: boolean }>();\n</script>\n`,
      'src/app.component.html': `<p [ngClass]="{ 'px-[3px]': wide }" [class.py-[3px]]="tall">x</p>`,
      'src/app.css': `@tailwind utilities;\n.badge { @apply mx-[3px] my-[3px]; }`,
    });
    expect(r.values.map((v) => [v.file, v.line, v.property])).toEqual([
      ['src/app.component.html', 1, 'px-[3px]'],
      ['src/app.component.html', 1, 'py-[3px]'],
      ['src/app.css', 2, 'mx-[3px]'],
      ['src/app.css', 2, 'my-[3px]'],
      ['src/Pill.vue', 2, 'p-[3px]'],
      ['src/Pill.vue', 2, 'm-[3px]'],
      ['src/Pill.vue', 2, 'gap-[3px]'],
    ]);
  });

  it("doesn't read classes in an app without Tailwind", async () => {
    const r = await measure({ 'src/App.tsx': `export const A = () => <p className="p-[13px] bg-[#333]">x</p>;` });
    expect(r.values).toEqual([]);
  });
});
