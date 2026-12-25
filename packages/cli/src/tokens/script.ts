/**
 * Styles written in code: JSX `style` props, React Native's `StyleSheet.create`,
 * styled-components and Emotion, Lit's `css` templates, and Vue's and Angular's style bindings.
 *
 * Values are followed the way a reader would follow them, without running anything: through local
 * variables, object members, imports of the repo's own modules, ternaries, and the theme passed to
 * a `ThemeProvider`. Each value ends as a literal, a reference to the design system's token module,
 * or something that can't be known, at the place in the code where it's written.
 */
import { existsSync } from 'node:fs';
import { join, posix } from 'node:path';
import { parseSource, readText, typescript, type TS } from '../parse/typescript.js';
import type { DesignToken } from './dtcg.js';
import type { StyleBinding } from './markup.js';
import type { StyleBlock } from './markup.js';

/** Where a value ends up. Offsets are into the file's text. */
export type Outcome =
  | { kind: 'literal'; file: string; offset: number; text: string; written: string }
  | { kind: 'token'; file: string; offset: number; token?: DesignToken }
  | { kind: 'unresolved'; file: string; offset: number; text: string };

/** A style property set in code, and what its value can be. */
export interface StyleUse {
  /** The property as written: `backgroundColor`, `paddingHorizontal`, `font-size`. */
  property: string;
  /** The CSS property it sets: `background-color`, `padding`. */
  cssProperty: string;
  outcomes: Outcome[];
}

/** A CSS template in code, such as styled-components' or Lit's, with each `${...}` as `var(--__hN)`. */
export interface CodeSheet {
  file: string;
  block: StyleBlock;
  /** From an offset in the block's text to one in the file. */
  map: (offset: number) => number;
  holes: Map<string, () => Outcome[]>;
}

/** A list of classes written in code or a template binding, for Tailwind. */
export interface ClassSource {
  file: string;
  /** Where the text starts in the file. */
  offset: number;
  /** Classes separated by spaces: `p-4 bg-primary`. */
  text: string;
  /** A class built when the code runs, such as `p-${size}`: one word, written with `${…}`. */
  dynamic?: true;
}

/** A value in a module, as far as it can be known without running it: for reading Tailwind's config. */
export type Plain =
  | { t: 'obj'; entries: [string, Plain][]; partial?: Where }
  | { t: 'arr'; items: Plain[] }
  | { t: 'lit'; value: string | number }
  | { t: 'tok'; token: DesignToken }
  | { t: 'unknown'; at: Where };

/** Where something is in the repo, and how it's written. */
export interface Where {
  file: string;
  offset: number;
  text: string;
}

export interface CodeStyles {
  uses: StyleUse[];
  sheets: CodeSheet[];
  /** Class lists, in files Tailwind styles. */
  classes: ClassSource[];
  /** The files with styles in code. */
  files: Set<string>;
  /** Each file's text, for line and column. */
  texts: Map<string, string>;
}

/** How a token is written in a file's code, and the import to add when the file has none. */
export type TokenWriter = (token: DesignToken) => { code: string; import?: string };

type Mode = 'react' | 'native' | 'raw';

interface Ctx {
  file: string;
  tree: TS.SourceFile;
  /** Where the tree's text starts in the file: not 0 for a Vue script or a template binding. */
  base: number;
  mode: Mode;
  /** Where a template binding's names are looked up: its Vue component's script. */
  fallback?: Ctx;
}

type Env = Map<TS.Node, Val[]>;

type Val =
  | { t: 'lit'; ctx: Ctx; node: TS.Node; value: string | number }
  | { t: 'tok'; ctx: Ctx; node: TS.Node; path: string[]; token?: DesignToken }
  | { t: 'obj'; ctx: Ctx; node: TS.ObjectLiteralExpression; env: Env }
  | { t: 'arr'; items: Val[][] }
  | { t: 'fn'; ctx: Ctx; node: TS.ArrowFunction | TS.FunctionExpression | TS.FunctionDeclaration; env: Env }
  | { t: 'props' }
  | { t: 'theme' }
  | { t: 'module'; ctx: Ctx }
  | { t: 'css' }
  | { t: 'unknown'; ctx: Ctx; node: TS.Node };

