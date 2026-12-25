/**
 * What a declaration's value is made of, for token coverage: the parts of it that are
 * colors, spacing, type, radii or shadows, and whether each refers to a token, to a variable, or
 * is written out.
 */
import { isColorLiteral } from './color.js';
import { splitTop } from './dtcg.js';
import type { Category } from './dtcg.js';
import type { StyleSyntax } from './stylesheet.js';

/** What a part of a value sets. Type is split by property, so a font size is only compared with sizes. */
export type Role = 'color' | 'spacing' | 'radius' | 'shadow' | 'font-family' | 'font-size' | 'font-weight' | 'line-height' | 'letter-spacing';

export function categoryOfRole(role: Role): Category {
  return role === 'color' || role === 'spacing' || role === 'radius' || role === 'shadow' ? role : 'type';
}

const COLOR = new Set([
  'color', 'background-color', 'border-color', 'border-top-color', 'border-right-color', 'border-bottom-color', 'border-left-color',
  'border-block-color', 'border-block-start-color', 'border-block-end-color', 'border-inline-color', 'border-inline-start-color',
  'border-inline-end-color', 'outline-color', 'fill', 'stroke', 'caret-color', 'text-decoration-color', 'column-rule-color', 'accent-color',
  'text-emphasis-color', 'stop-color', 'flood-color', 'lighting-color', 'scrollbar-color',
]);
/** Shorthands where only the color parts are counted: `border: 1px solid #ccc` counts `#ccc`. */
const COLOR_PARTS = new Set([
  'background', 'border', 'border-top', 'border-right', 'border-bottom', 'border-left', 'border-block', 'border-block-start', 'border-block-end',
  'border-inline', 'border-inline-start', 'border-inline-end', 'outline', 'text-decoration', 'column-rule',
]);
const SPACING = /^(margin|padding|scroll-margin|scroll-padding|inset)(-(top|right|bottom|left|block|inline|block-start|block-end|inline-start|inline-end))?$|^(gap|row-gap|column-gap|grid-gap|grid-row-gap|grid-column-gap)$/;
const RADIUS = /^border(-(top|bottom)-(left|right)|-(start|end)-(start|end))?-radius$/;
const SINGLE: Record<string, Role> = {
  'box-shadow': 'shadow',
  'text-shadow': 'shadow',
  'font-family': 'font-family',
  'font-size': 'font-size',
  'font-weight': 'font-weight',
  'line-height': 'line-height',
  'letter-spacing': 'letter-spacing',
};

/** A part of a value to classify, at its offset in the value. */
export interface Part {
  text: string;
  offset: number;
  role: Role;
  /** Set in shorthands such as `border`, where a part that isn't a color is ignored rather than counted. */
  colorOnly?: true;
}

/** Whether token coverage counts a property at all. */
export function isMeasured(property: string): boolean {
  return COLOR.has(property) || COLOR_PARTS.has(property) || SPACING.test(property) || RADIUS.test(property) || property in SINGLE || property === 'font';
}

/** The parts of a value token coverage counts, for a property it measures. */
export function partsOf(property: string, value: string): Part[] {
  if (property in SINGLE) return value.trim() ? [{ text: value.trim(), offset: value.length - value.trimStart().length, role: SINGLE[property]! }] : [];
  if (COLOR.has(property)) return words(value).map((w) => ({ ...w, role: 'color' }));
  if (COLOR_PARTS.has(property)) return words(value).map((w) => ({ ...w, role: 'color', colorOnly: true }));
  if (SPACING.test(property)) return words(value).map((w) => ({ ...w, role: 'spacing' }));
  if (RADIUS.test(property)) return words(value, '/').map((w) => ({ ...w, role: 'radius' }));
  if (property === 'font') return fontParts(value);
  return [];
}

/** The words of a value, at their offsets: split on spaces and commas outside brackets and quotes. */
export function words(value: string, extra = ''): { text: string; offset: number }[] {
  const out: { text: string; offset: number }[] = [];
  let depth = 0;
  let quote: string | undefined;
  let start = -1;
  const flush = (end: number) => {
    if (start >= 0) out.push({ text: value.slice(start, end), offset: start });
    start = -1;
  };
  for (let i = 0; i < value.length; i++) {
    const c = value[i]!;
    if (quote) {
      if (c === '\\') i++;
      else if (c === quote) quote = undefined;
      continue;
    }
    if (c === '"' || c === "'") {
      if (start < 0) start = i;
      quote = c;
      continue;
    }
    if (c === '(' || c === '{') depth++;
    else if (c === ')' || c === '}') depth = Math.max(0, depth - 1);
    if (depth === 0 && (/\s/.test(c) || c === ',' || extra.includes(c))) {
      flush(i);
      continue;
    }
    if (start < 0) start = i;
  }
  flush(value.length);
  return out;
}

/**
 * `font: italic 600 1rem/1.5 "Inter", sans-serif`: the weight, size and line height are each a part,
 * and the family, everything after the size, is one.
 */
