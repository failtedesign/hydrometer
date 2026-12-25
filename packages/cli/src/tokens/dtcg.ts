/**
 * Reads a design system's tokens from W3C Design Tokens (DTCG) JSON files: the format
 * Style Dictionary, Tokens Studio and Figma variables export. Both the 2025.10 format, where a
 * color is an object and a dimension is `{ value, unit }`, and the earlier drafts, where both are
 * strings, are read.
 */
import { readFileSync } from 'node:fs';
import { hexOf, parseColor, type Rgba } from './color.js';

/** What token coverage measures. */
export const CATEGORIES = ['color', 'spacing', 'type', 'radius', 'shadow'] as const;
export type Category = (typeof CATEGORIES)[number];

/** A token's value, in a form a written value can be compared with. */
export type TokenValue =
  | { kind: 'color'; rgba: Rgba }
  | { kind: 'length'; px: number }
  | { kind: 'number'; n: number }
  /** A font family list or a shadow, normalized, compared only as a whole. */
  | { kind: 'text'; text: string };

export interface DesignToken {
  /** The token's path in the file, joined with dots: `color.brand.primary`. */
  path: string;
  /** Its path joined with `-`, as it's named in code after the prefix: `color-brand-primary`. */
  name: string;
  /** The DTCG `$type`, given or inherited from a group. */
  type: string;
  /** What it's for, from its type and, for dimensions and numbers, its path. Undefined for types not measured, such as duration. */
  category?: Category;
  /** Its value resolved through aliases; undefined when it can't be compared, such as an oklch color. */
  value?: TokenValue;
  /** Its value as it's shown in suggestions: `#5b2bd6`, `16px`. */
  shown?: string;
  /** Set when its value is another token's, `{color.surface.default}`: the token it refers to. */
  alias?: string;
}

export interface LoadedTokens {
  tokens: DesignToken[];
  /** Each file that couldn't be used, and why. */
  problems: string[];
}

/** Reads every file's tokens. `files` are paths relative to `base`; `shownBase` is how messages name `base`. */
export function loadTokens(base: string, files: string[], shown: (file: string) => string = (f) => f): LoadedTokens {
  const tokens: DesignToken[] = [];
  const problems: string[] = [];
  const raw = new Map<string, { type?: string; value: unknown }>();
  for (const file of files) {
    let json: unknown;
    try {
      json = JSON.parse(readFileSync(`${base}/${file}`, 'utf8'));
    } catch (error) {
      const code = (error as NodeJS.ErrnoException).code;
      problems.push(`${shown(file)} ${code === 'ENOENT' ? "doesn't exist" : code ? `couldn't be read (${code})` : `isn't JSON: ${(error as Error).message}`}.`);
      continue;
    }
    const before = raw.size;
    if (isObject(json)) collect(json, [], undefined, raw);
    if (raw.size === before) problems.push(`${shown(file)} has no design tokens: a DTCG file gives each token a "$value".`);
  }
  for (const [path, { type, value: written }] of raw) {
    const resolved = resolve(path, raw, 0);
    const alias = typeof written === 'string' ? /^\{([^}]+)\}$/.exec(written)?.[1] : undefined;
    const tokenType = type ?? resolved.type ?? inferType(resolved.value);
    const value = valueOf(tokenType, resolved.value);
    const segments = path.split('.');
    tokens.push({
      path,
      name: segments.join('-'),
      type: tokenType ?? 'unknown',
      ...(categoryOf(tokenType, segments) ? { category: categoryOf(tokenType, segments)! } : {}),
      ...(value ? { value: value.value, shown: value.shown } : {}),
      ...(alias ? { alias } : {}),
    });
  }
  return { tokens, problems };
}

/** Every token under a group, by dotted path. A group's `$type` applies to the tokens in it. */
function collect(node: Record<string, unknown>, path: string[], inherited: string | undefined, out: Map<string, { type?: string; value: unknown }>): void {
  const type = typeof node.$type === 'string' ? node.$type : inherited;
  if ('$value' in node) {
    out.set(path.join('.'), { ...(type ? { type } : {}), value: node.$value });
    return;
  }
  for (const [key, child] of Object.entries(node)) {
    if (key.startsWith('$') || !isObject(child)) continue;
    collect(child, [...path, key], type, out);
  }
}

