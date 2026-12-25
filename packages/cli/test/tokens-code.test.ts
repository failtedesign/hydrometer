import { mkdir, mkdtemp, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { checkConfig } from '../src/config/config.js';
import { loadTokens } from '../src/tokens/dtcg.js';
import { measureTokens } from '../src/tokens/measure.js';
import { cssPropertyOf } from '../src/tokens/script.js';

// Styles written in code.

const TOKENS_JSON = {
  color: {
    $type: 'color',
    brand: { primary: { $value: '#5b2bd6' } },
    text: { muted: { $value: '#5c5770' } },
  },
  space: { $type: 'dimension', 1: { $value: '4px' }, 2: { $value: '8px' }, 3: { $value: '12px' }, 4: { $value: '16px' }, 6: { $value: '24px' } },
  radius: { $type: 'dimension', md: { $value: '8px' } },
  font: { size: { $type: 'dimension', sm: { $value: '0.875rem' } } },
};

const PREFIXES = { css: '--failte-', sass: '$failte-', less: '@failte-' };
const MODULE = '@failte/tokens';

async function measure(files: Record<string, string>, options: { modules?: string[]; native?: boolean } = {}) {
  const root = await mkdtemp(join(tmpdir(), 'code-styles-'));
  await writeFile(join(root, 'tokens.json'), JSON.stringify(TOKENS_JSON));
  for (const [file, text] of Object.entries(files)) {
    await mkdir(dirname(join(root, file)), { recursive: true });
    await writeFile(join(root, file), text);
  }
  const loaded = loadTokens(root, ['tokens.json']);
  expect(loaded.problems).toEqual([]);
  const assigned = Object.keys(files).sort().map((file) => ({ file, entries: ['app'] }));
  return measureTokens(root, assigned, loaded.tokens, PREFIXES, ['app'], {
    modules: options.modules ?? [MODULE],
    platforms: { app: options.native ? 'react-native' : 'react' },
  });
}

type Result = Awaited<ReturnType<typeof measure>>;
const rows = (r: Result) => r.values.map((v) => [v.line, v.property, v.value, v.kind, v.suggestion?.token ?? null]);
const counts = (r: Result) => Object.fromEntries(Object.entries(r.coverage.repo).map(([k, c]) => [k, [c.tokens, c.hardcoded, c.unresolved]]));

describe('properties in code', () => {
  it('maps camelCase and React Native properties to the CSS property they set', () => {
    expect(cssPropertyOf('backgroundColor')).toBe('background-color');
    expect(cssPropertyOf('borderTopLeftRadius')).toBe('border-top-left-radius');
    expect(cssPropertyOf('font-size')).toBe('font-size');
    expect(cssPropertyOf('paddingHorizontal')).toBe('padding-inline');
    expect(cssPropertyOf('marginVertical')).toBe('margin-block');
    expect(cssPropertyOf('shadowColor')).toBe('color');
    expect(cssPropertyOf('boxShadow')).toBe('box-shadow');
    for (const key of ['shadowOffset', 'shadowRadius', 'shadowOpacity', 'elevation']) expect(cssPropertyOf(key)).toBeUndefined();
    expect(cssPropertyOf('WebkitBoxShadow')).toBeUndefined();
  });
});

describe('style props', () => {
  it('reads numbers as px on the web, except unitless properties, and leaves 0 neutral', async () => {
    const r = await measure({
      'a.tsx': `export const A = () => <div style={{ padding: 16, lineHeight: 1.5, fontWeight: 600, color: '#5c5770', margin: 0 }} />;`,
    });
    expect(r.values.map((v) => [v.property, v.value, v.kind, v.suggestion?.value ?? null])).toEqual([
      ['padding', '16', 'hardcoded', '16px'],
      ['lineHeight', '1.5', 'hardcoded', null],
      ['fontWeight', '600', 'hardcoded', null],
      ['color', '#5c5770', 'hardcoded', '#5c5770'],
    ]);
  });

  it('counts a shared object once where it is set, each side of a ternary, and a prop as unresolved', async () => {
    const r = await measure({
      'a.tsx': [
        `const row = { gap: 12 };`,
        `export const A = ({ wide, weight }) => (`,
        `  <section style={{ ...row, padding: wide ? 24 : 16, fontWeight: weight }}>`,
        `    <footer style={row} />`,
        `  </section>`,
        `);`,
      ].join('\n'),
    });
    expect(rows(r)).toEqual([
      [1, 'gap', '12', 'hardcoded', 'space.3'],
      [3, 'padding', '24', 'hardcoded', 'space.6'],
      [3, 'padding', '16', 'hardcoded', 'space.4'],
      [3, 'fontWeight', 'weight', 'unresolved', null],
    ]);
  });

  it('follows an import of another file in the repo to where the value is set', async () => {
    const r = await measure({
      'theme.ts': `export const gutter = 12;\nexport default { accent: '#5b2bd6' };`,
      'a.tsx': `import theme, { gutter } from './theme';\nexport const A = () => <div style={{ margin: gutter, color: theme.accent }} />;`,
    });
    expect(r.values.map((v) => [v.file, v.line, v.value])).toEqual([
      ['theme.ts', 1, '12'],
      ['theme.ts', 2, '#5b2bd6'],
    ]);
  });
});

describe('token uses in code', () => {
  it('counts nested paths and flat Style Dictionary names from the token module', async () => {
    const r = await measure({
      'a.tsx': [
        `import { color, space, ColorBrandPrimary, COLOR_TEXT_MUTED } from '@failte/tokens';`,
        `import * as tokens from '@failte/tokens';`,
        `export const A = () => <div style={{ color: color.brand.primary, padding: space[4], borderColor: ColorBrandPrimary, outlineColor: COLOR_TEXT_MUTED, borderRadius: tokens.radius.md, gap: 'var(--failte-space-2)' }} />;`,
      ].join('\n'),
    });
    expect(r.values).toEqual([]);
    expect(counts(r)).toMatchObject({ color: [3, 0, 0], spacing: [2, 0, 0], radius: [1, 0, 0] });
  });

  it('only counts a module named in tokens.modules', async () => {
    const r = await measure({ 'a.tsx': `import { color } from '@other/tokens';\nexport const A = () => <i style={{ color: color.brand.primary }} />;` });
    expect(rows(r)).toEqual([[2, 'color', 'color.brand.primary', 'unresolved', null]]);
  });
});

describe('React Native', () => {
  it('reads StyleSheet.create with numbers as density-independent pixels', async () => {
    const r = await measure(
      {
        'card.tsx': [
          `import { Platform, StyleSheet } from 'react-native';`,
          `export const styles = StyleSheet.create({`,
          `  label: {`,
          `    fontSize: Platform.select({ ios: 14, android: 13 }),`,
          `    lineHeight: 20,`,
          `    marginVertical: 9,`,
          `    fontWeight: '600',`,
          `    shadowColor: '#5b2bd6',`,
          `    shadowOpacity: 0.2,`,
          `    elevation: 3,`,
          `  },`,
          `});`,
        ].join('\n'),
      },
      { native: true },
    );
    expect(r.values.map((v) => [v.line, v.property, v.value, v.suggestion?.token ?? null, v.suggestion?.match ?? null])).toEqual([
      [4, 'fontSize', '14', 'font.size.sm', 'exact'],
      [4, 'fontSize', '13', 'font.size.sm', 'nearest'],
      [5, 'lineHeight', '20', null, null],
      [6, 'marginVertical', '9', 'space.2', 'nearest'],
      [7, 'fontWeight', '600', null, null],
      [8, 'shadowColor', '#5b2bd6', 'color.brand.primary', 'exact'],
    ]);
  });
});

describe('CSS-in-JS', () => {
  it('reads a styled-components template, its holes, units after them and the ThemeProvider theme', async () => {
    const r = await measure({
      'theme.ts': `import { color } from '@failte/tokens';\nexport const theme = { colors: { primary: color.brand.primary, muted: '#5c5770', unused: '#123456' } };`,
      'root.tsx': `import { ThemeProvider } from 'styled-components';\nimport { theme } from './theme';\nexport const Root = ({ children }) => <ThemeProvider theme={theme}>{children}</ThemeProvider>;`,
      'banner.ts': [
        `import styled from 'styled-components';`,
        `const gutter = 12;`,
        `export const Banner = styled.section\``,
        `  color: \${({ theme }) => theme.colors.primary};`,
        `  background: \${(p) => p.theme.colors.muted};`,
        `  padding: \${gutter}px 24px;`,
        `  margin: \${(p) => (p.compact ? 4 : 8)}px 0;`,
        `  border: 1px solid \${(p) => p.accent};`,
        `\`;`,
      ].join('\n'),
    });
    expect(r.values.map((v) => [v.file, v.line, v.property, v.value, v.kind, v.suggestion?.token ?? null])).toEqual([
      ['banner.ts', 2, 'padding', '12', 'hardcoded', 'space.3'],
      ['banner.ts', 6, 'padding', '24px', 'hardcoded', 'space.6'],
      ['banner.ts', 7, 'margin', '4', 'hardcoded', 'space.1'],
      ['banner.ts', 7, 'margin', '8', 'hardcoded', 'space.2'],
      ['banner.ts', 8, 'border', 'p.accent', 'unresolved', null],
      ['theme.ts', 2, 'background', '#5c5770', 'hardcoded', 'color.text.muted'],
    ]);
    expect(counts(r).color).toEqual([1, 1, 1]);
  });

  it("reads Emotion's css() objects with nested blocks, and a css prop given the theme", async () => {
    const r = await measure({
      'a.tsx': [
        `import { css, ThemeProvider } from '@emotion/react';`,
        `const theme = { muted: '#5c5770' };`,
        `const box = css({ padding: 8, '&:hover': { color: '#5b2bd6' } });`,
        `export const A = () => <ThemeProvider theme={theme}><p css={(t) => ({ color: t.muted })} /></ThemeProvider>;`,
      ].join('\n'),
    });
    expect(rows(r)).toEqual([
      [2, 'color', '#5c5770', 'hardcoded', 'color.text.muted'],
      [3, 'padding', '8', 'hardcoded', 'space.2'],
      [3, 'color', '#5b2bd6', 'hardcoded', 'color.brand.primary'],
    ]);
  });

  it("reads Lit's css template and follows unsafeCSS", async () => {
    const r = await measure({
      'el.ts': [
        `import { css, unsafeCSS } from 'lit';`,
        `import { color } from '@failte/tokens';`,
        `export const styles = css\`:host { color: \${unsafeCSS(color.brand.primary)}; margin: 12px; }\`;`,
      ].join('\n'),
    });
    expect(rows(r)).toEqual([[3, 'margin', '12px', 'hardcoded', 'space.3']]);
    expect(counts(r).color).toEqual([1, 0, 0]);
  });
});

describe('template bindings', () => {
  it("reads Vue's :style, falling back to the component's script", async () => {
    const r = await measure({
      'Pill.vue': [
        `<template>`,
        `  <i :style="{ color: color.brand.primary, gap, fontSize: size }" />`,
        `</template>`,
        `<script setup lang="ts">`,
        `import { color } from '@failte/tokens';`,
        `const gap = '4px';`,
        `defineProps<{ size: string }>();`,
        `</script>`,
      ].join('\n'),
    });
    expect(rows(r)).toEqual([
      [2, 'fontSize', 'size', 'unresolved', null],
      [6, 'gap', '4px', 'hardcoded', 'space.1'],
    ]);
    expect(counts(r).color).toEqual([1, 0, 0]);
  });

  it("reads Angular's [ngStyle] and [style.<property>.<unit>]", async () => {
    const r = await measure({
      'app.component.html': `<p [ngStyle]="{ 'margin.px': 8, color: '#5c5770' }" [style.padding.px]="16">x</p>`,
    });
    expect(r.values.map((v) => [v.property, v.value, v.suggestion?.token ?? null])).toEqual([
      ['margin', '8', 'space.2'],
      ['color', '#5c5770', 'color.text.muted'],
      ['padding', '16', 'space.4'],
    ]);
  });
});

describe('suggestions in code', () => {
  const suggestionOf = async (head: string, modules?: string[]) => {
    const r = await measure({ 'a.tsx': `${head}\nexport const A = () => <div style={{ padding: 8 }} />;` }, { modules });
    return r.values[0]!.suggestion!;
  };

  it("writes the token as the file imports the token module, with the import to add when it has none", async () => {
    expect(await suggestionOf(`import * as t from '@failte/tokens';`)).toMatchObject({ code: 't.space[2]' });
    expect(await suggestionOf(`import t from '@failte/tokens';`)).toMatchObject({ code: 't.space[2]' });
    expect(await suggestionOf(`import { space } from '@failte/tokens';`)).toMatchObject({ code: 'space[2]' });
    expect(await suggestionOf(`import { ColorBrandPrimary } from '@failte/tokens';`)).toEqual(
      expect.objectContaining({ code: 'Space2', import: `import { Space2 } from '@failte/tokens';` }),
    );
    expect(await suggestionOf(`import { COLOR_BRAND_PRIMARY } from '@failte/tokens';`)).toMatchObject({ code: 'SPACE_2' });
    expect(await suggestionOf(`import { color } from '@failte/tokens';`)).toMatchObject({
      code: 'tokens.space[2]',
      import: `import * as tokens from '@failte/tokens';`,
    });
    const plain = await suggestionOf(`import * as t from '@failte/tokens';`);
    expect(plain.import).toBeUndefined();
  });

  it('writes the CSS variable as a string without token modules, and in a template as CSS', async () => {
    expect(await suggestionOf('', [])).toMatchObject({ code: `'var(--failte-space-2)'` });
    const r = await measure({ 'a.ts': `import styled from 'styled-components';\nexport const B = styled.div\`gap: 8px;\`;` });
    expect(r.values[0]!.suggestion).toMatchObject({ code: 'var(--failte-space-2)' });
  });
});

describe('the tokens.modules key', () => {
  const problems = (tokens: unknown) => {
    try {
      checkConfig({ platforms: { react: { packages: ['@failte/ds-react'] } }, tokens }, 'ds-scanner.config.json');
      return '';
    } catch (error) {
      return String((error as Error).message);
    }
  };

  it('is a list of module names', () => {
    expect(problems({ files: ['t.json'], modules: ['@failte/tokens'] })).toBe('');
    expect(problems({ files: ['t.json'], modules: '@failte/tokens' })).toContain('tokens.modules must be a list of module names, such as ["@failte/tokens"].');
    expect(problems({ files: ['t.json'], modules: [] })).toContain('tokens.modules must be a list of module names');
  });
});