function fontParts(value: string): Part[] {
  const ws = words(value);
  const sizeAt = ws.findIndex((w) => /^-?\d*\.?\d+[a-z%]+(\/|$)/i.test(w.text) || /^(xx-small|x-small|small|medium|large|x-large|xx-large|xxx-large|smaller|larger)(\/|$)/i.test(w.text));
  const parts: Part[] = [];
  if (sizeAt < 0) {
    // A system font, such as `font: menu`, or a variable: one part.
    return value.trim() ? [{ text: value.trim(), offset: value.length - value.trimStart().length, role: 'font-family' }] : [];
  }
  for (const w of ws.slice(0, sizeAt)) {
    if (/^\d+$/.test(w.text) || /^(bold|bolder|lighter)$/i.test(w.text) || /[$@]|var\(/.test(w.text)) parts.push({ ...w, role: 'font-weight' });
  }
  const size = ws[sizeAt]!;
  const slash = size.text.indexOf('/');
  if (slash < 0) parts.push({ ...size, role: 'font-size' });
  else {
    parts.push({ text: size.text.slice(0, slash), offset: size.offset, role: 'font-size' });
    if (slash < size.text.length - 1) parts.push({ text: size.text.slice(slash + 1), offset: size.offset + slash + 1, role: 'line-height' });
  }
  let next = sizeAt + 1;
  if (slash < 0 && ws[next]?.text === '/' && ws[next + 1]) {
    parts.push({ ...ws[next + 1]!, role: 'line-height' });
    next += 2;
  } else if (slash < 0 && ws[next]?.text.startsWith('/')) {
    parts.push({ text: ws[next]!.text.slice(1), offset: ws[next]!.offset + 1, role: 'line-height' });
    next += 1;
  }
  const family = ws[next];
  if (family) parts.push({ text: value.slice(family.offset).trim(), offset: family.offset, role: 'font-family' });
  return parts;
}

/** A variable a value refers to, as it's written in code. */
export interface Reference {
  kind: 'custom' | 'sass' | 'less';
  /** Without its sigil: `card-bg` for `var(--card-bg)`, `brand` for `$brand`. */
  name: string;
}

/** The variables a part refers to, outside strings. */
export function referencesIn(text: string, syntax: StyleSyntax): Reference[] {
  const bare = text.replace(/"(?:\\.|[^"\\])*"|'(?:\\.|[^'\\])*'/g, '""');
  const refs: Reference[] = [];
  for (const m of bare.matchAll(/var\(\s*--([\w-]+)/g)) refs.push({ kind: 'custom', name: m[1]! });
  if (syntax === 'scss') for (const m of bare.matchAll(/\$([\w-]+)/g)) refs.push({ kind: 'sass', name: m[1]! });
  if (syntax === 'less') for (const m of bare.matchAll(/@@?([\w-]+)/g)) refs.push({ kind: 'less', name: m[1]! });
  return refs;
}

/** Whether a part is built in a way that can't be read without running the code: interpolation, or Vue's v-bind(). */
export function isDynamic(text: string): boolean {
  return /#\{|@\{|\{\{|v-bind\(/.test(text);
}

const WIDE = /^(inherit|initial|unset|revert|revert-layer)$/i;
const LENGTH = /^-?\d*\.?\d+(px|rem|em|ex|ch|vw|vh|vmin|vmax|svh|lvh|dvh|cm|mm|in|pt|pc|q|cqw|cqh)$/i;
const SIZE_KEYWORD = /^(xx-small|x-small|small|medium|large|x-large|xx-large|xxx-large|smaller|larger)$/i;

/**
 * Whether a written-out part is a hardcoded value for its role, rather than a neutral one such as
 * `0`, a percentage or a keyword like `auto`. A part that isn't a value of its role, such as the
 * `solid` in `border: 1px solid #ccc`, is neither.
 */
export function literalKind(part: Part): 'hardcoded' | 'neutral' | 'ignored' {
  const t = part.text.trim();
  if (WIDE.test(t)) return 'neutral';
  switch (part.role) {
    case 'color':
      if (isColorLiteral(t)) return 'hardcoded';
      if (/^(transparent|currentcolor|none)$/i.test(t)) return 'neutral';
      return part.colorOnly ? 'ignored' : 'neutral';
    case 'spacing':
    case 'radius':
    case 'letter-spacing':
      if (isLength(t) || /^calc\(/i.test(t)) return /\d*\.?\d+(px|rem|em|ch|ex|pt)/i.test(t) && !/^-?0+(\.0+)?[a-z]*$/i.test(t) ? 'hardcoded' : 'neutral';
      return 'neutral';
    case 'font-size':
      if (SIZE_KEYWORD.test(t)) return 'hardcoded';
      return (isLength(t) && !/^-?0+(\.0+)?[a-z]*$/i.test(t)) || /^calc\(/i.test(t) ? 'hardcoded' : 'neutral';
    case 'font-weight':
      return /^\d+$/.test(t) || /^(bold|bolder|lighter)$/i.test(t) ? 'hardcoded' : 'neutral';
    case 'line-height':
      return /^\d*\.?\d+$/.test(t) || isLength(t) ? 'hardcoded' : 'neutral';
    case 'font-family':
    case 'shadow':
      return /^none$/i.test(t) || t === '' ? 'neutral' : 'hardcoded';
  }
}

function isLength(t: string): boolean {
  return LENGTH.test(t);
}

/** A part's written length in pixels, with `rem` as 16px, or undefined for other units. */
export function pixels(text: string): number | undefined {
  const m = /^-?(\d*\.?\d+)(px|rem)$/i.exec(text.trim());
  if (!m) return undefined;
  return Number(m[1]) * (m[2]!.toLowerCase() === 'rem' ? 16 : 1);
}

export { splitTop };
