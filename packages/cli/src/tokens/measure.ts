/**
 * Token coverage: how much of a repo's styling refers to the design system's tokens. Reads
 * stylesheets (CSS, SCSS and Less files), `<style>` blocks and static `style` attributes in HTML,
 * Vue and Angular templates, and Angular components' `styles`, and sorts every color, spacing,
 * type, radius and shadow value into token uses, hardcoded values and unresolved ones.
 */
import type { Diagnostic } from 'ds-scanner-contract';
import { join } from 'node:path';
import { parseSource, readText, typescript, type TS } from '../parse/typescript.js';
import { unreadableWarning } from '../parse/warnings.js';
import type { AssignedFile } from '../scan/files.js';
import { deltaE2000, parseColor, sameColor } from './color.js';
import { CATEGORIES, fontFamilyText, shadowText, type Category, type DesignToken } from './dtcg.js';
import { scanMarkup, type StyleBinding, type StyleBlock } from './markup.js';
import { CodeStyleReader, type Outcome, type TokenWriter } from './script.js';
import { parseStylesheet, type StyleSyntax } from './stylesheet.js';
import { appliedClasses, classWords, dynamicClass, findSetups, resolveClass, setupFor, type TailwindSetup } from './tailwind.js';
import { categoryOfRole, isDynamic, isMeasured, literalKind, partsOf, pixels, referencesIn, words, type Part, type Reference, type Role } from './values.js';

/** How the design system's tokens are written in code. */
export interface TokenPrefixes {
  /** `--failte-`: a token is `var(--failte-color-brand-primary)`. */
  css: string;
  /** `$failte-`, for SCSS. */
  sass: string;
  /** `@failte-`, for Less. */
  less: string;
}

/** The furthest a color may be from a token, in CIEDE2000, for the token to be suggested. */
export const MAX_DELTA_E = 10;
/** The furthest a length may be from a token, as a share of the token's value, for the token to be suggested. */
export const MAX_LENGTH_OFF = 0.25;

export interface Suggestion {
  /** The token's path in the tokens file: `color.brand.primary`. */
  token: string;
  /** How to write it here: `var(--failte-color-brand-primary)`, `$failte-color-brand-primary` in SCSS, or `tokens.color.brand.primary` in code. */
  code: string;
  /** In code, the import the file needs for `code`, when it doesn't have it: `import * as tokens from '@failte/tokens';`. */
  import?: string;
  /** The token's value: `#5b2bd6`, `16px`. */
  value: string;
  match: 'exact' | 'nearest';
  /** How far off a nearest match is: a CIEDE2000 difference for colors, pixels for lengths (the value less the token's). */
  difference?: number;
  measure?: 'deltaE2000' | 'px';
}

/** A hardcoded or unresolved value, as values.jsonl gives it, without the repo and commit. */
export interface StyleValue {
  file: string;
  line: number;
  column: number;
  /** The config entries whose paths cover the file. */
  entries: string[];
  /** The property, or the variable where a value is set: `color`, `--card-bg`, `$brand`. */
  property: string;
  /** The part of the value, as written: `#5b2bd6`, `var(--brand)`. */
  value: string;
  category: Category;
  kind: 'hardcoded' | 'unresolved';
  suggestion?: Suggestion;
}

export interface CategoryCount {
  tokens: number;
  hardcoded: number;
  unresolved: number;
  /** `tokens / (tokens + hardcoded)`, rounded to 3 decimals, or null when neither was found. */
  coverage: number | null;
}

/** Counts for each category, and `all` of them together. */
export type Coverage = Record<Category | 'all', CategoryCount>;

export type TokenCoverage =
  | {
      measured: true;
      /** Files whose styles were read. */
      files: number;
      repo: Coverage;
      /** One per config entry, in config order. A file covered by several entries counts in each. */
      entries: Record<string, Coverage>;
    }
  | { measured: false; reason: string };

export interface Measured {
  coverage: TokenCoverage & { measured: true };
  values: StyleValue[];
  diagnostics: Diagnostic[];
}

const SHEETS: Record<string, StyleSyntax> = { '.css': 'css', '.scss': 'scss', '.less': 'less', '.pcss': 'css' };
const MARKUP = /\.(html?|vue)$/i;
const SCRIPT = /\.(ts|tsx|js|jsx|mts|mjs|cts|cjs)$/i;
const STYLE_ENDING = 'Styles in this file are counted but may be incomplete.';

