import { mkdir, mkdtemp, readFile, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { checkConfig } from '../src/config/config.js';
import { main } from '../src/main.js';
import { deltaE2000, deltaE2000Lab, hexOf, lab, parseColor } from '../src/tokens/color.js';
import { fontFamilyText, lengthPx, loadTokens, shadowText, type DesignToken } from '../src/tokens/dtcg.js';
import { scanMarkup } from '../src/tokens/markup.js';
import { MAX_DELTA_E, MAX_LENGTH_OFF, measureTokens, suggest } from '../src/tokens/measure.js';
import { prefixesOf, tokenLine } from '../src/tokens/repo.js';
import { parseStylesheet } from '../src/tokens/stylesheet.js';
import { isDynamic, isMeasured, literalKind, partsOf, referencesIn } from '../src/tokens/values.js';
import { fakeIo } from './helpers.js';

describe('colors', () => {
  it('reads hex, rgb(), hsl(), hwb() and named colors as sRGB', () => {
    expect(parseColor('#5B2BD6')).toEqual([91, 43, 214, 1]);
    expect(parseColor('#fff')).toEqual([255, 255, 255, 1]);
    expect(parseColor('#1d1a2b1f')).toEqual([29, 26, 43, 0.122]);
    expect(parseColor('rgba(29, 26, 43, 0.12)')).toEqual([29, 26, 43, 0.12]);
    expect(parseColor('rgb(29 26 43 / 50%)')).toEqual([29, 26, 43, 0.5]);
    expect(parseColor('hsl(120, 100%, 25%)')).toEqual([0, 128, 0, 1]);
    expect(parseColor('hwb(0 0% 0%)')).toEqual([255, 0, 0, 1]);
    expect(parseColor('RebeccaPurple')).toEqual([102, 51, 153, 1]);
    // Tailwind 4's palette: oklch() and oklab(), clipped to sRGB.
    expect(parseColor('oklch(1 0 0)')).toEqual([255, 255, 255, 1]);
    expect(hexOf(parseColor('oklch(97.1% 0.013 17.38)')!)).toBe('#fef2f2');
    expect(hexOf(parseColor('oklch(62.3% 0.214 259.815)')!)).toBe('#2b7fff');
    expect(parseColor('oklab(0.5 0.1 -0.1 / 50%)')![3]).toBe(0.5);
    expect(parseColor('lab(50 20 -30)')).toBeUndefined();
    expect(parseColor('transparent')).toBeUndefined();
    expect(hexOf([29, 26, 43, 0.12])).toBe('#1d1a2b1f');
  });

  it('measures CIEDE2000 as Sharma, Wu and Dalal\'s test data gives it', () => {
    const pairs: [[number, number, number], [number, number, number], number][] = [
      [[50, 2.6772, -79.7751], [50, 0, -82.7485], 2.0425],
      [[50, 3.1571, -77.2803], [50, 0, -82.7485], 2.8615],
      [[50, 0, 0], [50, -1, 2], 2.3669],
      [[50, 2.49, -0.001], [50, -2.49, 0.0009], 7.1792],
      [[50, 2.5, 0], [73, 25, -18], 27.1492],
      [[60.2574, -34.0099, 36.2677], [60.4626, -34.1751, 39.4387], 1.2644],
      [[2.0776, 0.0795, -1.135], [0.9033, -0.0636, -0.5514], 0.9082],
    ];
    for (const [a, b, want] of pairs) expect(deltaE2000Lab(a, b)).toBeCloseTo(want, 4);
  });

  it('converts sRGB to CIELAB under D65', () => {
    const [L, a, b] = lab([255, 0, 0, 1]);
    expect([L, a, b].map((n) => Math.round(n * 100) / 100)).toEqual([53.24, 80.09, 67.2]);
    expect(lab([255, 255, 255, 1]).map((n) => Math.round(n * 100) / 100 + 0)).toEqual([100, 0, 0]);
    expect(deltaE2000([0, 0, 0, 1], [0, 0, 0, 1])).toBe(0);
  });
});

const TOKENS_JSON = {
  color: {
    $type: 'color',
    brand: { primary: { $value: { colorSpace: 'srgb', components: [0.357, 0.169, 0.839], hex: '#5b2bd6' } } },
    surface: { default: { $value: '#ffffff' } },
    text: { inverse: { $value: '{color.surface.default}' } },
    overlay: { $value: 'rgba(0, 0, 0, 0.5)' },
  },
  space: { $type: 'dimension', 2: { $value: { value: 8, unit: 'px' } }, 4: { $value: '1rem' } },
  radius: { $type: 'dimension', md: { $value: '8px' } },
  font: {
    family: { sans: { $type: 'fontFamily', $value: ['Inter', 'system-ui', 'sans-serif'] } },
    size: { $type: 'dimension', md: { $value: '1rem' }, lg: { $value: '1.25rem' } },
    weight: { bold: { $type: 'fontWeight', $value: 700 } },
    'line-height': { normal: { $type: 'number', $value: 1.5 } },
    'letter-spacing': { wide: { $type: 'dimension', $value: '0.5px' } },
  },
  shadow: { sm: { $type: 'shadow', $value: { offsetX: '0px', offsetY: '1px', blur: '2px', spread: '0px', color: '#00000033' } } },
  motion: { fast: { $type: 'duration', $value: '100ms' } },
};

const PREFIXES = { css: '--failte-', sass: '$failte-', less: '@failte-' };

async function tokenDir(): Promise<string> {
  const dir = await mkdtemp(join(tmpdir(), 'tokens-'));
  await writeFile(join(dir, 'tokens.json'), JSON.stringify(TOKENS_JSON));
  return dir;
}

async function tokens(): Promise<DesignToken[]> {
  const loaded = loadTokens(await tokenDir(), ['tokens.json']);
  expect(loaded.problems).toEqual([]);
  return loaded.tokens;
}

describe('the tokens file', () => {
  it('reads both DTCG formats, aliases and types from groups, and names each token by its path', async () => {
    const all = await tokens();
    const by = (path: string) => all.find((t) => t.path === path)!;
    expect(by('color.brand.primary')).toMatchObject({ name: 'color-brand-primary', type: 'color', category: 'color' });
    expect(by('color.text.inverse')).toMatchObject({ category: 'color', alias: 'color.surface.default' });
    expect(by('color.text.inverse').value).toEqual(by('color.surface.default').value);
    expect(by('space.4')).toMatchObject({ category: 'spacing', value: { kind: 'length', px: 16 } });
    expect(by('space.2')).toMatchObject({ category: 'spacing', value: { kind: 'length', px: 8 } });
    expect(by('radius.md').category).toBe('radius');
    expect(by('font.size.lg')).toMatchObject({ category: 'type', value: { kind: 'length', px: 20 } });
    expect(by('font.family.sans').category).toBe('type');
    expect(by('font.weight.bold').category).toBe('type');
    expect(by('font.line-height.normal').category).toBe('type');
    expect(by('shadow.sm').category).toBe('shadow');
    expect(by('motion.fast').category).toBeUndefined();
  });

  it('says why a file gives no tokens', async () => {
    const dir = await tokenDir();
    await writeFile(join(dir, 'broken.json'), '{');
    await writeFile(join(dir, 'plain.json'), JSON.stringify({ color: { value: '#fff' } }));
    const loaded = loadTokens(dir, ['missing.json', 'broken.json', 'plain.json'], (f) => `tokens/${f}`);
    expect(loaded.tokens).toEqual([]);
    expect(loaded.problems[0]).toBe("tokens/missing.json doesn't exist.");
    expect(loaded.problems[1]).toMatch(/^tokens\/broken\.json isn't JSON: /);
    expect(loaded.problems[2]).toBe('tokens/plain.json has no design tokens: a DTCG file gives each token a "$value".');
  });

  it('normalizes font families and shadows, so the same value written another way matches', () => {
    expect(fontFamilyText('"Inter", System-UI,  sans-serif')).toBe(fontFamilyText("Inter, system-ui, sans-serif"));
    expect(shadowText('0 1px 2px rgba(0, 0, 0, 0.2)')).toBe(shadowText('0px 1px 2px 0px #00000033'));
    expect(lengthPx('1.25rem')).toBe(20);
    expect(lengthPx({ value: 4, unit: 'px' })).toBe(4);
  });
});

describe('stylesheets', () => {
  it('reads declarations, custom properties and variables, past comments and strings', () => {
    const css = `/* color: red; */ :root { --gap: 8px; } a { content: "b { color: red }"; color: #fff; } @media (min-width: 1px) { a { margin: 0 } }`;
    const parsed = parseStylesheet(css, 'css');
    expect(parsed.problems).toEqual([]);
    expect(parsed.declarations.map((d) => [d.kind, d.property, d.value.trim()])).toEqual([
      ['custom', '--gap', '8px'],
      ['property', 'content', '"b { color: red }"'],
      ['property', 'color', '#fff'],
      ['property', 'margin', '0'],
    ]);
    expect(css.slice(parsed.declarations[2]!.offset).startsWith('#fff;')).toBe(true);
  });

  it('reads Sass and Less variables, nesting and // comments', () => {
    const scss = parseStylesheet(`$gap: 8px; // color: red;\n.a { &:hover { padding: $gap; } .b { margin: #{$gap}; } }`, 'scss');
    expect(scss.declarations.map((d) => [d.kind, d.property])).toEqual([['sass', '$gap'], ['property', 'padding'], ['property', 'margin']]);
    const less = parseStylesheet(`@gap: 8px;\n.a { padding: @gap; .mixin(); }`, 'less');
    expect(less.declarations.map((d) => [d.kind, d.property])).toEqual([['less', '@gap'], ['property', 'padding']]);
    // In CSS, // isn't a comment, and a URL's // never is.
    expect(parseStylesheet(`a { background: url(//x.png) #fff; }`, 'css').declarations[0]!.value.trim()).toBe('url(//x.png) #fff');
  });

  it('gives a problem for a block never closed, and keeps what it read', () => {
    const parsed = parseStylesheet(`a { color: #fff; b { margin: 4px;`, 'css');
    expect(parsed.problems.map((p) => p.message)).toEqual(['2 blocks are never closed.']);
    expect(parsed.declarations.map((d) => d.property)).toEqual(['color', 'margin']);
    expect(parseStylesheet(`a { color: #fff; } }`, 'css').problems[0]!.message).toBe('A "}" closes a block that was never opened.');
  });
});

describe('values', () => {
  const kinds = (property: string, value: string) => partsOf(property, value).map((p) => [p.text, p.role, literalKind(p)]);

  it("counts each part of a shorthand in that part's category", () => {
    expect(kinds('padding', '8px 0 1rem auto')).toEqual([
      ['8px', 'spacing', 'hardcoded'],
      ['0', 'spacing', 'neutral'],
      ['1rem', 'spacing', 'hardcoded'],
      ['auto', 'spacing', 'neutral'],
    ]);
    expect(kinds('border', '1px solid #ccc')).toEqual([
      ['1px', 'color', 'ignored'],
      ['solid', 'color', 'ignored'],
      ['#ccc', 'color', 'hardcoded'],
    ]);
    expect(kinds('font', 'italic 600 1rem/1.5 "Inter", sans-serif')).toEqual([
      ['600', 'font-weight', 'hardcoded'],
      ['1rem', 'font-size', 'hardcoded'],
      ['1.5', 'line-height', 'hardcoded'],
      ['"Inter", sans-serif', 'font-family', 'hardcoded'],
    ]);
    expect(kinds('border-radius', '4px / 50%')).toEqual([
      ['4px', 'radius', 'hardcoded'],
      ['50%', 'radius', 'neutral'],
    ]);
  });

  it("leaves out values that can't be a token, and properties it doesn't measure", () => {
    for (const [property, value] of [['color', 'currentColor'], ['color', 'inherit'], ['background-color', 'transparent'], ['margin', '10%'], ['margin', '50vh'], ['box-shadow', 'none'], ['font-weight', 'normal']]) {
      expect(kinds(property!, value!)[0]![2], `${property}: ${value}`).toBe('neutral');
    }
    expect(isMeasured('width')).toBe(false);
    expect(isMeasured('margin-inline-start')).toBe(true);
    expect(isMeasured('border-top-left-radius')).toBe(true);
  });

  it('finds the variables a value refers to, and values built at run time', () => {
    expect(referencesIn('var(--a, var(--b)) "var(--c)"', 'css')).toEqual([{ kind: 'custom', name: 'a' }, { kind: 'custom', name: 'b' }]);
    expect(referencesIn('$gap', 'scss')).toEqual([{ kind: 'sass', name: 'gap' }]);
    expect(referencesIn('$gap', 'css')).toEqual([]);
    expect(referencesIn('@gap', 'less')).toEqual([{ kind: 'less', name: 'gap' }]);
    expect(isDynamic('#{$gap}')).toBe(true);
    expect(isDynamic('v-bind(size)')).toBe(true);
    expect(isDynamic('8px')).toBe(false);
  });
});

describe('markup', () => {
  it('finds <style> blocks with their language, and static style attributes', () => {
    const html = `<!-- <style>a{}</style> --><p style="color: #fff">x</p><p :style="s"></p><script>const s = '<style>';</script><style lang="scss">a { b: c; }</style><style lang="stylus">a b</style>`;
    const found = scanMarkup(html);
    expect(found.attributes.map((a) => a.text)).toEqual(['color: #fff']);
    expect(found.sheets.map((s) => [s.syntax, s.text])).toEqual([['scss', 'a { b: c; }']]);
    expect(found.notRead.map((n) => n.lang)).toEqual(['stylus']);
    expect(html.slice(found.attributes[0]!.offset).startsWith('color: #fff')).toBe(true);
  });
});

describe('suggestions', () => {
  it('suggests an exact token, written the way the file writes tokens', async () => {
    const all = await tokens();
    expect(suggest('#5B2BD6', 'color', all, 'css', PREFIXES)).toEqual({ token: 'color.brand.primary', code: 'var(--failte-color-brand-primary)', value: '#5b2bd6', match: 'exact' });
    expect(suggest('16px', 'spacing', all, 'scss', PREFIXES)).toMatchObject({ token: 'space.4', code: '$failte-space-4', match: 'exact' });
    expect(suggest('8px', 'radius', all, 'less', PREFIXES)).toMatchObject({ token: 'radius.md', code: '@failte-radius-md', match: 'exact' });
    // An alias is suggested after the token it refers to.
    expect(suggest('#fff', 'color', all, 'css', PREFIXES)?.token).toBe('color.surface.default');
  });

  it('suggests the nearest token within the limit, with how far off it is', async () => {
    const all = await tokens();
    expect(suggest('#5b2bd7', 'color', all, 'css', PREFIXES)).toMatchObject({ token: 'color.brand.primary', match: 'nearest', measure: 'deltaE2000', difference: 0.1 });
    expect(suggest('17px', 'font-size', all, 'css', PREFIXES)).toMatchObject({ token: 'font.size.md', match: 'nearest', measure: 'px', difference: 1 });
    expect(suggest('9px', 'spacing', all, 'css', PREFIXES)).toMatchObject({ token: 'space.2', difference: 1 });
    // Past the limits, nothing.
    expect(suggest('#00ff00', 'color', all, 'css', PREFIXES)).toBeUndefined();
    expect(suggest('100px', 'spacing', all, 'css', PREFIXES)).toBeUndefined();
    expect(MAX_DELTA_E).toBe(10);
    expect(MAX_LENGTH_OFF).toBe(0.25);
    // Only among tokens of the same transparency.
    expect(suggest('rgba(0, 0, 0, 0.5)', 'color', all, 'css', PREFIXES)?.token).toBe('color.overlay');
    expect(suggest('#010101', 'color', all, 'css', PREFIXES)).toBeUndefined();
  });

  it('compares each kind of type value only with tokens of its kind', async () => {
    const all = await tokens();
    expect(suggest('0.5px', 'letter-spacing', all, 'css', PREFIXES)?.token).toBe('font.letter-spacing.wide');
    expect(suggest('0.5px', 'font-size', all, 'css', PREFIXES)).toBeUndefined();
    expect(suggest('700', 'font-weight', all, 'css', PREFIXES)?.token).toBe('font.weight.bold');
    expect(suggest('600', 'font-weight', all, 'css', PREFIXES)).toBeUndefined();
    expect(suggest('1.5', 'line-height', all, 'css', PREFIXES)?.token).toBe('font.line-height.normal');
    expect(suggest('1.4', 'line-height', all, 'css', PREFIXES)).toBeUndefined();
    expect(suggest("'Inter', system-ui, sans-serif", 'font-family', all, 'css', PREFIXES)?.token).toBe('font.family.sans');
    expect(suggest('Inter, sans-serif', 'font-family', all, 'css', PREFIXES)).toBeUndefined();
    expect(suggest('0 1px 2px rgba(0, 0, 0, 0.2)', 'shadow', all, 'css', PREFIXES)?.token).toBe('shadow.sm');
    expect(suggest('0 1px 3px rgba(0, 0, 0, 0.2)', 'shadow', all, 'css', PREFIXES)).toBeUndefined();
    // em depends on where it's used, so it's never compared.
    expect(suggest('1em', 'font-size', all, 'css', PREFIXES)).toBeUndefined();
  });
});

describe('measuring a repo', () => {
  async function measure(files: Record<string, string>) {
    const root = await mkdtemp(join(tmpdir(), 'measure-'));
    for (const [file, text] of Object.entries(files)) {
      await mkdir(dirname(join(root, file)), { recursive: true });
      await writeFile(join(root, file), text);
    }
    const assigned = Object.keys(files).sort().map((file) => ({ file, entries: ['web'] }));
    return measureTokens(root, assigned, await tokens(), PREFIXES, ['web']);
  }

  it('follows a variable to where it is set, and counts it there once', async () => {
    const { coverage, values } = await measure({
      'a.css': `:root { --gap: 12px; --bg: var(--failte-color-surface-default); --unused: #123456; --failte-space-2: 8px; }`,
      'b.css': `.a { padding: var(--gap); gap: var(--gap); background: var(--bg); color: var(--elsewhere); margin: var(--failte-space-2); }`,
    });
    expect(coverage.repo.spacing).toEqual({ tokens: 1, hardcoded: 1, unresolved: 0, coverage: 0.5 });
    expect(coverage.repo.color).toEqual({ tokens: 1, hardcoded: 0, unresolved: 1, coverage: 1 });
    expect(values.map((v) => [v.file, v.line, v.property, v.value, v.kind])).toEqual([
      ['a.css', 1, '--gap', '12px', 'hardcoded'],
      ['b.css', 1, 'color', 'var(--elsewhere)', 'unresolved'],
    ]);
    expect(coverage.entries.web).toEqual(coverage.repo);
  });

  it('reads Sass variables in their own file first, and follows interpolation when it can', async () => {
    const { values, coverage } = await measure({
      'a.scss': `$pad: 8px;\n.a { padding: $pad; margin: #{$pad}; gap: #{$gutter}; color: $failte-color-brand-primary; }`,
      'b.scss': `$pad: 4px;\n.b { padding: $pad; }`,
    });
    expect(values.map((v) => [v.file, v.line, v.value, v.kind, v.suggestion?.token])).toEqual([
      ['a.scss', 1, '8px', 'hardcoded', 'space.2'],
      ['a.scss', 2, '#{$gutter}', 'unresolved', undefined],
      ['b.scss', 1, '4px', 'hardcoded', undefined],
    ]);
    expect(coverage.repo.color.tokens).toBe(1);
  });

  it('reads markup, and warns about a <style> it can\'t read and a stylesheet with errors', async () => {
    const { values, diagnostics, coverage } = await measure({
      'index.html': `<p style="color: #5b2bd6">x</p>\n<style lang="stylus">a b</style>`,
      'broken.css': `a { margin: 8px;`,
      'readme.md': `color: #fff;`,
    });
    expect(coverage.files).toBe(2);
    expect(values.map((v) => [v.file, v.line, v.column, v.value])).toEqual([
      ['broken.css', 1, 13, '8px'],
      ['index.html', 1, 18, '#5b2bd6'],
    ]);
    expect(diagnostics.map((d) => d.message)).toEqual([
      'broken.css:1:17: A block is never closed. (1 problem). Styles in this file are counted but may be incomplete.',
      "index.html:2:1: a <style> block is written in stylus, so its values aren't counted.",
    ]);
  });
});

describe('the terminal line', () => {
  it("says why coverage wasn't measured only when the repo has stylesheets", () => {
    const reason = { measured: false as const, reason: 'The config has no "tokens" key naming the design tokens files.' };
    expect(tokenLine({ coverage: reason, values: [], diagnostics: [], hasStylesheets: true })).toBe(
      `Token coverage wasn't measured: The config has no "tokens" key naming the design tokens files. See the tokens guide.`,
    );
    expect(tokenLine({ coverage: reason, values: [], diagnostics: [], hasStylesheets: false })).toBeUndefined();
  });

  it('takes the Sass and Less prefixes from the CSS one', () => {
    expect(prefixesOf({ files: [], cssPrefix: '--ds-' })).toEqual({ css: '--ds-', sass: '$ds-', less: '@ds-' });
    expect(prefixesOf({ files: [], cssPrefix: '--ds-', sassPrefix: '$x-' })).toEqual({ css: '--ds-', sass: '$x-', less: '@ds-' });
  });
});

describe('the tokens key', () => {
  const problems = (tokens: unknown) => {
    try {
      checkConfig({ platforms: { react: { packages: ['@failte/ds-react'] } }, tokens }, 'ds-scanner.config.json');
      return [];
    } catch (error) {
      return String((error as Error).message).split('\n');
    }
  };

  it('needs files, and prefixes that start with their sigil', () => {
    expect(problems({ files: ['tokens.json'], cssPrefix: '--failte-', sassPrefix: '$failte-', lessPrefix: '@failte-' })).toEqual([]);
    expect(problems({}).join('\n')).toContain('tokens needs "files"');
    expect(problems({ files: [] }).join('\n')).toContain('tokens.files must be a list of paths to DTCG files.');
    expect(problems({ files: ['t.json'], cssPrefix: 'failte-' }).join('\n')).toContain('tokens.cssPrefix must start with --, such as "--failte-".');
    expect(problems({ files: ['t.json'], sassPrefix: 'failte-' }).join('\n')).toContain('tokens.sassPrefix must start with $');
    expect(problems('tokens.json').join('\n')).toContain('"tokens" must be an object with "files".');
  });
});

describe('scanning', () => {
  async function scanRepo(config: object) {
    const root = await mkdtemp(join(tmpdir(), 'tokens-scan-'));
    const repo = join(root, 'web');
    await mkdir(join(repo, 'src'), { recursive: true });
    await writeFile(join(repo, 'ds-scanner.config.json'), JSON.stringify({ platforms: { react: { packages: ['@failte/ds-react'] } }, ...config }));
    await writeFile(join(repo, 'src/app.css'), 'a { color: #5b2bd6; }');
    await writeFile(join(repo, 'tokens.json'), JSON.stringify(TOKENS_JSON));
    const io = fakeIo();
    await main(['scan', repo, '--out', join(root, 'out')], io);
    const snapshot = JSON.parse(await readFile(join(root, 'out/web/snapshot.json'), 'utf8'));
    const values = await readFile(join(root, 'out/web/values.jsonl'), 'utf8');
    return { out: io.out(), snapshot, values };
  }

  it("says why coverage wasn't measured, in the terminal and the snapshot", async () => {
    const { out, snapshot, values } = await scanRepo({});
    expect(out).toContain(`Token coverage wasn't measured: The config has no "tokens" key naming the design tokens files. See the tokens guide.`);
    expect(snapshot.tokenCoverage).toEqual({ measured: false, reason: 'The config has no "tokens" key naming the design tokens files.' });
    expect(values).toBe('');
  });

  it('warns about a tokens file it can\'t read, and measures with the rest', async () => {
    const { out, snapshot, values } = await scanRepo({ tokens: { files: ['missing.json', 'tokens.json'], cssPrefix: '--failte-' } });
    // Named from the folder as it was passed to scan.
    expect(out).toMatch(/Warning: Token coverage: \S+[\\/]web[\\/]missing\.json doesn't exist\./);
    expect(out).toContain('Token coverage 0.0% (color 0.0%); 1 hardcoded value; see values.jsonl.');
    expect(snapshot.tokenCoverage.measured).toBe(true);
    expect(JSON.parse(values.split('\n')[0]!)).toMatchObject({ file: 'src/app.css', line: 1, column: 12, value: '#5b2bd6', suggestion: { token: 'color.brand.primary', match: 'exact' }, repo: 'web' });
  });
});
