import { existsSync, readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import vm from 'node:vm';
import type * as VueCompiler from '@vue/compiler-dom';
import { readText, syntaxErrors, typescript, type ParseError, type TS } from './typescript.js';

// vendor/ sits next to src/ and dist/, so the same relative path works in both.
const VENDORED = fileURLToPath(new URL('../../vendor/vue-compiler-dom.js', import.meta.url));

let loaded: typeof VueCompiler | undefined;

/**
 * Vue's template parser, bundled with the CLI. It's the self-contained build, which defines a global;
 * it runs once, on first use, and the global is returned rather than kept.
 */
function vueCompiler(): typeof VueCompiler {
  if (!loaded) {
    if (!existsSync(VENDORED)) throw new Error(`The bundled Vue template parser is missing: ${VENDORED}. Run npm run build.`);
    loaded = vm.runInThisContext(`${readFileSync(VENDORED, 'utf8')}\n;VueCompilerDOM`, { filename: VENDORED }) as typeof VueCompiler;
  }
  return loaded;
}

/** An attribute of a template tag, as written, at its 1-based line and column in the file. */
export type VueAttribute = { line: number; column: number } & (
  | /** `title="Accounts"`, or `disabled` with no value (`value: null`). */ { kind: 'static'; name: string; value: string | null }
  /** `:open="open"` or `v-bind:open="open"`. `name` is null for a dynamic argument, `:[key]`. */
  | { kind: 'bound'; name: string | null; expression: string; modifiers: string[] }
  /** `v-bind="obj"`: every property of the object becomes a prop. */
  | { kind: 'spread'; expression: string }
  /** `@click="go"` or `v-on:click`. `name` is null for `v-on="handlers"` or a dynamic argument. */
  | { kind: 'event'; name: string | null; expression?: string; modifiers: string[] }
  /** Any other directive, such as `v-model`, `v-if` or `v-slot:item`, by its name without `v-`. */
  | { kind: 'directive'; name: string; argument?: string; expression?: string; modifiers: string[] }
);

/** A tag in a template, at the 1-based line and column of its `<` in the file. */
export interface VueElement {
  tag: string;
  /** What Vue takes it for: an HTML element, a component (including custom elements and `<component>`), `<slot>` or `<template>`. */
  kind: 'element' | 'component' | 'slot' | 'template';
  line: number;
  column: number;
  attributes: VueAttribute[];
  /** The tags inside it. */
  children: VueElement[];
}

/** A `<script>` or `<script setup>` block, parsed with positions that are the file's. */
export interface VueScript {
  setup: boolean;
  lang: 'ts' | 'tsx' | 'js' | 'jsx';
  tree: TS.SourceFile;
}

/** A template that isn't read: written in another language, such as pug, or loaded from another file. */
export type TemplateNotRead = { lang: string } | { src: string };

export interface ParsedVue {
  /** The tags of the `<template>` block, empty when there's none or it isn't read. */
  template: VueElement[];
  scripts: VueScript[];
  /** Syntax errors in every block, in file order, at their position in the file. */
  errors: ParseError[];
  templateNotRead?: TemplateNotRead;
  /** The languages of script blocks that aren't read, such as `coffee`, in file order. */
  scriptsNotRead?: string[];
}

/** A parsed `.vue` file, or the reason it can't be read, as for `parseFile`. */
export type ParsedVueFile = ParsedVue | { unreadable: string };

const SCRIPT_LANGS: Record<string, VueScript['lang']> = { ts: 'ts', tsx: 'tsx', js: 'js', jsx: 'jsx', '': 'js' };

/** Reads and parses a Vue single-file component. Never throws for the file's content or access. */
export function parseVueFile(path: string): ParsedVueFile {
  const text = readText(path);
  return typeof text === 'string' ? parseVue(path, text) : text;
}

/** Parses the text of a Vue single-file component. */
export function parseVue(path: string, text: string): ParsedVue {
  const vue = vueCompiler();
  const errors: ParseError[] = [];
  const root = vue.parse(text, {
    // Splits the file into its blocks; only the template's content is read as HTML.
    parseMode: 'sfc',
    onError: (error) => {
      const at = (error as VueCompiler.CompilerError).loc?.start;
      errors.push({ message: error.message, line: at?.line ?? 1, column: at?.column ?? 1 });
    },
    // The parser decodes entities with the browser's DOM, which Node doesn't have. Attribute
    // values are kept as written instead.
    decodeEntities: (raw: string) => raw,
    // Deprecation notices would print to the terminal; nothing here needs them.
    onWarn: () => {},
  });

  const result: ParsedVue = { template: [], scripts: [], errors };
  let templateSeen = false;
  for (const block of root.children) {
    if (block.type !== vue.NodeTypes.ELEMENT) continue;
    if (block.tag === 'template' && !templateSeen) {
      templateSeen = true;
      const lang = staticAttribute(vue, block, 'lang');
      const src = staticAttribute(vue, block, 'src');
      if (src !== undefined) result.templateNotRead = { src: src ?? '' };
      else if (lang && lang !== 'html') result.templateNotRead = { lang };
      else result.template = elements(vue, block.children, errors);
    } else if (block.tag === 'script') {
      // A script loaded with src is its own file, read when an entry covers it.
      if (staticAttribute(vue, block, 'src') !== undefined) continue;
      const written = staticAttribute(vue, block, 'lang') ?? '';
      const lang = SCRIPT_LANGS[written];
      if (!lang) {
        (result.scriptsNotRead ??= []).push(written);
        continue;
      }
      const tree = parseScript(path, text, block, lang);
      result.scripts.push({ setup: staticAttribute(vue, block, 'setup') !== undefined, lang, tree });
      errors.push(...syntaxErrors(tree));
    }
  }
  errors.sort((a, b) => a.line - b.line || a.column - b.column);
  return result;
}

/**
 * Parses a script block's content where it sits: everything before it is blanked out, keeping line
 * breaks, so the tree's positions are the file's.
 */
function parseScript(path: string, text: string, block: VueCompiler.ElementNode, lang: VueScript['lang']): TS.SourceFile {
  const ts = typescript();
  const start = block.innerLoc?.start.offset ?? block.loc.end.offset;
  const end = block.innerLoc?.end.offset ?? start;
  const padded = text.slice(0, start).replace(/[^\r\n]/g, ' ') + text.slice(start, end);
  const kinds = { ts: ts.ScriptKind.TS, tsx: ts.ScriptKind.TSX, js: ts.ScriptKind.JSX, jsx: ts.ScriptKind.JSX };
  // JavaScript blocks are read with JSX, as the shared parser reads .js files.
  return ts.createSourceFile(path, padded, ts.ScriptTarget.Latest, true, kinds[lang]);
}

/** A static attribute's value: `undefined` when the block doesn't have it, `null` when it has no value. */
function staticAttribute(vue: typeof VueCompiler, node: VueCompiler.ElementNode, name: string): string | null | undefined {
  for (const prop of node.props) {
    if (prop.type === vue.NodeTypes.ATTRIBUTE && prop.name === name) return prop.value ? prop.value.content : null;
  }
  return undefined;
}

const KINDS: Record<number, VueElement['kind']> = { 0: 'element', 1: 'component', 2: 'slot', 3: 'template' };

/** The elements among a template's nodes, with their attributes and the elements inside them. */
function elements(vue: typeof VueCompiler, nodes: VueCompiler.TemplateChildNode[], errors: ParseError[]): VueElement[] {
  const out: VueElement[] = [];
  for (const node of nodes) {
    if (node.type === vue.NodeTypes.ELEMENT) {
      out.push({
        tag: node.tag,
        kind: KINDS[node.tagType] ?? 'element',
        line: node.loc.start.line,
        column: node.loc.start.column,
        attributes: node.props.map((prop) => attribute(vue, prop, errors)),
        children: elements(vue, node.children, errors),
      });
    }
  }
  return out;
}

function attribute(vue: typeof VueCompiler, prop: VueCompiler.AttributeNode | VueCompiler.DirectiveNode, errors: ParseError[]): VueAttribute {
  const at = { line: prop.loc.start.line, column: prop.loc.start.column };
  if (prop.type === vue.NodeTypes.ATTRIBUTE) {
    // A tag left without its `>`, as in `<Card :x="a" <Button />`, reads the next tag as attribute
    // names. Vue accepts it, so it's reported as markup, not a syntax error, and the instances are recovered.
    if (prop.name.includes('<')) {
      errors.push({ message: `Unexpected "<" in an attribute name: a tag before it may be missing its ">".`, ...at, markup: true });
    }
    return { kind: 'static', name: prop.name, value: prop.value ? prop.value.content : null, ...at };
  }
  const argument = prop.arg && prop.arg.type === vue.NodeTypes.SIMPLE_EXPRESSION ? prop.arg : undefined;
  const name = argument?.isStatic ? argument.content : null;
  const expression = prop.exp && prop.exp.type === vue.NodeTypes.SIMPLE_EXPRESSION ? prop.exp.content : undefined;
  const modifiers = prop.modifiers.map((m) => (typeof m === 'string' ? m : m.content));
  if (prop.name === 'bind') {
    if (!prop.arg) return { kind: 'spread', expression: expression ?? '', ...at };
    return { kind: 'bound', name, expression: expression ?? '', modifiers, ...at };
  }
  if (prop.name === 'on') return { kind: 'event', name, ...(expression !== undefined ? { expression } : {}), modifiers, ...at };
  return {
    kind: 'directive',
    name: prop.name,
    ...(argument ? { argument: argument.content } : {}),
    ...(expression !== undefined ? { expression } : {}),
    modifiers,
    ...at,
  };
}