/** Whether a repo's files include stylesheets, for saying why coverage wasn't measured. */
export function hasStylesheets(files: readonly string[]): boolean {
  return files.some((f) => extensionOf(f) in SHEETS || /\.(vue|jsx|tsx)$/i.test(f));
}

/** What measureTokens needs beyond the tokens, for styles in code. */
export interface CodeOptions {
  /** The modules the tokens are imported from in code, such as `@failte/tokens`. */
  modules?: readonly string[];
  /** Each config entry's platform, so React Native's numbers are taken as density-independent pixels. */
  platforms?: Readonly<Record<string, string>>;
}

/** A place a value comes from: a declaration's part, or where a variable is set. */
interface Site {
  file: string;
  offset: number;
  entries: string[];
  property: string;
  syntax: StyleSyntax;
  /** For a CSS template in code: from an offset in its text to one in the file. */
  map?: (offset: number) => number;
  /** For a CSS template in code: the value of each `${...}`, written `var(--__hN)` in its text. */
  holes?: Map<string, () => Outcome[]>;
  /** How a token is written where the value is: in code, through the file's import of the token module. */
  write?: TokenWriter;
}

interface Definition extends Site {
  value: string;
  id: number;
}

interface Counted {
  site: Site;
  text: string;
  role: Role;
  kind: 'token' | 'hardcoded' | 'unresolved';
  suggestion?: Suggestion;
}

