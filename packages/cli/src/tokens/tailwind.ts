/**
 * Tailwind: its theme, read without running anything, and its utility classes, each turned
 * into the CSS value it sets, so token coverage can count them like any other style value.
 *
 * Tailwind 3's theme is its `tailwind.config.*`, with its presets, over Tailwind's default theme.
 * Tailwind 4's is the `@theme` blocks of the CSS that imports `tailwindcss`, and the files it
 * imports, over Tailwind 4's default theme. Both default themes ship with the CLI, in vendor/.
 */
import type { Diagnostic } from 'ds-scanner-contract';
import { existsSync, readFileSync } from 'node:fs';
import { join, posix } from 'node:path';
import { fileURLToPath } from 'node:url';
import { readText } from '../parse/typescript.js';
import { isColorLiteral } from './color.js';
import type { DesignToken } from './dtcg.js';
import type { CodeStyleReader, Plain, Where } from './script.js';

// vendor/ sits next to src/ and dist/, so the same relative path works in both.
const VENDORED = fileURLToPath(new URL('../../vendor/tailwind-themes.json', import.meta.url));
const CONFIG_NAMES = ['tailwind.config.js', 'tailwind.config.cjs', 'tailwind.config.mjs', 'tailwind.config.ts', 'tailwind.config.mts', 'tailwind.config.cts'];
const ENTRY = /@import\s+(?:url\()?\s*["']tailwindcss["']/;

/** What a key of the theme is set to. */
export type ThemeValue =
  | { kind: 'literal'; text: string }
  | { kind: 'token'; token: DesignToken }
  /** Refers to a CSS variable, such as `var(--failte-space-2)`: followed as CSS is. */
  | { kind: 'css'; text: string }
  | { kind: 'unknown'; text: string };

/** One of the theme's keys, by Tailwind 3's name for it: `colors`, `spacing`, `padding`, `fontSize`. */
interface Namespace {
  values: Map<string, ThemeValue>;
  /** Set by the app, rather than extending the namespace it falls back on: `padding` replaces `spacing`. */
  replaces: boolean;
  /** Where the namespace has something that can't be read without running the config. */
  partial?: Where;
}

export interface TailwindSetup {
  /** The folder it styles, from the repo's root: `apps/web`, or `` for the whole repo. */
  root: string;
  version: 3 | 4;
  /** Tailwind 3's `prefix: 'tw-'`, or Tailwind 4's `prefix(tw)`, written `tw:`. */
  prefix: string;
  theme: Map<string, Namespace>;
}

/** What a utility sets: the CSS property, and the theme keys looked in, in order. */
interface Candidate {
  property: string;
  keys: string[];
  /** For an arbitrary value, whether it's this candidate's: a color for a color utility. */
  takes: (value: string, hint?: string) => boolean;
  /** The type hint an arbitrary value needs to be this candidate, when the utility has others first. */
  hint?: string;
}

interface Utility {
  root: string;
  candidates: Candidate[];
  negative?: boolean;
  /** Whether the root alone is a class: `rounded`, `shadow`. */
  bare?: boolean;
}

const isColor = (v: string, hint?: string) => hint === 'color' || (!hint && (isColorLiteral(v) || /^(var|rgb|hsl|oklch|color-mix)\(/i.test(v)));
const isLength = (v: string, hint?: string) => hint === 'length' || (!hint && /^(-?[\d.]+(px|rem|em|%|vh|vw|ch)?|calc\(.*|var\(.*|clamp\(.*|min\(.*|max\(.*)$/i.test(v));
const any = () => true;
const color = (property: string, ...keys: string[]): Candidate => ({ property, keys: [...keys, 'colors'], takes: isColor });
const spacing = (property: string, key: string): Candidate => ({ property, keys: [key, 'spacing'], takes: isLength });

const UTILITIES: Utility[] = [
  ...(
    [
      ['p', 'padding'], ['px', 'padding-inline'], ['py', 'padding-block'], ['pt', 'padding-top'], ['pr', 'padding-right'], ['pb', 'padding-bottom'],
      ['pl', 'padding-left'], ['ps', 'padding-inline-start'], ['pe', 'padding-inline-end'],
    ] as const
  ).map(([root, property]) => ({ root, candidates: [spacing(property, 'padding')] })),
  ...(
    [
      ['m', 'margin'], ['mx', 'margin-inline'], ['my', 'margin-block'], ['mt', 'margin-top'], ['mr', 'margin-right'], ['mb', 'margin-bottom'],
      ['ml', 'margin-left'], ['ms', 'margin-inline-start'], ['me', 'margin-inline-end'],
    ] as const
  ).map(([root, property]) => ({ root, negative: true, candidates: [spacing(property, 'margin')] })),
  { root: 'gap', candidates: [spacing('gap', 'gap')] },
  { root: 'gap-x', candidates: [spacing('column-gap', 'gap')] },
  { root: 'gap-y', candidates: [spacing('row-gap', 'gap')] },
  { root: 'space-x', negative: true, candidates: [spacing('margin-inline-start', 'space')] },
  { root: 'space-y', negative: true, candidates: [spacing('margin-top', 'space')] },
  { root: 'inset', negative: true, candidates: [spacing('inset', 'inset')] },
  { root: 'inset-x', negative: true, candidates: [spacing('inset-inline', 'inset')] },
  { root: 'inset-y', negative: true, candidates: [spacing('inset-block', 'inset')] },
  { root: 'bg', candidates: [color('background-color', 'backgroundColor')] },
  {
    root: 'text',
    candidates: [color('color', 'textColor'), { property: 'font-size', keys: ['fontSize'], takes: isLength, hint: 'length' }],
  },
  ...['border', 'border-x', 'border-y', 'border-t', 'border-r', 'border-b', 'border-l', 'border-s', 'border-e'].map((root) => ({
    root,
    bare: true,
    candidates: [color({ 'border-x': 'border-inline-color', 'border-y': 'border-block-color', 'border-t': 'border-top-color', 'border-r': 'border-right-color', 'border-b': 'border-bottom-color', 'border-l': 'border-left-color', 'border-s': 'border-inline-start-color', 'border-e': 'border-inline-end-color' }[root] ?? 'border-color', 'borderColor')],
  })),
  { root: 'divide', candidates: [color('border-color', 'divideColor', 'borderColor')] },
  { root: 'outline', bare: true, candidates: [color('outline-color', 'outlineColor')] },
  { root: 'ring', bare: true, candidates: [color('outline-color', 'ringColor')] },
  { root: 'ring-offset', candidates: [color('outline-color', 'ringOffsetColor')] },
  { root: 'caret', candidates: [color('caret-color', 'caretColor')] },
  { root: 'accent', candidates: [color('accent-color', 'accentColor')] },
  { root: 'fill', candidates: [color('fill', 'fill')] },
  { root: 'stroke', candidates: [color('stroke', 'stroke')] },
  { root: 'decoration', candidates: [color('text-decoration-color', 'textDecorationColor')] },
  { root: 'placeholder', candidates: [color('color', 'placeholderColor')] },
  ...['from', 'via', 'to'].map((root) => ({ root, candidates: [color('background-color', 'gradientColorStops')] })),
  {
    root: 'font',
    candidates: [
      { property: 'font-weight', keys: ['fontWeight'], takes: (v: string, hint?: string) => hint === 'number' || (!hint && /^\d+$/.test(v)) },
      { property: 'font-family', keys: ['fontFamily'], takes: any, hint: 'family-name' },
    ],
  },
  // Tailwind 4's `leading-6` is a multiple of the spacing step.
  { root: 'leading', candidates: [{ property: 'line-height', keys: ['lineHeight', 'spacing'], takes: any }] },
  { root: 'tracking', negative: true, candidates: [{ property: 'letter-spacing', keys: ['letterSpacing'], takes: any }] },
  ...['rounded', 'rounded-s', 'rounded-e', 'rounded-t', 'rounded-r', 'rounded-b', 'rounded-l', 'rounded-ss', 'rounded-se', 'rounded-ee', 'rounded-es', 'rounded-tl', 'rounded-tr', 'rounded-br', 'rounded-bl'].map(
    (root) => ({ root, bare: true, candidates: [{ property: 'border-radius', keys: ['borderRadius'], takes: any }] }),
  ),
  {
    root: 'shadow',
    bare: true,
    candidates: [{ property: 'box-shadow', keys: ['boxShadow'], takes: (v: string, hint?: string) => hint === 'shadow' || (!hint && !isColor(v)) }, color('color', 'boxShadowColor')],
  },
].sort((a, b) => b.root.length - a.root.length);

/** Tailwind 3's config keys for Tailwind 4's theme namespaces, and the vendored themes'. */
const V4_NAMESPACES: [string, string][] = [
  ['font-weight', 'fontWeight'], ['color', 'colors'], ['spacing', 'spacing'], ['text', 'fontSize'], ['font', 'fontFamily'],
  ['leading', 'lineHeight'], ['tracking', 'letterSpacing'], ['radius', 'borderRadius'], ['shadow', 'boxShadow'],
];
const KEYWORDS = new Set(['transparent', 'current', 'inherit', 'currentColor', 'auto', 'none', 'full', 'screen', 'initial']);

let vendored: Record<'3' | '4', Record<string, Record<string, string>>> | undefined;

function defaults(version: 3 | 4): Map<string, Namespace> {
  vendored ??= JSON.parse(readFileSync(VENDORED, 'utf8')) as Record<'3' | '4', Record<string, Record<string, string>>>;
  const theme = new Map<string, Namespace>();
  for (const [name, key] of V4_NAMESPACES) {
    const values = new Map(Object.entries(vendored[String(version) as '3' | '4'][name] ?? {}).map(([k, v]) => [k, valueOf(v)]));
    if (key === 'spacing' && version === 4) values.set('px', { kind: 'literal', text: '1px' });
    theme.set(key, { values, replaces: false });
  }
  return theme;
}

function valueOf(text: string): ThemeValue {
  return /var\(/.test(text) ? { kind: 'css', text } : { kind: 'literal', text };
}

/** The Tailwind setups of a repo: each config of Tailwind 3, and each folder whose CSS imports Tailwind 4. */
export function findSetups(root: string, files: readonly string[], reader: CodeStyleReader): { setups: TailwindSetup[]; diagnostics: Diagnostic[] } {
  const diagnostics: Diagnostic[] = [];
  const setups = new Map<string, TailwindSetup>();
  const dirs = new Set<string>();
  for (const file of files) for (let dir = posix.dirname(file); ; dir = posix.dirname(dir)) {
    if (dirs.has(dir)) break;
    dirs.add(dir);
    if (dir === '.') break;
  }
  const rel = (dir: string, name: string) => (dir === '.' ? name : `${dir}/${name}`);

  // Tailwind 4: a stylesheet that imports it, for the package it's in.
  const entries = new Map<string, { file: string; text: string }[]>();
  for (const file of files) {
    if (!/\.(css|pcss|scss)$/i.test(file)) continue;
    const text = readText(join(root, file));
    if (typeof text !== 'string' || !ENTRY.test(text)) continue;
    let dir = posix.dirname(file);
    while (dir !== '.' && !existsSync(join(root, dir, 'package.json'))) dir = posix.dirname(dir);
    entries.set(dir, [...(entries.get(dir) ?? []), { file, text }]);
  }
  for (const [dir, found] of entries) {
    const setup: TailwindSetup = { root: dir === '.' ? '' : dir, version: 4, prefix: '', theme: defaults(4) };
    for (const { file, text } of found) {
      const prefix = /@import\s+["']tailwindcss["'][^;]*\bprefix\((\w+)\)/.exec(text)?.[1];
      if (prefix) setup.prefix = `${prefix}:`;
      readThemeCss(root, file, text, setup, new Set());
    }
    resolveAliases(setup);
    setups.set(setup.root, setup);
  }

  // Tailwind 3: a config, unless the Tailwind installed there is 4.
  for (const dir of [...dirs].sort()) {
    const config = CONFIG_NAMES.map((n) => rel(dir, n)).find((f) => existsSync(join(root, f)));
    const key = dir === '.' ? '' : dir;
    if (!config || setups.has(key) || installedMajor(root, dir) === 4) continue;
    const setup: TailwindSetup = { root: key, version: 3, prefix: '', theme: defaults(3) };
    const value = reader.readExport(config);
    if (value?.t !== 'obj') {
      diagnostics.push({ level: 'warning', message: `${config}: Tailwind's config can't be read without running it, so classes that use its theme are unresolved.`, file: config });
      // The config may replace any of the default theme, so none of it is known.
      for (const ns of setup.theme.values()) {
        ns.values.clear();
        ns.partial = { file: config, offset: 0, text: '' };
      }
    } else {
      applyConfig(setup, value, 0);
      // One warning for each place that can't be read, naming the theme keys it leaves unknown.
      const places = new Map<string, { at: Where; names: string[] }>();
      for (const [name, ns] of setup.theme) {
        if (!ns.partial) continue;
        const key = `${ns.partial.file}:${ns.partial.offset}`;
        places.set(key, { at: ns.partial, names: [...(places.get(key)?.names ?? []), `theme.${name}`] });
      }
      for (const { at, names } of places.values()) {
        const text = readText(join(root, at.file));
        const { line, column } = positionIn(typeof text === 'string' ? text : '', at.offset);
        const keys = names.length === 1 ? names[0]! : `${names.slice(0, -1).join(', ')} and ${names[names.length - 1]}`;
        diagnostics.push({
          level: 'warning',
          message: `${at.file}:${line}:${column}: Tailwind's ${keys} can't be read without running the config (${at.text}), so classes that use ${names.length === 1 ? 'it' : 'them'} are unresolved.`,
          file: at.file,
          line,
          column,
        });
      }
    }
    setups.set(key, setup);
  }
  return { setups: [...setups.values()].sort((a, b) => b.root.length - a.root.length), diagnostics };
}

/** The setup that styles a file: the one whose folder is nearest above it. */
export function setupFor(file: string, setups: readonly TailwindSetup[]): TailwindSetup | undefined {
  return setups.find((s) => s.root === '' || file.startsWith(`${s.root}/`));
}

function installedMajor(root: string, dir: string): number | undefined {
  for (let d = dir; ; d = posix.dirname(d)) {
    const at = d === '.' ? '' : d;
    const installed = readText(join(root, at, 'node_modules', 'tailwindcss', 'package.json'));
    if (typeof installed === 'string') {
      const version = /"version"\s*:\s*"(\d+)/.exec(installed)?.[1];
      if (version) return Number(version);
    }
    const manifest = readText(join(root, at, 'package.json'));
    if (typeof manifest === 'string') {
      const range = /"tailwindcss"\s*:\s*"[^\d"]*(\d+)/.exec(manifest)?.[1];
      if (range) return Number(range);
    }
    if (d === '.') return undefined;
  }
}

/** A Tailwind 3 config's theme, after its presets'. */
function applyConfig(setup: TailwindSetup, config: Plain & { t: 'obj' }, depth: number): void {
  if (depth > 8) return;
  const get = (key: string) => config.entries.filter(([k]) => k === key).pop()?.[1];
  const presets = get('presets');
  if (presets?.t === 'arr') for (const p of presets.items) if (p.t === 'obj') applyConfig(setup, p, depth + 1);
  const prefix = get('prefix');
  if (prefix?.t === 'lit') setup.prefix = String(prefix.value);
  const theme = get('theme');
  if (!theme) return;
  if (theme.t !== 'obj') {
    for (const ns of setup.theme.values()) ns.partial = theme.t === 'unknown' ? theme.at : undefined;
    return;
  }
  for (const [key, value] of theme.entries) {
    if (key === 'extend') {
      if (value.t === 'obj') for (const [k, v] of value.entries) setNamespace(setup, k, v, false);
      continue;
    }
    setNamespace(setup, key, value, true);
  }
}

function setNamespace(setup: TailwindSetup, key: string, value: Plain, replace: boolean): void {
  const ns: Namespace = replace || !setup.theme.has(key) ? { values: new Map(), replaces: replace } : setup.theme.get(key)!;
  if (value.t === 'unknown') ns.partial = value.at;
  else flatten(value, '', ns);
  setup.theme.set(key, ns);
}

/** A theme object's values by Tailwind's key: `primary`, `brand-primary`, `DEFAULT` as the bare key. */
function flatten(value: Plain, prefix: string, ns: Namespace): void {
  const key = prefix;
  if (value.t === 'obj') {
    if (value.partial) ns.partial ??= value.partial;
    // fontSize's `[size, { lineHeight }]` is written as an object only in Tailwind 3's tuples, below.
    for (const [k, v] of value.entries) flatten(v, k === 'DEFAULT' ? prefix : prefix ? `${prefix}-${k}` : k, ns);
    return;
  }
  if (value.t === 'lit') ns.values.set(key, valueOf(String(value.value)));
  else if (value.t === 'tok') ns.values.set(key, { kind: 'token', token: value.token });
  else if (value.t === 'arr') {
    const [first, second] = value.items;
    if (first && second?.t === 'obj') flatten(first, prefix, ns);
    else if (value.items.every((i) => i.t === 'lit')) ns.values.set(key, valueOf(value.items.map((i) => String((i as { value: string | number }).value)).join(', ')));
    else ns.values.set(key, { kind: 'unknown', text: key });
  } else {
    ns.values.set(key, { kind: 'unknown', text: value.at.text });
    ns.partial ??= value.at;
  }
}

/** Tailwind 4's `@theme` blocks, in a stylesheet and those it imports. */
function readThemeCss(root: string, file: string, text: string, setup: TailwindSetup, seen: Set<string>): void {
  if (seen.has(file)) return;
  seen.add(file);
  const clean = text.replace(/\/\*[\s\S]*?\*\//g, (c) => ' '.repeat(c.length));
  for (const m of clean.matchAll(/@import\s+(?:url\()?\s*["']([^"']+)["']/g)) {
    const spec = m[1]!;
    if (spec === 'tailwindcss' || spec.startsWith('tailwindcss/')) continue;
    const target = spec.startsWith('.') ? posix.normalize(posix.join(posix.dirname(file), spec)) : packageFile(root, file, spec);
    const imported = target ? readText(join(root, target)) : undefined;
    if (target && typeof imported === 'string') readThemeCss(root, target, imported, setup, seen);
  }
  for (const m of clean.matchAll(/@theme\b[^{]*\{/g)) {
    let depth = 1;
    let i = m.index + m[0].length;
    const start = i;
    while (i < clean.length && depth > 0) {
      if (clean[i] === '{') depth++;
      else if (clean[i] === '}') depth--;
      i++;
    }
    const body = clean.slice(start, i - 1);
    for (const d of body.matchAll(/--([\w.*-]+)\s*:\s*([^;]+);/g)) {
      const name = d[1]!;
      const value = d[2]!.replace(/\s+/g, ' ').trim();
      if (name === '*' && value === 'initial') {
        for (const ns of setup.theme.values()) ns.values.clear();
        continue;
      }
      const found = V4_NAMESPACES.find(([n]) => name === n || name === `${n}-*` || name.startsWith(`${n}-`));
      if (!found || name.slice(found[0].length).includes('--')) continue;
      const ns = setup.theme.get(found[1])!;
      if (name === `${found[0]}-*`) {
        if (value === 'initial') ns.values.clear();
        continue;
      }
      ns.values.set(name === found[0] ? '' : name.slice(found[0].length + 1), valueOf(value));
    }
  }
}

/** A Tailwind 4 theme value that's another theme variable, such as `var(--color-blue-500)`, is that variable's value. */
function resolveAliases(setup: TailwindSetup): void {
  const byVariable = new Map<string, ThemeValue>();
  for (const [name, key] of V4_NAMESPACES) for (const [k, v] of setup.theme.get(key)!.values) byVariable.set(k === '' ? name : `${name}-${k}`, v);
  for (const ns of setup.theme.values()) {
    for (const [k, v] of ns.values) {
      const alias = v.kind === 'css' ? /^var\(--([\w-]+)\)$/.exec(v.text)?.[1] : undefined;
      const target = alias ? byVariable.get(alias) : undefined;
      if (target && target !== v) ns.values.set(k, target);
    }
  }
}

function packageFile(root: string, from: string, spec: string): string | undefined {
  const parts = spec.split('/');
  const name = spec.startsWith('@') ? parts.slice(0, 2).join('/') : parts[0]!;
  const sub = parts.slice(spec.startsWith('@') ? 2 : 1).join('/');
  for (let dir = posix.dirname(from); ; dir = posix.dirname(dir)) {
    const pkg = posix.join(dir === '.' ? '' : dir, 'node_modules', name);
    if (existsSync(join(root, pkg, 'package.json'))) {
      if (sub) return posix.join(pkg, sub);
      const manifest = readText(join(root, pkg, 'package.json'));
      const style = typeof manifest === 'string' ? /"style"\s*:\s*"([^"]+)"/.exec(manifest)?.[1] : undefined;
      return style ? posix.join(pkg, style) : undefined;
    }
    if (dir === '.') return undefined;
  }
}

function positionIn(text: string, offset: number): { line: number; column: number } {
  const before = text.slice(0, offset);
  const line = before.split('\n').length;
  return { line, column: offset - before.lastIndexOf('\n') };
}

/** A class as Tailwind reads it. */
export interface ResolvedClass {
  /** The CSS property it sets, for its category. */
  property: string;
  value: ThemeValue;
  /** An arbitrary value, `p-[13px]`: where its text starts in the class. */
  arbitraryAt?: number;
  /** The class to write for a token instead. */
  write: (token: DesignToken) => { code: string };
}

/** A class's variants, important mark, negative sign and utility, split as Tailwind does. */
function split(word: string, setup: TailwindSetup): { lead: string; utility: string; negative: boolean; tail: string } | undefined {
  const segments: string[] = [];
  let depth = 0;
  let from = 0;
  for (let i = 0; i < word.length; i++) {
    const c = word[i];
    if (c === '[' || c === '(') depth++;
    else if (c === ']' || c === ')') depth--;
    else if (c === ':' && depth === 0) {
      segments.push(word.slice(from, i + 1));
      from = i + 1;
    }
  }
  let utility = word.slice(from);
  let lead = segments.join('');
  if (setup.version === 4 && setup.prefix && !lead.startsWith(setup.prefix)) return undefined;
  let tail = '';
  if (utility.endsWith('!')) {
    utility = utility.slice(0, -1);
    tail = '!';
  }
  if (utility.startsWith('!')) {
    utility = utility.slice(1);
    lead += '!';
  }
  const negative = utility.startsWith('-');
  if (negative) utility = utility.slice(1);
  if (setup.version === 3 && setup.prefix) {
    if (!utility.startsWith(setup.prefix)) return undefined;
    utility = utility.slice(setup.prefix.length);
  }
  return { lead, utility, negative, tail };
}

/** What a class sets, or undefined when it isn't a utility token coverage counts. */
export function resolveClass(word: string, setup: TailwindSetup, cssPrefix: string, exactToken: (text: string, property: string) => DesignToken | undefined): ResolvedClass | undefined {
  const parts = split(word, setup);
  if (!parts) return undefined;
  const { lead, utility, negative, tail } = parts;
  const found = UTILITIES.find((u) => utility === u.root || utility.startsWith(`${u.root}-`));
  if (!found || (negative && !found.negative)) return undefined;
  let rest = utility === found.root ? undefined : utility.slice(found.root.length + 1);
  if (rest === undefined && !found.bare) return undefined;
  const before = word.length - tail.length - (rest?.length ?? 0);
  const v3prefix = setup.version === 3 ? setup.prefix : '';

  const writer = (candidate: Candidate, first: boolean) => (token: DesignToken) => {
    const key = keyFor(setup, candidate, token, cssPrefix, exactToken, Boolean(found.bare));
    const sign = negative ? '-' : '';
    if (key !== undefined) return { code: `${lead}${sign}${v3prefix}${found.root}${key ? `-${key}` : ''}${tail}` };
    const hint = first || !candidate.hint ? '' : `${candidate.hint}:`;
    const value = setup.version === 4 ? `(${hint}${cssPrefix}${token.name})` : `[${hint}var(${cssPrefix}${token.name})]`;
    return { code: `${lead}${sign}${v3prefix}${found.root}-${value}${tail}` };
  };

  // An arbitrary value: `p-[13px]`, `bg-[#333]/50`, or Tailwind 4's `p-(--gap)`.
  const arbitrary = rest ? /^(\[(.+)\]|\((.+)\))(\/[\w.[\]]+)?$/.exec(rest) : undefined;
  if (arbitrary && rest) {
    let inner = (arbitrary[2] ?? arbitrary[3])!;
    let offset = before + 1;
    const typed = /^([a-z-]+):(?!\/)/.exec(inner);
    const hint = typed?.[1];
    if (typed) {
      inner = inner.slice(typed[0].length);
      offset += typed[0].length;
    }
    if (arbitrary[3]) inner = `var(${inner})`;
    const text = inner.replace(/_/g, ' ');
    const i = found.candidates.findIndex((c) => c.takes(text, hint));
    if (i < 0) return undefined;
    const candidate = found.candidates[i]!;
    return {
      property: candidate.property,
      value: /var\(/.test(text) ? { kind: 'css', text } : { kind: 'literal', text },
      ...(arbitrary[3] ? {} : { arbitraryAt: offset }),
      write: writer(candidate, i === 0),
    };
  }

  // A key in the theme, in the first candidate that has it; when none does, unresolved if one can't be read.
  let unknown: { candidate: Candidate; first: boolean } | undefined;
  for (const [i, candidate] of found.candidates.entries()) {
    let key = rest ?? '';
    // An opacity modifier, `bg-primary/50`, on a color; a line height, `text-sm/6`, on a size.
    if (/\//.test(key) && (candidate.takes === isColor || candidate.property === 'font-size')) key = key.slice(0, key.lastIndexOf('/'));
    if (KEYWORDS.has(key)) return undefined;
    const value = lookup(setup, candidate, key);
    if (value === 'partial') unknown ??= { candidate, first: i === 0 };
    else if (value) return { property: candidate.property, value, write: writer(candidate, i === 0) };
  }
  return unknown && { property: unknown.candidate.property, value: { kind: 'unknown', text: word }, write: writer(unknown.candidate, unknown.first) };
}

/** A key's value in the namespaces a candidate looks in, `partial` when it may be in one that can't be read. */
function lookup(setup: TailwindSetup, candidate: Candidate, key: string): ThemeValue | 'partial' | undefined {
  let partial = false;
  for (const name of candidate.keys) {
    const ns = setup.theme.get(name);
    if (!ns) continue;
    const value = ns.values.get(key);
    if (value) return value;
    // Tailwind 4's spacing is a step: `p-4` is 4 times `--spacing`.
    if (name === 'spacing' && candidate.property === 'line-height' && setup.version === 3) continue;
    if (name === 'spacing' && setup.version === 4 && /^\d+(\.\d+)?$/.test(key) && Number(key) % 0.25 === 0) {
      const step = ns.values.get('');
      // A step that's a token makes every multiple of it a use of the token.
      if (step?.kind === 'token') return step;
      if (step?.kind === 'literal') {
        const m = /^(-?[\d.]+)([a-z%]*)$/.exec(step.text);
        if (m) return { kind: 'literal', text: `${Number((Number(m[1]) * Number(key)).toFixed(4))}${m[2]}` };
      }
      if (step) return { kind: 'unknown', text: key };
    }
    if (ns.partial) partial = true;
    if (ns.replaces) break;
  }
  return partial ? 'partial' : undefined;
}

/** The theme key that gives a token, in a candidate's namespaces, or undefined when there's none. */
function keyFor(setup: TailwindSetup, candidate: Candidate, token: DesignToken, cssPrefix: string, exactToken: (text: string, property: string) => DesignToken | undefined, bare: boolean): string | undefined {
  for (const name of candidate.keys) {
    const ns = setup.theme.get(name);
    if (!ns) continue;
    for (const [key, value] of ns.values) {
      // The bare key is a class only for a utility such as `rounded`; Tailwind 4's spacing keeps its step there.
      if (key === '' && !bare) continue;
      if (value.kind === 'token' && value.token.path === token.path) return key;
      if (value.kind === 'css' && value.text.replace(/\s+/g, '') === `var(${cssPrefix}${token.name})`) return key;
      if (value.kind === 'literal' && exactToken(value.text, candidate.property)?.path === token.path) return key;
    }
    if (ns.replaces) break;
  }
  if (setup.version === 4 && candidate.keys.includes('spacing')) {
    const step = setup.theme.get('spacing')?.values.get('');
    const px = token.value?.kind === 'length' ? token.value.px : undefined;
    const base = step?.kind === 'literal' ? /^([\d.]+)(px|rem)$/.exec(step.text) : undefined;
    if (px !== undefined && base) {
      const n = px / (Number(base[1]) * (base[2] === 'rem' ? 16 : 1));
      if (Number.isFinite(n) && n > 0 && Math.abs(n * 4 - Math.round(n * 4)) < 1e-9) return String(Number(n.toFixed(2)));
    }
  }
  return undefined;
}

/** The utility a class built at run time starts with, such as `p-` in `p-${size}`, and the property it sets. */
export function dynamicClass(word: string, setup: TailwindSetup): string | undefined {
  const at = word.indexOf('${');
  if (at <= 0) return undefined;
  const parts = split(word.slice(0, at), setup);
  if (!parts || !parts.utility.endsWith('-')) return undefined;
  const root = parts.utility.slice(0, -1);
  return UTILITIES.find((u) => u.root === root)?.candidates[0]!.property;
}

/** The classes in a list, each at its offset in the text. */
export function classWords(text: string): { word: string; offset: number }[] {
  return [...text.matchAll(/\S+/g)].map((m) => ({ word: m[0], offset: m.index }));
}

/** `@apply p-4 bg-primary;` in a stylesheet: the classes, each at its offset in the text. */
export function appliedClasses(text: string): { word: string; offset: number }[] {
  const clean = text.replace(/\/\*[\s\S]*?\*\//g, (c) => ' '.repeat(c.length));
  return [...clean.matchAll(/@apply\s+([^;}]+)/g)].flatMap((m) => {
    const start = m.index + m[0].length - m[1]!.length;
    return classWords(m[1]!).filter((w) => w.word !== '!important').map((w) => ({ word: w.word, offset: start + w.offset }));
  });
}