/** A value with its aliases, `{color.brand.500}`, followed. */
function resolve(path: string, raw: Map<string, { type?: string; value: unknown }>, depth: number): { type?: string; value: unknown } {
  const token = raw.get(path);
  if (!token) return { value: undefined };
  const alias = typeof token.value === 'string' ? /^\{([^}]+)\}$/.exec(token.value) : null;
  if (!alias || depth > 10) return token;
  const target = resolve(alias[1]!, raw, depth + 1);
  return { type: token.type ?? target.type, value: target.value };
}

/** A type for an untyped token whose value says what it is. */
function inferType(value: unknown): string | undefined {
  if (typeof value === 'string' && parseColor(value)) return 'color';
  if (typeof value === 'string' && /^-?\d*\.?\d+(px|rem)$/.test(value)) return 'dimension';
  if (typeof value === 'number') return 'number';
  return undefined;
}

/** Dimensions and numbers are told apart by their path: `radius.md` is a radius, `font.size.md` type. */
function categoryOf(type: string | undefined, path: string[]): Category | undefined {
  const words = path.join('-').toLowerCase();
  const isRadius = /radius|radii|rounded|corner/.test(words);
  const isType = /font|text|typo|letter|line-?height|leading|tracking|weight/.test(words);
  switch (type) {
    case 'color':
      return 'color';
    case 'shadow':
      return 'shadow';
    case 'fontFamily':
    case 'fontWeight':
      return 'type';
    case 'dimension':
      return isRadius ? 'radius' : isType ? 'type' : 'spacing';
    case 'number':
      return isType ? 'type' : undefined;
    default:
      return undefined;
  }
}

const WEIGHTS: Record<string, number> = {
  thin: 100, hairline: 100, 'extra-light': 200, 'ultra-light': 200, light: 300, normal: 400, regular: 400, book: 400, medium: 500,
  'semi-bold': 600, 'demi-bold': 600, bold: 700, 'extra-bold': 800, 'ultra-bold': 800, black: 900, heavy: 900, 'extra-black': 950, 'ultra-black': 950,
};

function valueOf(type: string | undefined, value: unknown): { value: TokenValue; shown: string } | undefined {
  switch (type) {
    case 'color': {
      const rgba = colorValue(value);
      return rgba && { value: { kind: 'color', rgba }, shown: hexOf(rgba) };
    }
    case 'dimension': {
      const px = lengthPx(value);
      return px === undefined ? undefined : { value: { kind: 'length', px }, shown: shownDimension(value) };
    }
    case 'number':
      return typeof value === 'number' ? { value: { kind: 'number', n: value }, shown: String(value) } : undefined;
    case 'fontWeight': {
      const n = typeof value === 'number' ? value : typeof value === 'string' ? WEIGHTS[value.toLowerCase()] : undefined;
      return n === undefined ? undefined : { value: { kind: 'number', n }, shown: String(n) };
    }
    case 'fontFamily': {
      const list = Array.isArray(value) ? value : typeof value === 'string' ? value.split(',') : [];
      const text = fontFamilyText(list.map(String).join(','));
      return text ? { value: { kind: 'text', text }, shown: text } : undefined;
    }
    case 'shadow': {
      const text = shadowValue(value);
      return text ? { value: { kind: 'text', text }, shown: text } : undefined;
    }
    default:
      return undefined;
  }
}

function colorValue(value: unknown): Rgba | undefined {
  if (typeof value === 'string') return parseColor(value);
  if (!isObject(value)) return undefined;
  if (typeof value.hex === 'string') {
    const rgba = parseColor(value.hex);
    if (rgba && typeof value.alpha === 'number') rgba[3] = Math.round(value.alpha * 1000) / 1000;
    return rgba;
  }
  const components = value.components;
  if (value.colorSpace !== 'srgb' || !Array.isArray(components) || components.length !== 3 || !components.every((c) => typeof c === 'number')) return undefined;
  const alpha = typeof value.alpha === 'number' ? value.alpha : 1;
  return [...(components as number[]).map((c) => Math.round(Math.min(1, Math.max(0, c)) * 255)), Math.round(alpha * 1000) / 1000] as Rgba;
}