/** Properties React leaves without `px` on the web; of those counted, only these two. */
const UNITLESS = new Set(['font-weight', 'line-height']);
/** React Native's own properties, and the CSS property each counts as. */
const NATIVE: Record<string, string> = {
  paddingHorizontal: 'padding-inline',
  paddingVertical: 'padding-block',
  paddingStart: 'padding-inline-start',
  paddingEnd: 'padding-inline-end',
  marginHorizontal: 'margin-inline',
  marginVertical: 'margin-block',
  marginStart: 'margin-inline-start',
  marginEnd: 'margin-inline-end',
  borderStartColor: 'border-inline-start-color',
  borderEndColor: 'border-inline-end-color',
  shadowColor: 'color',
  textShadowColor: 'color',
  tintColor: 'color',
  overlayColor: 'color',
};
/** React Native's split shadow, which no one value of can match a shadow token. */
const NOT_COUNTED = new Set(['shadowOffset', 'shadowOpacity', 'shadowRadius', 'textShadowOffset', 'textShadowRadius', 'elevation']);
const CSS_TAGS = new Set(['css', 'createGlobalStyle', 'injectGlobal', 'keyframes', 'globalCss']);
const PASS_THROUGH = new Set(['StyleSheet.create', 'StyleSheet.flatten', 'StyleSheet.compose', 'Object.freeze', 'unsafeCSS', 'css']);
const CANDIDATE = /style|StyleSheet|styled|\bcss\b|createGlobalStyle|injectGlobal|ThemeProvider|keyframes/;
/** Calls whose arguments are class lists: clsx, classnames, tailwind-merge, cva and tailwind-variants. */
const CLASS_CALLS = new Set(['clsx', 'classnames', 'classNames', 'cn', 'cx', 'twMerge', 'twJoin', 'cva', 'tv']);
const CLASSES = /className|\bclass\b|clsx|classnames|classNames|\bcn\(|\bcx\(|twMerge|twJoin|\bcva\(|\btv\(/;
const EXTENSIONS = ['.ts', '.tsx', '.js', '.jsx', '.mjs', '.cjs', '.mts', '.cts'];
const MAX_OUTCOMES = 16;
const MAX_DEPTH = 40;

/** The CSS property a style object's key sets, or undefined for one that isn't counted. */
export function cssPropertyOf(key: string): string | undefined {
  if (NOT_COUNTED.has(key)) return undefined;
  if (NATIVE[key]) return NATIVE[key];
  if (key.includes('-')) return key.toLowerCase();
  if (/^(Webkit|Moz|ms)[A-Z]/.test(key)) return undefined;
  return key.replace(/([a-z0-9])([A-Z])/g, '$1-$2').toLowerCase();
}

/** A token path's segments, normalized so `lineHeight`, `line-height` and `line_height` match. */
const norm = (segment: string) => segment.toLowerCase().replace(/[-_]/g, '');

export class CodeStyleReader {
  private readonly ctxs = new Map<string, Ctx | null>();
  private readonly themes: { ctx: Ctx; node: TS.Expression }[] = [];
  private themeVals?: Val[];
  private readonly sinks: (() => void)[] = [];
  private readonly evaluating = new Set<TS.Node>();
  private readonly byPath = new Map<string, DesignToken>();
  private readonly byFlat = new Map<string, DesignToken>();
  private readonly out: CodeStyles = { uses: [], sheets: [], classes: [], files: new Set(), texts: new Map() };
  /** Which files Tailwind styles, so their classes are read. */
  private classFiles: (file: string) => boolean = () => false;
  /** Whether an import of a package is followed into node_modules: only while reading a Tailwind config. */
  private followPackages = false;

  constructor(
    private readonly root: string,
    tokens: readonly DesignToken[],
    private readonly modules: readonly string[],
    private readonly modeOf: (file: string) => Mode,
    private readonly cssPrefix = '--',
  ) {
    for (const t of tokens) {
      const segments = t.path.split('.');
      this.byPath.set(segments.map(norm).join('.'), t);
      this.byFlat.set(segments.map(norm).join(''), t);
    }
  }

  /** Whether a script is worth reading for styles. Other files are read only when one of these imports them. */
  static isCandidate(text: string): boolean {
    return CANDIDATE.test(text);
  }

  /** Whether a script may hold Tailwind classes. */
  static hasClasses(text: string): boolean {
    return CLASSES.test(text);
  }

  /** Reads the classes of the files Tailwind styles. */
  readClassesIn(files: (file: string) => boolean): void {
    this.classFiles = files;
  }

  /** A class binding in a Vue or Angular template, such as `:class="{ 'p-4': wide }"`. */
  addClassBinding(file: string, text: string, binding: { text: string; offset: number }, scripts: { text: string; offset: number; lang: string }[]): void {
    this.out.texts.set(file, text);
    const scope = scripts.filter((s) => /^(js|ts|jsx|tsx)$/.test(s.lang)).map((s) => this.ctxs.get(`${file}#script${s.offset}`) ?? this.context(`${file}#script${s.offset}`, s.text, s.offset, 'raw', file))[0];
    const tree = parseSource(`${file}.binding.ts`, `(${binding.text})`);
    const ctx: Ctx = { file, tree, base: binding.offset - 1, mode: 'raw', ...(scope ? { fallback: scope } : {}) };
    const statement = tree.statements[0];
    if (!statement || !typescript().isExpressionStatement(statement)) return;
    const expr = statement.expression;
    this.sinks.push(() => this.classesFrom(expr, ctx, 0));
  }

  /**
   * A module's default export, or `module.exports`, as far as it can be known without running it:
   * a Tailwind config. Imports of packages, such as a preset, are followed into node_modules.
   */
  readExport(file: string): Plain | undefined {
    this.followPackages = true;
    try {
      const ctx = this.load(file);
      if (!ctx) return undefined;
      const vals = this.exported(ctx, 'default', ctx, ctx.tree, 0);
      return this.plain(vals, 0);
    } finally {
      this.followPackages = false;
    }
  }

  /** A JavaScript or TypeScript file. */
  addScript(file: string, text: string): void {
    const ctx = this.context(file, text, 0, this.modeOf(file));
    this.out.texts.set(file, text);
    this.collect(ctx);
  }

  /** A Vue component's or Angular template's bindings, and a Vue component's scripts. */
  addMarkup(file: string, text: string, bindings: StyleBinding[], scripts: { text: string; offset: number; lang: string }[]): void {
    this.out.texts.set(file, text);
    let scope: Ctx | undefined;
    for (const script of scripts) {
      if (!/^(js|ts|jsx|tsx)$/.test(script.lang)) continue;
      const ctx = this.context(`${file}#script${script.offset}`, script.text, script.offset, 'raw', file);
      scope ??= ctx;
      this.collect(ctx);
    }
    for (const b of bindings) {
      // `(` before the expression, so an object literal isn't read as a block.
      const tree = parseSource(`${file}.binding.ts`, `(${b.text})`);
      const ctx: Ctx = { file, tree, base: b.offset - 1, mode: 'raw', ...(scope ? { fallback: scope } : {}) };
      const statement = tree.statements[0];
      if (!statement || !typescript().isExpressionStatement(statement)) continue;
      const expr = statement.expression;
      this.sinks.push(() => {
        this.out.files.add(file);
        if (b.property) {
          const cssProperty = cssPropertyOf(b.property);
          if (cssProperty) this.out.uses.push({ property: b.property, cssProperty, outcomes: this.outcomes(this.evaluate(expr, ctx, new Map(), 0), cssProperty, b.unit) });
        } else {
          this.readStyle(this.evaluate(expr, ctx, new Map(), 0), 0);
        }
      });
    }
  }

  /** Reads every style found. */
  read(): CodeStyles {
    for (const sink of this.sinks) sink();
    return this.out;
  }

  /** How a token is written in a file's code: through the file's own import of the token module when it has one. */
  writer(file: string): TokenWriter {
    const ctx = this.ctxs.get(file) ?? undefined;
    const module = this.modules[0];
    const access = (segments: string[]) => segments.map((s) => (/^[A-Za-z_$][\w$]*$/.test(s) ? `.${s}` : /^\d+$/.test(s) ? `[${s}]` : `['${s}']`)).join('');
    // Without a token module, the CSS variable, which works in a style on the web.
    if (!module) return (t) => ({ code: `'var(${this.cssPrefix}${t.name})'` });
    let whole: string | undefined;
    const named = new Map<string, string>();
    let flat: 'pascal' | 'camel' | 'upper' | undefined;
    for (const statement of ctx?.tree.statements ?? []) {
      const ts = typescript();
      if (!ts.isImportDeclaration(statement) || !ts.isStringLiteral(statement.moduleSpecifier) || !this.isTokenModule(statement.moduleSpecifier.text)) continue;
      const clause = statement.importClause;
      if (clause?.name) whole ??= clause.name.text;
      const bindings = clause?.namedBindings;
      if (bindings && ts.isNamespaceImport(bindings)) whole ??= bindings.name.text;
      if (bindings && ts.isNamedImports(bindings)) {
        for (const el of bindings.elements) {
          const imported = (el.propertyName ?? el.name).text;
          named.set(imported, el.name.text);
          if (this.byFlat.has(norm(imported)) && !this.byPath.has(norm(imported))) flat ??= /^[A-Z0-9_]+$/.test(imported) ? 'upper' : /^[A-Z]/.test(imported) ? 'pascal' : 'camel';
        }
      }
    }
    return (t) => {
      const segments = t.path.split('.');
      if (whole) return { code: `${whole}${access(segments)}` };
      if (flat) {
        const words = segments.flatMap((s) => s.split(/[-_]/)).filter(Boolean);
        const name = flat === 'upper' ? words.join('_').toUpperCase() : words.map((w, i) => (i === 0 && flat === 'camel' ? w : w[0]!.toUpperCase() + w.slice(1))).join('');
        return { code: named.get(name) ?? name, ...(named.has(name) ? {} : { import: `import { ${name} } from '${module}';` }) };
      }
      const local = named.get(segments[0]!);
      if (local) return { code: `${local}${access(segments.slice(1))}` };
      return { code: `tokens${access(segments)}`, import: `import * as tokens from '${module}';` };
    };
  }

  private isTokenModule(specifier: string): boolean {
    return this.modules.some((m) => specifier === m || specifier.startsWith(`${m}/`));
  }

  private context(key: string, text: string, base: number, mode: Mode, file = key): Ctx {
    const ctx: Ctx = { file, tree: parseSource(key.replace(/#.*$/, '').replace(/\.vue$/, '.vue.ts'), text), base, mode };
    this.ctxs.set(key, ctx);
    if (key !== file && !this.ctxs.has(file)) this.ctxs.set(file, ctx);
    return ctx;
  }

  /** A repo file's context, read the first time something imports it. */
  private load(file: string): Ctx | undefined {
    if (this.ctxs.has(file)) return this.ctxs.get(file) ?? undefined;
    const text = readText(join(this.root, file));
    if (typeof text !== 'string') {
      this.ctxs.set(file, null);
      return undefined;
    }
    this.out.texts.set(file, text);
    return this.context(file, text, 0, this.modeOf(file));
  }

  // ---- Finding styles ----

  private collect(ctx: Ctx): void {
    const ts = typescript();
    const classes = this.classFiles(ctx.file);
    const visit = (node: TS.Node) => {
      if (ts.isJsxAttribute(node) && ts.isIdentifier(node.name) && node.initializer && ts.isJsxExpression(node.initializer) && node.initializer.expression) {
        const expr = node.initializer.expression;
        if (node.name.text === 'style') this.sink(ctx, () => this.readStyle(this.evaluate(expr, ctx, new Map(), 0), 0));
        // Emotion's css prop: a function of it is given the theme.
        if (node.name.text === 'css') this.sink(ctx, () => this.readStyle(this.evaluate(expr, ctx, new Map(), 0), 0, [{ t: 'theme' }]));
      }
      if (classes && ts.isJsxAttribute(node) && ts.isIdentifier(node.name) && (node.name.text === 'className' || node.name.text === 'class') && node.initializer) {
        const init = node.initializer;
        if (ts.isStringLiteral(init)) this.out.classes.push({ file: ctx.file, offset: ctx.base + init.getStart(ctx.tree) + 1, text: init.text });
        else if (ts.isJsxExpression(init) && init.expression) {
          const expr = init.expression;
          this.sink(ctx, () => this.classesFrom(expr, ctx, 0));
        }
      }
      if (classes && ts.isCallExpression(node) && ts.isIdentifier(node.expression) && CLASS_CALLS.has(node.expression.text)) {
        const call = node;
        this.sink(ctx, () => this.classesFrom(call, ctx, 0));
      }
      if ((ts.isJsxOpeningElement(node) || ts.isJsxSelfClosingElement(node)) && node.tagName.getText(ctx.tree).split('.').pop() === 'ThemeProvider') {
        for (const attr of node.attributes.properties) {
          if (ts.isJsxAttribute(attr) && ts.isIdentifier(attr.name) && attr.name.text === 'theme' && attr.initializer && ts.isJsxExpression(attr.initializer) && attr.initializer.expression) {
            this.themes.push({ ctx, node: attr.initializer.expression });
          }
        }
      }
      if (ts.isTaggedTemplateExpression(node) && this.isCssTag(node.tag)) this.sink(ctx, () => this.readTemplate(node, ctx));
      if (ts.isCallExpression(node)) {
        const callee = node.expression.getText(ctx.tree);
        if (callee === 'StyleSheet.create') {
          const arg = node.arguments[0];
          if (arg) {
            this.sink(ctx, () => {
              for (const sheet of this.evaluate(arg, ctx, new Map(), 0)) {
                if (sheet.t !== 'obj') continue;
                for (const [, value] of this.members(sheet)) this.readStyle(value(), 0);
              }
            });
          }
        } else if (callee === 'css' || this.isStyledTag(node.expression)) {
          for (const arg of node.arguments) {
            if (ts.isObjectLiteralExpression(arg) || ts.isArrowFunction(arg) || ts.isFunctionExpression(arg)) this.sink(ctx, () => this.readStyle(this.evaluate(arg, ctx, new Map(), 0), 0));
          }
        }
      }
      ts.forEachChild(node, visit);
    };
    visit(ctx.tree);
  }

  private sink(ctx: Ctx, read: () => void): void {
    this.sinks.push(() => {
      this.out.files.add(ctx.file);
      read();
    });
  }

  /** `styled.div`, `styled(Card)`, `styled('div')`, and their `.attrs(...)`. */
  private isStyledTag(node: TS.Node): boolean {
    const ts = typescript();
    if (ts.isPropertyAccessExpression(node)) return (ts.isIdentifier(node.expression) && node.expression.text === 'styled') || this.isStyledTag(node.expression);
    if (ts.isCallExpression(node)) {
      const callee = node.expression;
      if (ts.isIdentifier(callee) && callee.text === 'styled') return true;
      return ts.isPropertyAccessExpression(callee) && callee.name.text === 'attrs' && this.isStyledTag(callee.expression);
    }
    return false;
  }

  private isCssTag(tag: TS.Node): boolean {
    const ts = typescript();
    return (ts.isIdentifier(tag) && CSS_TAGS.has(tag.text)) || this.isStyledTag(tag);
  }

  /** A CSS template: its text, with each `${...}` as a variable whose value is the expression's. */
  private readTemplate(node: TS.TaggedTemplateExpression, ctx: Ctx): void {
    const ts = typescript();
    const source = ctx.tree.text;
    const template = node.template;
    const segments: { textStart: number; fileStart: number; length: number }[] = [];
    const holes = new Map<string, () => Outcome[]>();
    const holeAt = new Map<number, number>();
    let text = '';
    const add = (from: number, to: number) => {
      segments.push({ textStart: text.length, fileStart: ctx.base + from, length: to - from });
      text += source.slice(from, to);
    };
    if (ts.isNoSubstitutionTemplateLiteral(template)) {
      add(template.getStart(ctx.tree) + 1, template.end - 1);
    } else {
      add(template.head.getStart(ctx.tree) + 1, template.head.end - 2);
      template.templateSpans.forEach((span, i) => {
        const name = `__h${i}`;
        const lit = span.literal;
        let from = lit.getStart(ctx.tree) + 1;
        const to = lit.end - (ts.isTemplateMiddle(lit) ? 2 : 1);
        // A unit right after the hole belongs to its value: `${gap}px`.
        const unit = /^(px|rem|em|%|vh|vw|ms|s|deg)(?![\w-])/.exec(source.slice(from, to))?.[1];
        if (unit) from += unit.length;
        const expr = span.expression;
        holeAt.set(text.length, ctx.base + expr.getStart(ctx.tree));
        text += `var(--${name})`;
        holes.set(name, () => this.outcomes(this.evaluate(expr, ctx, new Map(), 0, [{ t: 'props' }]), undefined, unit ?? ''));
        add(from, to);
      });
    }
    const map = (offset: number) => {
      for (const s of segments) if (offset >= s.textStart && offset <= s.textStart + s.length) return s.fileStart + offset - s.textStart;
      let best = ctx.base + template.getStart(ctx.tree);
      for (const [at, file] of holeAt) if (at <= offset) best = file;
      return best;
    };
    this.out.sheets.push({ file: ctx.file, block: { text, offset: 0, syntax: 'css' }, map, holes });
  }

  /** A style object, an array of them, or a function returning one. */
  private readStyle(vals: Val[], depth: number, args: Val[] = [{ t: 'props' }]): void {
    if (depth > MAX_DEPTH) return;
    for (const v of vals) {
      if (v.t === 'arr') for (const item of v.items) this.readStyle(item, depth + 1, args);
      if (v.t === 'fn') this.readStyle(this.call(v, args, depth + 1), depth + 1, args);
      if (v.t !== 'obj') continue;
      for (const [key, value] of this.members(v)) {
        if (/^[&:@]|[\s>,+~]/.test(key)) {
          this.readStyle(value(), depth + 1, args);
          continue;
        }
        // Angular's ngStyle takes a unit in the key: `'width.px': 8`.
        const unit = /^(.+)\.(px|rem|em|%)$/.exec(key);
        const property = unit ? unit[1]! : key;
        const cssProperty = cssPropertyOf(property);
        if (!cssProperty) continue;
        this.out.uses.push({ property, cssProperty, outcomes: this.outcomes(value(), cssProperty, unit?.[2], args) });
      }
    }
  }

  /** An object literal's members, spreads included, each evaluated when asked for. */
  private members(v: Val & { t: 'obj' }): [string, () => Val[]][] {
    const ts = typescript();
    const out: [string, () => Val[]][] = [];
    for (const prop of v.node.properties) {
      if (ts.isSpreadAssignment(prop)) {
        for (const base of this.evaluate(prop.expression, v.ctx, v.env, 0)) {
          if (base.t === 'obj') out.push(...this.members(base));
          // A group of tokens spread in, such as `...tokens.color`: each of its members.
          if (base.t === 'tok' && !base.token) for (const key of this.children(base.path).keys()) out.push([key, () => this.member([base], key, v.ctx, prop, 0)]);
        }
        continue;
      }
      const key = this.keyOf(prop.name, v.ctx);
      if (key === undefined) continue;
      if (ts.isPropertyAssignment(prop)) out.push([key, () => this.evaluate(prop.initializer, v.ctx, v.env, 0)]);
      else if (ts.isShorthandPropertyAssignment(prop)) out.push([key, () => this.lookup(prop.name, v.ctx, v.env, 0)]);
      else if (ts.isMethodDeclaration(prop)) out.push([key, () => [{ t: 'unknown', ctx: v.ctx, node: prop }]]);
    }
    return out;
  }

  private keyOf(name: TS.PropertyName | undefined, ctx: Ctx): string | undefined {
    const ts = typescript();
    if (!name) return undefined;
    if (ts.isIdentifier(name) || ts.isStringLiteral(name) || ts.isNumericLiteral(name) || ts.isNoSubstitutionTemplateLiteral(name)) return name.text;
    if (ts.isComputedPropertyName(name)) {
      const v = this.evaluate(name.expression, ctx, new Map(), 0);
      return v.length === 1 && v[0]!.t === 'lit' ? String(v[0]!.value) : undefined;
    }
    return undefined;
  }

  /** What a property's value can be, as literals in CSS text, token uses and unknowns. */
  private outcomes(vals: Val[], cssProperty: string | undefined, unit?: string, args: Val[] = [{ t: 'props' }], depth = 0): Outcome[] {
    const out: Outcome[] = [];
    for (const v of vals) {
      if (v.t === 'lit') {
        const start = v.node.getStart(v.ctx.tree);
        const quoted = typescript().isStringLiteralLike(v.node);
        const written = v.node.getText(v.ctx.tree);
        let text: string;
        if (typeof v.value === 'string') text = unit ? `${v.value}${unit}` : v.value;
        else if (unit !== undefined) text = `${v.value}${unit}`;
        else if (v.ctx.mode === 'raw' || v.value === 0) text = String(v.value);
        else if (v.ctx.mode === 'native') text = cssProperty === 'font-weight' ? String(v.value) : `${v.value}px`;
        else text = cssProperty && UNITLESS.has(cssProperty) ? String(v.value) : `${v.value}px`;
        out.push({ kind: 'literal', file: v.ctx.file, offset: v.ctx.base + start + (quoted ? 1 : 0), text, written: quoted ? text : written });
      } else if (v.t === 'tok') {
        out.push({ kind: 'token', file: v.ctx.file, offset: v.ctx.base + v.node.getStart(v.ctx.tree), ...(v.token ? { token: v.token } : {}) });
      } else if (v.t === 'unknown') {
        const written = v.node.getText(v.ctx.tree).replace(/\s+/g, ' ');
        out.push({ kind: 'unresolved', file: v.ctx.file, offset: v.ctx.base + v.node.getStart(v.ctx.tree), text: written.length > 60 ? `${written.slice(0, 59)}…` : written });
      } else if (v.t === 'fn' && depth < 4) {
        out.push(...this.outcomes(this.call(v, args, 0), cssProperty, unit, args, depth + 1));
      }
    }
    return out;
  }

  // ---- Following values ----

  private evaluate(node: TS.Expression, ctx: Ctx, env: Env, depth: number, args?: Val[]): Val[] {
    const unknown = (): Val[] => [{ t: 'unknown', ctx, node }];
    if (depth > MAX_DEPTH || this.evaluating.has(node)) return unknown();
    this.evaluating.add(node);
    try {
      const vals = this.evaluateNode(node, ctx, env, depth + 1);
      // A function in a CSS template hole is called with the component's props.
      if (args) return vals.flatMap((v) => (v.t === 'fn' ? this.call(v, args, depth + 1) : [v]));
      return vals.slice(0, MAX_OUTCOMES);
    } finally {
      this.evaluating.delete(node);
    }
  }

  private evaluateNode(node: TS.Expression, ctx: Ctx, env: Env, depth: number): Val[] {
    const ts = typescript();
    const unknown = (): Val[] => [{ t: 'unknown', ctx, node }];
    if (ts.isParenthesizedExpression(node) || ts.isAsExpression(node) || ts.isNonNullExpression(node) || ts.isTypeAssertionExpression(node) || ts.isSatisfiesExpression(node)) {
      return this.evaluate(node.expression, ctx, env, depth);
    }
    if (ts.isStringLiteral(node) || ts.isNoSubstitutionTemplateLiteral(node)) return [{ t: 'lit', ctx, node, value: node.text }];
    if (ts.isNumericLiteral(node)) return [{ t: 'lit', ctx, node, value: Number(node.text) }];
    if (ts.isPrefixUnaryExpression(node) && node.operator === ts.SyntaxKind.MinusToken && ts.isNumericLiteral(node.operand)) return [{ t: 'lit', ctx, node, value: -Number(node.operand.text) }];
    if (node.kind === ts.SyntaxKind.TrueKeyword || node.kind === ts.SyntaxKind.FalseKeyword || node.kind === ts.SyntaxKind.NullKeyword) return [];
    if (ts.isIdentifier(node)) return node.text === 'undefined' ? [] : this.lookup(node, ctx, env, depth);
    if (ts.isTemplateExpression(node)) {
      let texts = [node.head.text];
      for (const span of node.templateSpans) {
        const parts = this.evaluate(span.expression, ctx, env, depth);
        if (parts.length === 0 || parts.some((p) => p.t !== 'lit')) return unknown();
        texts = texts.flatMap((t) => parts.map((p) => `${t}${(p as { value: string | number }).value}${span.literal.text}`)).slice(0, MAX_OUTCOMES);
      }
      return texts.map((value) => ({ t: 'lit', ctx, node, value }));
    }
    if (ts.isTaggedTemplateExpression(node)) return this.isCssTag(node.tag) ? [{ t: 'css' }] : unknown();
    if (ts.isPropertyAccessExpression(node)) return this.member(this.evaluate(node.expression, ctx, env, depth), node.name.text, ctx, node, depth);
    if (ts.isElementAccessExpression(node)) {
      const key = this.evaluate(node.argumentExpression, ctx, env, depth);
      if (key.length !== 1 || key[0]!.t !== 'lit') return unknown();
      return this.member(this.evaluate(node.expression, ctx, env, depth), String(key[0]!.value), ctx, node, depth);
    }
    if (ts.isConditionalExpression(node)) return [...this.evaluate(node.whenTrue, ctx, env, depth), ...this.evaluate(node.whenFalse, ctx, env, depth)];
    if (ts.isBinaryExpression(node)) {
      const op = node.operatorToken.kind;
      if (op === ts.SyntaxKind.BarBarToken || op === ts.SyntaxKind.QuestionQuestionToken) return [...this.evaluate(node.left, ctx, env, depth), ...this.evaluate(node.right, ctx, env, depth)];
      if (op === ts.SyntaxKind.AmpersandAmpersandToken || op === ts.SyntaxKind.CommaToken) return this.evaluate(node.right, ctx, env, depth);
      const arithmetic = [ts.SyntaxKind.PlusToken, ts.SyntaxKind.MinusToken, ts.SyntaxKind.AsteriskToken, ts.SyntaxKind.SlashToken];
      if (arithmetic.includes(op)) {
        const [l, r] = [this.evaluate(node.left, ctx, env, depth), this.evaluate(node.right, ctx, env, depth)];
        if (l.length === 1 && r.length === 1 && l[0]!.t === 'lit' && r[0]!.t === 'lit') {
          const [a, b] = [l[0]!.value, r[0]!.value];
          if (typeof a === 'number' && typeof b === 'number') {
            const value = op === ts.SyntaxKind.PlusToken ? a + b : op === ts.SyntaxKind.MinusToken ? a - b : op === ts.SyntaxKind.AsteriskToken ? a * b : a / b;
            return [{ t: 'lit', ctx, node, value }];
          }
          if (op === ts.SyntaxKind.PlusToken) return [{ t: 'lit', ctx, node, value: `${a}${b}` }];
        }
      }
      return unknown();
    }
    if (ts.isObjectLiteralExpression(node)) return [{ t: 'obj', ctx, node, env }];
    if (ts.isArrayLiteralExpression(node)) {
      return [{ t: 'arr', items: node.elements.map((e) => (ts.isSpreadElement(e) ? this.evaluate(e.expression, ctx, env, depth) : this.evaluate(e, ctx, env, depth))) }];
    }
    if (ts.isArrowFunction(node) || ts.isFunctionExpression(node)) return [{ t: 'fn', ctx, node, env }];
    if (ts.isCallExpression(node)) {
      const callee = node.expression.getText(ctx.tree);
      if (PASS_THROUGH.has(callee)) return node.arguments.flatMap((a) => this.evaluate(a, ctx, env, depth));
      if (callee === 'Platform.select') {
        const choices = node.arguments[0] ? this.evaluate(node.arguments[0], ctx, env, depth) : [];
        return choices.flatMap((c) => (c.t === 'obj' ? this.members(c).flatMap(([, value]) => value()) : []));
      }
      if (/(^|\.)useTheme$/.test(callee)) return [{ t: 'theme' }];
      // CommonJS, as Tailwind 3's configs are often written.
      const spec = node.arguments[0];
      if (callee === 'require' && spec && ts.isStringLiteral(spec)) return this.imported(spec.text, '*', ctx, node, depth);
      return unknown();
    }
    return unknown();
  }

  /** Calls a function with the given first argument, and gives what it returns. */
  private call(fn: Val & { t: 'fn' }, args: Val[], depth: number): Val[] {
    const ts = typescript();
    const env: Env = new Map(fn.env);
    const first = fn.node.parameters[0];
    if (first) env.set(first, args);
    const body = fn.node.body;
    if (!body) return [];
    if (!ts.isBlock(body)) return this.evaluate(body, fn.ctx, env, depth);
    const returns: Val[] = [];
    const visit = (n: TS.Node) => {
      if (ts.isReturnStatement(n) && n.expression) returns.push(...this.evaluate(n.expression, fn.ctx, env, depth));
      if (!ts.isFunctionLike(n)) ts.forEachChild(n, visit);
    };
    ts.forEachChild(body, visit);
    return returns;
  }

  private member(bases: Val[], key: string, ctx: Ctx, node: TS.Node, depth: number): Val[] {
    const out: Val[] = [];
    for (const v of bases) {
      if (v.t === 'tok') {
        const path = [...v.path, key];
        out.push({ t: 'tok', ctx: v.ctx, node, path, ...(this.tokenAt(path) ? { token: this.tokenAt(path)! } : {}) });
      } else if (v.t === 'obj') {
        const found = this.members(v).filter(([k]) => k === key);
        if (found.length > 0) out.push(...found[found.length - 1]![1]());
        else out.push({ t: 'unknown', ctx, node });
      } else if (v.t === 'arr' && /^\d+$/.test(key)) {
        out.push(...(v.items[Number(key)] ?? []));
      } else if (v.t === 'props') {
        out.push(...(key === 'theme' ? [{ t: 'theme' } as Val] : [{ t: 'unknown', ctx, node } as Val]));
      } else if (v.t === 'theme') {
        const themes = this.theme(depth);
        if (themes.length === 0) out.push({ t: 'unknown', ctx, node });
        else out.push(...this.member(themes, key, ctx, node, depth + 1));
      } else if (v.t === 'module') {
        out.push(...this.exported(v.ctx, key, ctx, node, depth + 1));
      } else {
        out.push({ t: 'unknown', ctx, node });
      }
    }
    return out.slice(0, MAX_OUTCOMES);
  }

  /** The objects passed to `ThemeProvider` in the repo, evaluated once. */
  private theme(depth: number): Val[] {
    if (!this.themeVals) {
      this.themeVals = [];
      this.themeVals = this.themes.flatMap(({ ctx, node }) => this.evaluate(node, ctx, new Map(), depth));
    }
    return this.themeVals;
  }

  /** The token a path into the token module names, ignoring leading segments such as the module's own `tokens`. */
  private tokenAt(path: string[]): DesignToken | undefined {
    for (let i = 0; i < path.length; i++) {
      const rest = path.slice(i);
      const t = rest.length === 1 ? this.byFlat.get(norm(rest[0]!)) ?? this.byPath.get(norm(rest[0]!)) : this.byPath.get(rest.map(norm).join('.'));
      if (t) return t;
    }
    return undefined;
  }

  /** What a name refers to where it's used: a parameter, a variable, a function or an import. */
  private lookup(id: TS.Identifier, ctx: Ctx, env: Env, depth: number): Val[] {
    const ts = typescript();
    const name = id.text;
    for (let scope: TS.Node | undefined = id.parent; scope; scope = scope.parent) {
      if (ts.isFunctionLike(scope)) {
        for (const param of scope.parameters) {
          const found = this.bind(param.name, name);
          if (found) return this.member2(env.get(param) ?? [{ t: 'unknown', ctx, node: id }], found, ctx, id, depth);
        }
      }
      const statements = ts.isSourceFile(scope) || ts.isBlock(scope) || ts.isModuleBlock(scope) || ts.isCaseClause(scope) || ts.isDefaultClause(scope) ? scope.statements : undefined;
      if (!statements) continue;
      for (const s of statements) {
        const found = this.declared(s, name, ctx, env, depth, id);
        if (found) return found;
      }
    }
    if (ctx.fallback) {
      for (const s of ctx.fallback.tree.statements) {
        const found = this.declared(s, name, ctx.fallback, new Map(), depth, id);
        if (found) return found;
      }
    }
    return [{ t: 'unknown', ctx, node: id }];
  }

  /** The value a statement gives a name, if it declares it. */
  private declared(s: TS.Statement, name: string, ctx: Ctx, env: Env, depth: number, at: TS.Node): Val[] | undefined {
    const ts = typescript();
    if (ts.isVariableStatement(s)) {
      for (const d of s.declarationList.declarations) {
        const path = this.bind(d.name, name);
        if (!path) continue;
        if (!d.initializer) return [{ t: 'unknown', ctx, node: d }];
        return this.member2(this.evaluate(d.initializer, ctx, env, depth), path, ctx, d.initializer, depth);
      }
    }
    if (ts.isFunctionDeclaration(s) && s.name?.text === name) return [{ t: 'fn', ctx, node: s, env }];
    if (ts.isImportDeclaration(s) && ts.isStringLiteral(s.moduleSpecifier)) {
      const clause = s.importClause;
      const spec = s.moduleSpecifier.text;
      if (clause?.name?.text === name) return this.imported(spec, 'default', ctx, at, depth);
      const bindings = clause?.namedBindings;
      if (bindings && ts.isNamespaceImport(bindings) && bindings.name.text === name) return this.imported(spec, '*', ctx, at, depth);
      if (bindings && ts.isNamedImports(bindings)) {
        const el = bindings.elements.find((e) => e.name.text === name);
        if (el) return this.imported(spec, (el.propertyName ?? el.name).text, ctx, at, depth);
      }
    }
    return undefined;
  }

  /** The path of property names to a name in a binding pattern, `[]` for the name itself, or undefined if it isn't there. */
  private bind(pattern: TS.BindingName, name: string): string[] | undefined {
    const ts = typescript();
    if (ts.isIdentifier(pattern)) return pattern.text === name ? [] : undefined;
    if (ts.isObjectBindingPattern(pattern)) {
      for (const el of pattern.elements) {
        const key = el.propertyName && (ts.isIdentifier(el.propertyName) || ts.isStringLiteral(el.propertyName)) ? el.propertyName.text : ts.isIdentifier(el.name) ? el.name.text : undefined;
        const inner = this.bind(el.name, name);
        if (inner && key !== undefined) return [key, ...inner];
      }
    }
    if (ts.isArrayBindingPattern(pattern)) {
      for (const [i, el] of pattern.elements.entries()) {
        if (ts.isOmittedExpression(el)) continue;
        const inner = this.bind(el.name, name);
        if (inner) return [String(i), ...inner];
      }
    }
    return undefined;
  }

  private member2(vals: Val[], path: string[], ctx: Ctx, node: TS.Node, depth: number): Val[] {
    return path.reduce((acc, key) => this.member(acc, key, ctx, node, depth), vals);
  }

  /** What an import gives: a token reference, a repo module's export, or nothing known. */
  private imported(spec: string, name: string, ctx: Ctx, at: TS.Node, depth: number): Val[] {
    if (this.isTokenModule(spec)) {
      if (name === 'default' || name === '*') return [{ t: 'tok', ctx, node: at, path: [] }];
      const token = this.tokenAt([name]);
      return [{ t: 'tok', ctx, node: at, path: [name], ...(token ? { token } : {}) }];
    }
    if (!spec.startsWith('.') && !this.followPackages) return [{ t: 'unknown', ctx, node: at }];
    const target = spec.startsWith('.') ? this.resolve(ctx.file, spec) : this.resolvePackage(ctx.file, spec);
    const loaded = target ? this.load(target) : undefined;
    if (!loaded) return [{ t: 'unknown', ctx, node: at }];
    if (name === '*') return [{ t: 'module', ctx: loaded }];
    return this.exported(loaded, name, ctx, at, depth);
  }

  /** A repo file an import names: the path, or with an extension, or its index. */
  private resolve(from: string, spec: string): string | undefined {
    const base = posix.join(posix.dirname(from), spec);
    for (const candidate of [base, ...EXTENSIONS.map((e) => base + e), ...EXTENSIONS.map((e) => `${base}/index${e}`)]) {
      if (EXTENSIONS.some((e) => candidate.endsWith(e)) && existsSync(join(this.root, candidate))) return candidate;
    }
    return undefined;
  }

  /** A package's file an import names, from the nearest node_modules: its entry, or the file a subpath names. */
  private resolvePackage(from: string, spec: string): string | undefined {
    const parts = spec.split('/');
    const name = spec.startsWith('@') ? parts.slice(0, 2).join('/') : parts[0]!;
    const sub = parts.slice(spec.startsWith('@') ? 2 : 1).join('/');
    for (let dir = posix.dirname(from); ; dir = posix.dirname(dir)) {
      const pkg = posix.join(dir === '.' ? '' : dir, 'node_modules', name);
      const manifest = readText(join(this.root, pkg, 'package.json'));
      if (typeof manifest === 'string') {
        if (sub) return this.resolve(posix.join(pkg, 'x'), `./${sub}`);
        let entry: unknown;
        try {
          const json = JSON.parse(manifest) as { exports?: unknown; main?: string; module?: string };
          const dot = json.exports && typeof json.exports === 'object' && '.' in json.exports ? (json.exports as Record<string, unknown>)['.'] : json.exports;
          entry = typeof dot === 'string' ? dot : dot && typeof dot === 'object' ? ((dot as Record<string, unknown>).require ?? (dot as Record<string, unknown>).import ?? (dot as Record<string, unknown>).default) : undefined;
          entry = typeof entry === 'string' ? entry : json.main ?? json.module ?? 'index.js';
        } catch {
          return undefined;
        }
        return this.resolve(posix.join(pkg, 'x'), `./${String(entry).replace(/^\.\//, '')}`);
      }
      if (dir === '.' || dir === '' || dir === '/') return undefined;
    }
  }

  /** What a module exports under a name. */
  private exported(target: Ctx, name: string, ctx: Ctx, at: TS.Node, depth: number): Val[] {
    const ts = typescript();
    if (depth > MAX_DEPTH) return [{ t: 'unknown', ctx, node: at }];
    const exportedHere = (s: TS.Statement) => ts.canHaveModifiers(s) && (ts.getModifiers(s) ?? []).some((m) => m.kind === ts.SyntaxKind.ExportKeyword);
    for (const s of target.tree.statements) {
      if (name === 'default' && ts.isExportAssignment(s)) return this.evaluate(s.expression, target, new Map(), depth);
      if (exportedHere(s)) {
        const found = this.declared(s, name, target, new Map(), depth, at);
        if (found) return found;
      }
      if (ts.isExportDeclaration(s) && s.exportClause && ts.isNamedExports(s.exportClause)) {
        const el = s.exportClause.elements.find((e) => e.name.text === name);
        if (!el) continue;
        const local = (el.propertyName ?? el.name).text;
        if (s.moduleSpecifier && ts.isStringLiteral(s.moduleSpecifier)) return this.imported(s.moduleSpecifier.text, local, target, at, depth + 1);
        for (const t of target.tree.statements) {
          const found = this.declared(t, local, target, new Map(), depth, at);
          if (found) return found;
        }
      }
    }
    for (const s of target.tree.statements) {
      if (ts.isExportDeclaration(s) && !s.exportClause && s.moduleSpecifier && ts.isStringLiteral(s.moduleSpecifier)) {
        const found = this.imported(s.moduleSpecifier.text, name, target, at, depth + 1);
        if (!found.every((v) => v.t === 'unknown')) return found;
      }
    }
    // CommonJS: `module.exports = {...}` and `exports.name = ...`.
    for (const s of target.tree.statements) {
      if (!ts.isExpressionStatement(s) || !ts.isBinaryExpression(s.expression) || s.expression.operatorToken.kind !== ts.SyntaxKind.EqualsToken) continue;
      const left = s.expression.left.getText(target.tree);
      if (left === 'module.exports') {
        const whole = this.evaluate(s.expression.right, target, new Map(), depth);
        return name === 'default' ? whole : this.member(whole, name, ctx, at, depth + 1);
      }
      if (left === `exports.${name}` || left === `module.exports.${name}`) return this.evaluate(s.expression.right, target, new Map(), depth);
    }
    return [{ t: 'unknown', ctx, node: at }];
  }

  // ---- Tailwind ----

  /** The members of a group of tokens a path names, by their next segment. */
  private children(path: string[]): Map<string, true> {
    const out = new Map<string, true>();
    for (let i = 0; i <= path.length; i++) {
      const prefix = path.slice(i).map(norm);
      for (const [key] of this.byPath) {
        const segments = key.split('.');
        if (segments.length > prefix.length && prefix.every((p, n) => segments[n] === p)) out.set(this.segmentOf(key, prefix.length), true);
      }
      if (out.size > 0) return out;
    }
    return out;
  }

  /** A token path's segment as the tokens file writes it. */
  private segmentOf(key: string, index: number): string {
    return this.byPath.get(key)!.path.split('.')[index]!;
  }

  /** Values as plain data, for a config: objects with their entries, and what can't be known with where it is. */
  private plain(vals: Val[], depth: number): Plain | undefined {
    const ts = typescript();
    const whereOf = (ctx: Ctx, node: TS.Node): Where => ({ file: ctx.file, offset: ctx.base + node.getStart(ctx.tree), text: node.getText(ctx.tree).replace(/\s+/g, ' ').slice(0, 60) });
    if (vals.length !== 1 || depth > MAX_DEPTH) {
      const known = vals.find((v): v is Val & { ctx: Ctx; node: TS.Node } => 'node' in v && 'ctx' in v);
      return known ? { t: 'unknown', at: whereOf(known.ctx, known.node) } : undefined;
    }
    const v = vals[0]!;
    if (v.t === 'lit') return { t: 'lit', value: v.value };
    if (v.t === 'tok') {
      if (v.token) return { t: 'tok', token: v.token };
      const entries: [string, Plain][] = [];
      for (const key of this.children(v.path).keys()) {
        const child = this.plain(this.member([v], key, v.ctx, v.node, depth + 1), depth + 1);
        if (child) entries.push([key, child]);
      }
      return entries.length > 0 ? { t: 'obj', entries } : { t: 'unknown', at: whereOf(v.ctx, v.node) };
    }
    if (v.t === 'arr') return { t: 'arr', items: v.items.map((item) => this.plain(item, depth + 1)).filter((p): p is Plain => Boolean(p)) };
    if (v.t === 'module') return this.plain(this.exported(v.ctx, 'default', v.ctx, v.ctx.tree, depth + 1), depth + 1);
    if (v.t === 'obj') {
      const entries: [string, Plain][] = [];
      let partial: Where | undefined;
      for (const prop of v.node.properties) {
        if (ts.isSpreadAssignment(prop)) {
          const spread = this.plain(this.evaluate(prop.expression, v.ctx, v.env, depth + 1), depth + 1);
          if (spread?.t === 'obj') {
            entries.push(...spread.entries);
            partial ??= spread.partial;
          } else partial ??= whereOf(v.ctx, prop);
          continue;
        }
        const key = this.keyOf(prop.name, v.ctx);
        if (key === undefined) {
          partial ??= whereOf(v.ctx, prop);
          continue;
        }
        const value = ts.isPropertyAssignment(prop)
          ? this.evaluate(prop.initializer, v.ctx, v.env, depth + 1)
          : ts.isShorthandPropertyAssignment(prop)
            ? this.lookup(prop.name, v.ctx, v.env, depth + 1)
            : [{ t: 'unknown', ctx: v.ctx, node: prop } as Val];
        const child = this.plain(value, depth + 1);
        if (child) entries.push([key, child]);
      }
      return { t: 'obj', entries, ...(partial ? { partial } : {}) };
    }
    if (v.t === 'fn' || v.t === 'unknown') return { t: 'unknown', at: whereOf(v.ctx, v.node) };
    return undefined;
  }

  /** The class lists an expression can give, each where it's written. A class built from parts when the code runs is dynamic. */
  private classesFrom(node: TS.Expression, ctx: Ctx, depth: number): void {
    const ts = typescript();
    if (depth > MAX_DEPTH) return;
    this.out.files.add(ctx.file);
    const push = (offset: number, text: string, dynamic = false): void => {
      this.out.classes.push({ file: ctx.file, offset: ctx.base + offset, text, ...(dynamic ? { dynamic: true as const } : {}) });
    };
    if (ts.isParenthesizedExpression(node) || ts.isAsExpression(node) || ts.isNonNullExpression(node) || ts.isSatisfiesExpression(node)) return this.classesFrom(node.expression, ctx, depth + 1);
    if (ts.isStringLiteral(node) || ts.isNoSubstitutionTemplateLiteral(node)) return push(node.getStart(ctx.tree) + 1, node.text);
    if (ts.isTemplateExpression(node)) {
      const source = ctx.tree.text;
      const pieces = [{ from: node.head.getStart(ctx.tree) + 1, to: node.head.end - 2 }];
      for (const span of node.templateSpans) pieces.push({ from: span.literal.getStart(ctx.tree) + 1, to: span.literal.end - (ts.isTemplateMiddle(span.literal) ? 2 : 1) });
      let carry: { offset: number; text: string } | undefined;
      pieces.forEach((piece, i) => {
        let text = source.slice(piece.from, piece.to);
        let from = piece.from;
        if (i > 0) {
          // The word the hole before this piece is part of, if it touches one.
          const lead = /^\S*/.exec(text)![0];
          if (carry || lead) push(carry?.offset ?? from, `${carry?.text ?? ''}\${…}${lead}`, true);
          else this.classesFrom(node.templateSpans[i - 1]!.expression, ctx, depth + 1);
          text = text.slice(lead.length);
          from += lead.length;
          carry = undefined;
        }
        if (i < pieces.length - 1) {
          const tail = /\S*$/.exec(text)![0];
          if (tail) carry = { offset: from + text.length - tail.length, text: tail };
          text = text.slice(0, text.length - tail.length);
        }
        if (text.trim()) push(from, text);
      });
      return;
    }
    if (ts.isConditionalExpression(node)) {
      this.classesFrom(node.whenTrue, ctx, depth + 1);
      return this.classesFrom(node.whenFalse, ctx, depth + 1);
    }
    if (ts.isBinaryExpression(node)) {
      const op = node.operatorToken.kind;
      if (op !== ts.SyntaxKind.AmpersandAmpersandToken) this.classesFrom(node.left, ctx, depth + 1);
      return this.classesFrom(node.right, ctx, depth + 1);
    }
    if (ts.isArrayLiteralExpression(node)) {
      for (const e of node.elements) this.classesFrom(ts.isSpreadElement(e) ? e.expression : e, ctx, depth + 1);
      return;
    }
    if (ts.isObjectLiteralExpression(node)) {
      // clsx's and Vue's objects: each key is a class list, set when its value is true.
      for (const prop of node.properties) {
        if (!ts.isPropertyAssignment(prop) && !ts.isShorthandPropertyAssignment(prop)) continue;
        const name = prop.name;
        if (ts.isStringLiteral(name) || ts.isNoSubstitutionTemplateLiteral(name)) push(name.getStart(ctx.tree) + 1, name.text);
        else if (ts.isIdentifier(name)) push(name.getStart(ctx.tree), name.text);
      }
      return;
    }
    if (ts.isCallExpression(node) && ts.isIdentifier(node.expression) && CLASS_CALLS.has(node.expression.text)) {
      const [first, ...rest] = node.arguments;
      if (node.expression.text === 'cva' || node.expression.text === 'tv') {
        if (first) this.classesFrom(first, ctx, depth + 1);
        for (const config of rest) this.variantClasses(config, ctx, depth + 1);
        return;
      }
      for (const arg of node.arguments) this.classesFrom(arg, ctx, depth + 1);
      return;
    }
    if (ts.isIdentifier(node) || ts.isPropertyAccessExpression(node) || ts.isElementAccessExpression(node)) {
      // A name: followed to where its classes are written, in this file or another.
      const vals = this.evaluate(node, ctx, new Map(), depth + 1);
      const follow = (v: Val) => {
        if ((v.t === 'lit' && typeof v.value === 'string') || v.t === 'obj') {
          const expr = v.node as TS.Expression;
          if (ts.isStringLiteral(expr) || ts.isNoSubstitutionTemplateLiteral(expr) || ts.isTemplateExpression(expr) || ts.isObjectLiteralExpression(expr)) this.classesFrom(expr, v.ctx, depth + 1);
        } else if (v.t === 'arr') for (const item of v.items) item.forEach(follow);
      };
      vals.forEach(follow);
    }
  }

  /** The classes in cva's and tailwind-variants' config: its variants' values, and compound variants' `class`. */
  private variantClasses(node: TS.Expression, ctx: Ctx, depth: number): void {
    const ts = typescript();
    if (depth > MAX_DEPTH || !ts.isObjectLiteralExpression(node)) return;
    for (const prop of node.properties) {
      if (!ts.isPropertyAssignment(prop)) continue;
      const key = this.keyOf(prop.name, ctx);
      if (key === 'defaultVariants') continue;
      const value = prop.initializer;
      if (key === 'class' || key === 'className' || key === 'base') this.classesFrom(value, ctx, depth + 1);
      else if (key === 'compoundVariants' && ts.isArrayLiteralExpression(value)) for (const e of value.elements) this.variantClasses(e, ctx, depth + 1);
      else if (ts.isObjectLiteralExpression(value)) this.variantClasses(value, ctx, depth + 1);
      else if (key !== 'compoundVariants') this.classesFrom(value, ctx, depth + 1);
    }
  }
}