export function measureTokens(root: string, files: readonly AssignedFile[], tokens: readonly DesignToken[], prefixes: TokenPrefixes, entryNames: readonly string[], code: CodeOptions = {}): Measured {
  const diagnostics: Diagnostic[] = [];
  const entriesOf = new Map(files.map((f) => [f.file, f.entries]));
  const native = (file: string) => (entriesOf.get(file) ?? []).some((e) => code.platforms?.[e] === 'react-native');
  const reader = new CodeStyleReader(root, tokens, code.modules ?? [], (file) => (native(file) ? 'native' : 'react'), prefixes.css);
  // Tailwind: its setups, and the classes of the files each styles.
  const tailwind = findSetups(root, files.map((f) => f.file), reader);
  diagnostics.push(...tailwind.diagnostics);
  const twOf = (file: string) => setupFor(file, tailwind.setups);
  reader.readClassesIn((file) => Boolean(twOf(file)));
  const classLists: { file: string; offset: number; text: string; dynamic?: true }[] = [];
  const seen = new Set<string>();
  /** Counts a value once for each role, wherever it's reached from. */
  const count = (c: Counted) => {
    const offset = c.site.map ? c.site.map(c.site.offset) : c.site.offset;
    const key = `${c.site.file}:${offset}|${c.role}`;
    if (seen.has(key)) return;
    seen.add(key);
    const { map: _map, holes: _holes, write: _write, ...site } = c.site;
    counted.push({ ...c, site: { ...site, offset } });
  };
  const byName = new Map<string, DesignToken>();
  for (const t of tokens) {
    byName.set(t.name, t);
    byName.set(kebab(t.name), t);
  }
  const lineStarts = new Map<string, number[]>();
  const definitions = new Map<string, Definition[]>();
  const pending: { site: Site; part: Part; refs: Reference[] }[] = [];
  const counted: Counted[] = [];
  let nextId = 0;

  const tokenOf = (ref: Reference): DesignToken | undefined => {
    const written = ref.kind === 'custom' ? `--${ref.name}` : ref.kind === 'sass' ? `$${ref.name}` : `@${ref.name}`;
    const prefix = ref.kind === 'custom' ? prefixes.css : ref.kind === 'sass' ? prefixes.sass : prefixes.less;
    return written.startsWith(prefix) ? byName.get(written.slice(prefix.length)) : undefined;
  };

  /** Sorts one part into a token use, a hardcoded value, an unresolved one, or a variable to follow. */
  const classify = (site: Site, part: Part & { written?: string }) => {
    const at: Site = { ...site, offset: site.offset + part.offset };
    const refs = referencesIn(part.text, site.syntax);
    const hole = site.holes ? refs.find((r) => r.kind === 'custom' && site.holes!.has(r.name)) : undefined;
    if (hole) {
      // A `${...}` in a CSS template in code: its value is followed in the code, where it's written.
      if (part.text.trim() !== `var(--${hole.name})`) {
        count({ site: at, text: part.text.trim(), role: part.role, kind: 'unresolved' });
        return;
      }
      for (const o of site.holes!.get(hole.name)!()) countOutcome(o, site.property, part.role, part.colorOnly, words);
      return;
    }
    const token = refs.map(tokenOf).find(Boolean);
    if (token) {
      // In `border: 1px solid var(--failte-color-line)`, only the color is counted: a width token is ignored.
      if (part.colorOnly && token.category && token.category !== 'color') return;
      count({ site: at, text: part.text, role: part.role, kind: 'token' });
      return;
    }
    if (refs.length > 0) {
      pending.push({ site: at, part, refs });
      return;
    }
    if (isDynamic(part.text)) {
      count({ site: at, text: part.text, role: part.role, kind: 'unresolved' });
      return;
    }
    if (literalKind(part) !== 'hardcoded') return;
    const suggestion = suggest(part.text, part.role, tokens, site.syntax, prefixes, site.write);
    count({ site: at, text: (part.written ?? part.text).trim(), role: part.role, kind: 'hardcoded', ...(suggestion ? { suggestion } : {}) });
  };

  /** One thing a value in code can be, counted where it's written. */
  const countOutcome = (o: Outcome, property: string, role: Role, colorOnly: boolean | undefined, split?: typeof words) => {
    const site: Site = { file: o.file, offset: o.offset, entries: entriesOf.get(o.file) ?? [], property, syntax: 'css', write: reader.writer(o.file) };
    if (o.kind === 'token') {
      if (colorOnly && o.token?.category && o.token.category !== 'color') return;
      count({ site, text: '', role, kind: 'token' });
    } else if (o.kind === 'unresolved') {
      count({ site, text: o.text, role, kind: 'unresolved' });
    } else {
      // In a CSS template, a value is CSS: a string is written into the template as it is.
      if (split) {
        const parts = split(o.text);
        for (const w of parts) classify(site, { ...w, role, ...(colorOnly ? { colorOnly: true as const } : {}), ...(parts.length === 1 ? { written: o.written } : {}) });
      }
      else classify(site, { text: o.text, offset: 0, role, ...(colorOnly ? { colorOnly: true as const } : {}), written: o.written });
    }
  };

  const readBlock = (file: AssignedFile, block: StyleBlock, declarationsOnly: boolean, text: string, inCode: Pick<Site, 'map' | 'holes'> = {}) => {
    const parsed = parseStylesheet(block.text, block.syntax);
    if (parsed.problems.length > 0) {
      const first = parsed.problems[0]!;
      const at = block.offset + first.offset;
      const { line, column } = position(file.file, text, inCode.map ? inCode.map(at) : at);
      const count = `${parsed.problems.length} problem${parsed.problems.length === 1 ? '' : 's'}`;
      diagnostics.push({ level: 'warning', message: `${file.file}:${line}:${column}: ${first.message} (${count}). ${STYLE_ENDING}`, file: file.file, line, column });
    }
    for (const d of parsed.declarations) {
      const site: Site = { file: file.file, offset: block.offset + d.offset, entries: file.entries, property: d.property, syntax: block.syntax, ...inCode };
      if (d.kind !== 'property') {
        if (declarationsOnly) continue;
        const name = d.property.replace(/^(--|\$|@)/, '');
        const ref: Reference = { kind: d.kind, name };
        // Setting a token's own variable is the design system's work, not a use.
        if (tokenOf(ref)) continue;
        const key = `${d.kind}:${name}`;
        definitions.set(key, [...(definitions.get(key) ?? []), { ...site, value: d.value, id: nextId++ }]);
        continue;
      }
      if (!isMeasured(d.property)) continue;
      if (d.inFontFace) continue;
      for (const part of partsOf(d.property, d.value)) classify(site, part);
    }
  };

  const position = (file: string, text: string, offset: number) => {
    let starts = lineStarts.get(file);
    if (!starts) {
      starts = [0];
      for (let i = 0; i < text.length; i++) if (text[i] === '\n') starts.push(i + 1);
      lineStarts.set(file, starts);
    }
    let lo = 0;
    let hi = starts.length - 1;
    while (lo < hi) {
      const mid = (lo + hi + 1) >> 1;
      if (starts[mid]! <= offset) lo = mid;
      else hi = mid - 1;
    }
    return { line: lo + 1, column: offset - starts[lo]! + 1 };
  };

  const texts = new Map<string, string>();
  const readFiles = new Set<string>();
  for (const file of files) {
    const syntax = SHEETS[extensionOf(file.file)];
    const isMarkup = MARKUP.test(file.file);
    const isScript = SCRIPT.test(file.file) && !file.file.endsWith('.d.ts');
    if (!syntax && !isMarkup && !isScript) continue;
    const text = readText(join(root, file.file));
    if (typeof text !== 'string') {
      if (syntax || isMarkup) diagnostics.push(unreadableWarning(file.file, text.unreadable));
      continue;
    }
    let blocks: { block: StyleBlock; declarationsOnly: boolean }[] = [];
    if (syntax) blocks = [{ block: { text, offset: 0, syntax }, declarationsOnly: false }];
    else if (isMarkup) {
      const found = scanMarkup(text);
      blocks = [...found.sheets.map((block) => ({ block, declarationsOnly: false })), ...found.attributes.map((block) => ({ block, declarationsOnly: true }))];
      if (found.bindings.length > 0) reader.addMarkup(file.file, text, found.bindings, file.file.endsWith('.vue') ? found.scripts : []);
      if (twOf(file.file)) {
        for (const c of found.classes) classLists.push({ file: file.file, ...c });
        for (const b of found.classBindings) reader.addClassBinding(file.file, text, b, file.file.endsWith('.vue') ? found.scripts : []);
        if (found.classes.length > 0 || found.classBindings.length > 0) readFiles.add(file.file);
      }
      for (const notRead of found.notRead) {
        const { line, column } = position(file.file, text, notRead.offset);
        diagnostics.push({ level: 'warning', message: `${file.file}:${line}:${column}: a <style> block is written in ${notRead.lang}, so its values aren't counted.`, file: file.file, line, column });
      }
    } else {
      if (CodeStyleReader.isCandidate(text) || (twOf(file.file) && CodeStyleReader.hasClasses(text))) reader.addScript(file.file, text);
      if (/@Component\s*\(/.test(text)) {
        const angular = angularStyles(file.file, text);
        blocks = angular.blocks;
        if (angular.bindings.length > 0) reader.addMarkup(file.file, text, angular.bindings, []);
        if (twOf(file.file)) {
          for (const c of angular.classes) classLists.push({ file: file.file, ...c });
          for (const b of angular.classBindings) reader.addClassBinding(file.file, text, b, []);
        }
      }
    }
    texts.set(file.file, text);
    if (blocks.length === 0) continue;
    readFiles.add(file.file);
    for (const { block, declarationsOnly } of blocks) {
      readBlock(file, block, declarationsOnly, text);
      // Tailwind's `@apply` in a stylesheet.
      if (!declarationsOnly && twOf(file.file)) for (const w of appliedClasses(block.text)) classLists.push({ file: file.file, offset: block.offset + w.offset, text: w.word });
    }
  }

  // Styles in code, each value counted where it's written.
  const inCode = reader.read();
  for (const [file, text] of inCode.texts) if (!texts.has(file)) texts.set(file, text);
  for (const file of inCode.files) readFiles.add(file);
  for (const sheet of inCode.sheets) {
    readBlock({ file: sheet.file, entries: entriesOf.get(sheet.file) ?? [] }, sheet.block, false, texts.get(sheet.file) ?? '', { map: sheet.map, holes: sheet.holes });
  }
  for (const use of inCode.uses) {
    if (!isMeasured(use.cssProperty)) continue;
    const role = partsOf(use.cssProperty, 'x')[0];
    if (!role) continue;
    for (const o of use.outcomes) {
      if (o.kind !== 'literal') {
        countOutcome(o, use.property, role.role, role.colorOnly);
        continue;
      }
      const site: Site = { file: o.file, offset: o.offset, entries: entriesOf.get(o.file) ?? [], property: use.property, syntax: 'css', write: reader.writer(o.file) };
      const parts = partsOf(use.cssProperty, o.text);
      for (const part of parts) classify(site, { ...part, ...(parts.length === 1 && o.written !== o.text ? { written: o.written } : {}) });
    }
  }

  // Tailwind's classes, each use counted where it's written.
  const exactToken = (text: string, property: string): DesignToken | undefined => {
    const part = partsOf(property, text)[0];
    if (!part || literalKind(part) !== 'hardcoded') return undefined;
    const s = suggest(part.text, part.role, tokens, 'css', prefixes);
    return s?.match === 'exact' ? tokens.find((t) => t.path === s.token) : undefined;
  };
  for (const list of [...classLists, ...inCode.classes]) {
    const setup = twOf(list.file);
    if (!setup) continue;
    readFiles.add(list.file);
    if (list.dynamic) {
      const property = dynamicClass(list.text, setup);
      const role = property ? partsOf(property, 'x')[0] : undefined;
      if (role) count({ site: { file: list.file, offset: list.offset, entries: entriesOf.get(list.file) ?? [], property: list.text, syntax: 'css' }, text: list.text, role: role.role, kind: 'unresolved' });
      continue;
    }
    for (const { word, offset } of classWords(list.text)) countClass(list.file, list.offset + offset, word, setup);
  }

  function countClass(file: string, offset: number, word: string, setup: TailwindSetup): void {
    const resolved = resolveClass(word, setup, prefixes.css, exactToken);
    if (!resolved) return;
    const site: Site = { file, offset, entries: entriesOf.get(file) ?? [], property: word, syntax: 'css', write: resolved.write };
    const role = partsOf(resolved.property, 'x')[0];
    if (!role) return;
    const value = resolved.value;
    if (value.kind === 'token') {
      count({ site, text: '', role: role.role, kind: 'token' });
      return;
    }
    if (value.kind === 'unknown') {
      count({ site, text: word, role: role.role, kind: 'unresolved' });
      return;
    }
    const parts = partsOf(resolved.property, value.text);
    for (const part of parts) {
      // A theme value that's a token's value is a use of the token; an arbitrary value is hardcoded either way.
      if (resolved.arbitraryAt === undefined && value.kind === 'literal' && literalKind(part) === 'hardcoded' && exactToken(part.text, resolved.property)) {
        count({ site: { ...site, offset: offset + parts.indexOf(part) }, text: '', role: part.role, kind: 'token' });
        continue;
      }
      if (resolved.arbitraryAt !== undefined) classify({ ...site, offset: offset + resolved.arbitraryAt }, part);
      else classify(site, { ...part, offset: parts.indexOf(part) });
    }
  }

  // Variables: each use is followed to where the variable is set, and counted there, once for each role it's used in.
  const done = new Set<string>();
  while (pending.length > 0) {
    const { site, part, refs } = pending.shift()!;
    const found = refs.map((ref) => {
      const all = definitions.get(`${ref.kind}:${ref.name}`) ?? [];
      const here = all.filter((d) => d.file === site.file);
      return here.length > 0 && ref.kind !== 'custom' ? here : all;
    });
    if (found.some((defs) => defs.length === 0)) {
      count({ site, text: part.text.trim(), role: part.role, kind: 'unresolved' });
      continue;
    }
    for (const def of found.flat()) {
      const key = `${def.id}|${part.role}|${part.colorOnly ? 1 : 0}`;
      if (done.has(key)) continue;
      done.add(key);
      const parts: Part[] =
        part.colorOnly || part.role === 'spacing' || part.role === 'radius'
          ? words(def.value).map((w) => ({ ...w, role: part.role, ...(part.colorOnly ? { colorOnly: true as const } : {}) }))
          : [{ text: def.value.trim(), offset: def.value.length - def.value.trimStart().length, role: part.role }];
      for (const p of parts) classify(def, p);
    }
  }

  const values: StyleValue[] = [];
  const empty = (): Coverage => Object.fromEntries([...CATEGORIES, 'all'].map((c) => [c, { tokens: 0, hardcoded: 0, unresolved: 0, coverage: null }])) as unknown as Coverage;
  const repo = empty();
  const entries = Object.fromEntries(entryNames.map((e) => [e, empty()]));
  const add = (coverage: Coverage, category: Category, kind: Counted['kind']) => {
    for (const key of [category, 'all'] as const) {
      const c = coverage[key];
      if (kind === 'token') c.tokens++;
      else if (kind === 'hardcoded') c.hardcoded++;
      else c.unresolved++;
    }
  };
  counted.sort((a, b) => a.site.file.localeCompare(b.site.file, 'en') || a.site.offset - b.site.offset);
  for (const c of counted) {
    const category = categoryOfRole(c.role);
    add(repo, category, c.kind);
    for (const entry of c.site.entries) if (entries[entry]) add(entries[entry]!, category, c.kind);
    if (c.kind === 'token') continue;
    const { line, column } = position(c.site.file, texts.get(c.site.file) ?? '', c.site.offset);
    values.push({
      file: c.site.file,
      line,
      column,
      entries: c.site.entries,
      property: c.site.property,
      value: c.text,
      category,
      kind: c.kind,
      ...(c.suggestion ? { suggestion: c.suggestion } : {}),
    });
  }
  for (const coverage of [repo, ...Object.values(entries)]) {
    for (const c of Object.values(coverage)) {
      const total = c.tokens + c.hardcoded;
      c.coverage = total === 0 ? null : Math.round((c.tokens / total) * 1000) / 1000;
    }
  }
  return { coverage: { measured: true, files: readFiles.size, repo, entries }, values, diagnostics };
}

/** An Angular component's `styles` and its inline `template`, from the source text, in place. */
function angularStyles(
  file: string,
  text: string,
): { blocks: { block: StyleBlock; declarationsOnly: boolean }[]; bindings: StyleBinding[]; classes: { text: string; offset: number }[]; classBindings: { text: string; offset: number }[] } {
  const ts = typescript();
  const tree = parseSource(file, text);
  const out: { block: StyleBlock; declarationsOnly: boolean }[] = [];
  const bindings: StyleBinding[] = [];
  const classes: { text: string; offset: number }[] = [];
  const classBindings: { text: string; offset: number }[] = [];
  const stringsOf = (node: TS.Expression): TS.Node[] =>
    ts.isArrayLiteralExpression(node) ? node.elements.flatMap((e) => stringsOf(e as TS.Expression)) : ts.isStringLiteral(node) || ts.isNoSubstitutionTemplateLiteral(node) ? [node] : [];
  const inner = (node: TS.Node) => {
    const start = node.getStart(tree) + 1;
    return { text: text.slice(start, node.end - 1), offset: start };
  };
  const visit = (node: TS.Node) => {
    if (ts.isDecorator(node) && ts.isCallExpression(node.expression) && ts.isIdentifier(node.expression.expression) && node.expression.expression.text === 'Component') {
      const arg = node.expression.arguments[0];
      if (arg && ts.isObjectLiteralExpression(arg)) {
        for (const prop of arg.properties) {
          if (!ts.isPropertyAssignment(prop) || !ts.isIdentifier(prop.name)) continue;
          if (prop.name.text === 'styles') {
            for (const s of stringsOf(prop.initializer)) out.push({ block: { ...inner(s), syntax: 'css' }, declarationsOnly: false });
          } else if (prop.name.text === 'template') {
            for (const s of stringsOf(prop.initializer)) {
              const { text: template, offset } = inner(s);
              const found = scanMarkup(template);
              for (const block of found.sheets) out.push({ block: { ...block, offset: offset + block.offset }, declarationsOnly: false });
              for (const block of found.attributes) out.push({ block: { ...block, offset: offset + block.offset }, declarationsOnly: true });
              for (const b of found.bindings) bindings.push({ ...b, offset: offset + b.offset });
              for (const c of found.classes) classes.push({ ...c, offset: offset + c.offset });
              for (const b of found.classBindings) classBindings.push({ ...b, offset: offset + b.offset });
            }
          }
        }
      }
    }
    ts.forEachChild(node, visit);
  };
  visit(tree);
  return { blocks: out, bindings, classes, classBindings };
}

/** The token to use instead of a hardcoded value: one that matches it exactly, or the nearest within the limits. */
export function suggest(text: string, role: Role, tokens: readonly DesignToken[], syntax: StyleSyntax, prefixes: TokenPrefixes, write?: TokenWriter): Suggestion | undefined {
  const code = (t: DesignToken) =>
    syntax === 'scss' && prefixes.sass ? `${prefixes.sass}${t.name}` : syntax === 'less' && prefixes.less ? `${prefixes.less}${t.name}` : `var(${prefixes.css}${t.name})`;
  const make = (t: DesignToken, match: Suggestion['match'], difference?: number, measure?: Suggestion['measure']): Suggestion => ({
    token: t.path,
    ...(write ? write(t) : { code: code(t) }),
    value: t.shown ?? '',
    match,
    ...(difference === undefined ? {} : { difference, measure }),
  });
  const t = text.trim();
  // A token that refers to another, such as color.text.inverse to color.surface.default, is suggested only when no token defines the value itself.
  tokens = [...tokens].sort((x, y) => Number(Boolean(x.alias)) - Number(Boolean(y.alias)));
  if (role === 'color') {
    const rgba = parseColor(t);
    if (!rgba) return undefined;
    const colors = tokens.filter((k) => k.value?.kind === 'color');
    const exact = colors.find((k) => k.value?.kind === 'color' && sameColor(k.value.rgba, rgba));
    if (exact) return make(exact, 'exact');
    let best: { token: DesignToken; d: number } | undefined;
    for (const k of colors) {
      if (k.value?.kind !== 'color' || Math.abs(k.value.rgba[3] - rgba[3]) >= 0.005) continue;
      const d = deltaE2000(rgba, k.value.rgba);
      if (!best || d < best.d) best = { token: k, d };
    }
    return best && best.d <= MAX_DELTA_E ? make(best.token, 'nearest', Math.round(best.d * 10) / 10, 'deltaE2000') : undefined;
  }
  if (role === 'spacing' || role === 'radius' || role === 'font-size' || role === 'letter-spacing') {
    const px = pixels(t);
    if (px === undefined) return undefined;
    const category = categoryOfRole(role);
    const lengths = tokens.filter((k) => k.category === category && k.value?.kind === 'length' && (role !== 'letter-spacing' || /letter|tracking/i.test(k.path)) && (role !== 'font-size' || !/letter|tracking|line|leading/i.test(k.path)));
    let best: { token: DesignToken; d: number } | undefined;
    for (const k of lengths) {
      if (k.value?.kind !== 'length') continue;
      const d = px - k.value.px;
      if (!best || Math.abs(d) < Math.abs(best.d)) best = { token: k, d };
    }
    if (!best) return undefined;
    if (Math.abs(best.d) < 0.01) return make(best.token, 'exact');
    const base = (best.token.value as { px: number }).px;
    return base > 0 && Math.abs(best.d) / base <= MAX_LENGTH_OFF ? make(best.token, 'nearest', Math.round(best.d * 100) / 100, 'px') : undefined;
  }
  if (role === 'font-weight' || role === 'line-height') {
    const n = role === 'font-weight' && /^bold$/i.test(t) ? 700 : Number(t);
    if (!Number.isFinite(n)) return undefined;
    const fits = (k: DesignToken) => (role === 'font-weight' ? k.type === 'fontWeight' || /weight/i.test(k.path) : /line|leading/i.test(k.path));
    const match = tokens.find((k) => k.value?.kind === 'number' && k.value.n === n && fits(k));
    return match && make(match, 'exact');
  }
  if (role === 'font-family') {
    const family = fontFamilyText(t);
    const match = tokens.find((k) => k.type === 'fontFamily' && k.value?.kind === 'text' && k.value.text === family);
    return match && make(match, 'exact');
  }
  const shadow = shadowText(t);
  const match = shadow ? tokens.find((k) => k.type === 'shadow' && k.value?.kind === 'text' && k.value.text === shadow) : undefined;
  return match && make(match, 'exact');
}

function extensionOf(file: string): string {
  const dot = file.lastIndexOf('.');
  return dot < 0 ? '' : file.slice(dot).toLowerCase();
}

/** `fontSize` to `font-size`, as Style Dictionary names CSS variables. */
function kebab(name: string): string {
  return name.replace(/([a-z0-9])([A-Z])/g, '$1-$2').toLowerCase();
}