/** A dimension in pixels, with `rem` as 16px. */
export function lengthPx(value: unknown): number | undefined {
  if (isObject(value) && typeof value.value === 'number' && typeof value.unit === 'string') return toPx(value.value, value.unit);
  if (typeof value === 'number') return value;
  if (typeof value !== 'string') return undefined;
  const m = /^(-?\d*\.?\d+)(px|rem)?$/.exec(value.trim());
  return m ? toPx(Number(m[1]), m[2] ?? 'px') : undefined;
}

function toPx(n: number, unit: string): number | undefined {
  return unit === 'px' ? n : unit === 'rem' ? n * 16 : undefined;
}

function shownDimension(value: unknown): string {
  return isObject(value) ? `${value.value}${value.unit}` : String(value);
}

/** A font family list as one comparable string: `inter, system-ui, sans-serif`. */
export function fontFamilyText(list: string): string {
  return list
    .split(',')
    .map((f) => f.trim().replace(/^["']|["']$/g, '').toLowerCase())
    .filter(Boolean)
    .join(', ');
}

/** A DTCG shadow, one layer or several, as the normalized text a CSS shadow is compared with. */
function shadowValue(value: unknown): string | undefined {
  const layers = Array.isArray(value) ? value : [value];
  const parts: string[] = [];
  for (const layer of layers) {
    if (typeof layer === 'string') {
      const text = shadowText(layer);
      if (!text) return undefined;
      parts.push(text);
      continue;
    }
    if (!isObject(layer)) return undefined;
    const lengths = [layer.offsetX, layer.offsetY, layer.blur ?? 0, layer.spread ?? 0].map(lengthPx);
    const rgba = colorValue(layer.color);
    if (lengths.some((l) => l === undefined) || !rgba) return undefined;
    parts.push(`${layer.inset === true ? 'inset ' : ''}${lengths.map((l) => `${l}px`).join(' ')} ${hexOf(rgba)}`);
  }
  return parts.join(', ');
}

/**
 * A CSS shadow as normalized text: each layer as `[inset ]x y blur spread #rrggbbaa`, with lengths in
 * pixels, so two shadows written differently but drawn the same compare equal. Undefined when it
 * can't be read, such as when it uses a variable.
 */
export function shadowText(css: string): string | undefined {
  const layers = splitTop(css, ',');
  const out: string[] = [];
  for (const layer of layers) {
    const words = splitTop(layer.trim(), ' ').filter(Boolean);
    let inset = false;
    let color: Rgba | undefined;
    const lengths: number[] = [];
    for (const word of words) {
      if (word.toLowerCase() === 'inset') inset = true;
      else if (lengthPx(word) !== undefined && !parseColor(word)) lengths.push(lengthPx(word)!);
      else if (parseColor(word)) color = parseColor(word);
      else return undefined;
    }
    if (lengths.length < 2 || lengths.length > 4) return undefined;
    while (lengths.length < 4) lengths.push(0);
    out.push(`${inset ? 'inset ' : ''}${lengths.map((l) => `${l}px`).join(' ')} ${hexOf(color ?? [0, 0, 0, 1])}`);
  }
  return out.join(', ');
}

/** Splits on a separator outside parentheses and quotes. */
export function splitTop(text: string, separator: string): string[] {
  const parts: string[] = [];
  let depth = 0;
  let quote: string | undefined;
  let start = 0;
  for (let i = 0; i < text.length; i++) {
    const c = text[i]!;
    if (quote) {
      if (c === '\\') i++;
      else if (c === quote) quote = undefined;
    } else if (c === '"' || c === "'") quote = c;
    else if (c === '(') depth++;
    else if (c === ')') depth = Math.max(0, depth - 1);
    else if (depth === 0 && (separator === ' ' ? /\s/.test(c) : c === separator)) {
      parts.push(text.slice(start, i));
      start = i + 1;
    }
  }
  parts.push(text.slice(start));
  return parts;
}

function isObject(value: unknown): value is Record<string, unknown> {
  return Boolean(value) && typeof value === 'object' && !Array.isArray(value);
}
