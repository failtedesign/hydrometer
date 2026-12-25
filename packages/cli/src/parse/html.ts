import type * as Ng from '@angular/compiler';
import { packageOf, topLevelBinding } from '../scan/resolver.js';
import { angularCompiler } from './angular.js';
import { readText, syntaxErrors, typescript, parseSource, type ParseError, type TS } from './typescript.js';

/** An attribute of an element, as written, at its 1-based line and column in the file. */
export interface HtmlAttribute {
  /**
   * In HTML files every attribute is an `attribute`. In Lit templates the prefix gives the kind:
   * - `attribute`: `label="Save"`, `label=${x}` or `disabled`.
   * - `property`: `.items=${list}`.
   * - `boolean`: `?disabled=${off}`.
   * - `event`: `@click=${save}`.
   */
  kind: 'attribute' | 'property' | 'boolean' | 'event';
  /** The name without its Lit prefix: `items`, `disabled`, `click`. */
  name: string;
  /** The name as written: `.items`, `?disabled`, `@click`. */
  written: string;
  /** The value, without its quotes, when it's static; null when there's none, as in `disabled`, or when it's bound. */
  value: string | null;
  /** Whether the value uses a Lit expression, as in `label=${x}` or `label="Hi ${name}"`. */
  bound: boolean;
  line: number;
  column: number;
}

/** An element, at the 1-based line and column of its `<` in the file. */
export interface HtmlElement {
  /** The tag name, in lowercase: `failte-card`. A tag built from an expression keeps its text: `${tag}`. */
  tag: string;
  /** Set when the tag name is built from a Lit expression, as in `<${tag}>`, so it can't be known. */
  fromExpression?: true;
  line: number;
  column: number;
  attributes: HtmlAttribute[];
  /** The elements inside it, including inside `<template>`. */
  children: HtmlElement[];
}

/** A parsed HTML file: its top-level elements and its syntax errors, in file order. */
export interface HtmlDocument {
  elements: HtmlElement[];
  errors: ParseError[];
}

/** A Lit `html` template, at the 1-based line and column of its tag, as in `html`. */
export interface LitTemplate {
  line: number;
  column: number;
  /** Its top-level elements, at the positions of the file the template is in. */
  elements: HtmlElement[];
}

/** A parsed JavaScript or TypeScript file: its tree, its Lit templates, and the syntax errors in both. */
export interface ParsedLitFile {
  tree: TS.SourceFile;
  /** Every `html` template, in file order, including those nested in another template's expressions. */
  templates: LitTemplate[];
  errors: ParseError[];
}

/** The packages Lit's `html` tag is imported from, including their subpaths, such as `lit/static-html.js`. */
const LIT_PACKAGES = new Set(['lit', 'lit-html', 'lit-element']);

/**
 * Stands in for each character of a Lit expression, so the HTML parser sees the template without its
 * `${…}` and positions don't move. A character from the Unicode private use area: never in real markup.
 */
const MARK = '';

/** Elements whose end tag HTML lets you leave out, on top of those Angular's tag definitions close by themselves. */
const OPTIONAL_END = new Set(['html', 'head', 'body', 'colgroup', 'caption']);

/** Elements whose content is text, not markup, so a `<` inside them isn't a tag. */
const RAW_TEXT = new Set(['script', 'style', 'textarea', 'title']);

/** Angular errors that HTML doesn't have: browsers ignore the `/` of `<div/>` and keep an unknown `&entity;` as text. */
const NOT_HTML_ERRORS = [/^Only void, custom and foreign elements can be self closed/, /^Unknown entity/];

/** Reads and parses an HTML file. Never throws for the file's content or access. */
export async function parseHtmlFile(path: string): Promise<HtmlDocument | { unreadable: string }> {
  const text = readText(path);
  if (typeof text !== 'string') return text;
  return parseHtml(path, text);
}

/** Parses the text of an HTML file. */
export async function parseHtml(path: string, text: string): Promise<HtmlDocument> {
  const ng = await angularCompiler();
  const errors: ParseError[] = [];
  const elements = parseMarkup(ng, path, text, text, { start: 0, end: text.length, lit: false }, errors);
  errors.sort(byPosition);
  return { elements, errors };
}

/** Reads and parses a JavaScript or TypeScript file and its Lit templates. Never throws for the file's content or access. */
export async function parseLitFile(path: string): Promise<ParsedLitFile | { unreadable: string }> {
  const text = readText(path);
  if (typeof text !== 'string') return text;
  return parseLit(path, text);
}

/** Parses the text of a JavaScript or TypeScript file and each of its Lit `html` templates. */
export async function parseLit(path: string, text: string): Promise<ParsedLitFile> {
  const ng = await angularCompiler();
  const ts = typescript();
  const tree = parseSource(path, text);
  const errors = [...syntaxErrors(tree)];
  const templates: LitTemplate[] = [];
  const isHtmlTag = litTagTest(ts, tree);

  const visit = (node: TS.Node): void => {
    if (ts.isTaggedTemplateExpression(node) && isHtmlTag(node.tag)) {
      const at = tree.getLineAndCharacterOfPosition(node.tag.getStart(tree));
      const template = node.template;
      const start = template.getStart(tree) + 1;
      const end = text[template.end - 1] === '`' && template.end - 1 >= start ? template.end - 1 : template.end;
      const masked = ts.isTemplateExpression(template) ? maskExpressions(ts, tree, text, template) : text;
      const elements = parseMarkup(ng, path, masked, text, { start, end, lit: true }, errors);
      templates.push({ line: at.line + 1, column: at.character + 1, elements });
    }
    ts.forEachChild(node, visit);
  };
  visit(tree);

  errors.sort(byPosition);
  return { tree, templates, errors };
}

/**
 * Whether a template's tag is Lit's `html`: imported from Lit under any name, as in `html` or
 * `import { html as h }`, or read from a namespace import, as in `lit.html`.
 */
function litTagTest(ts: typeof TS, tree: TS.SourceFile): (tag: TS.Expression) => boolean {
  const known = new Map<string, ReturnType<typeof topLevelBinding>>();
  const binding = (name: string) => {
    if (!known.has(name)) known.set(name, topLevelBinding(ts, tree, name));
    return known.get(name);
  };
  const fromLit = (specifier: string) => LIT_PACKAGES.has(packageOf(specifier)?.package ?? '');
  return (tag) => {
    if (ts.isIdentifier(tag)) {
      const b = binding(tag.text);
      return b?.kind === 'import' && b.imported === 'html' && fromLit(b.specifier);
    }
    if (ts.isPropertyAccessExpression(tag) && tag.name.text === 'html' && ts.isIdentifier(tag.expression)) {
      const b = binding(tag.expression.text);
      return b?.kind === 'namespace' && fromLit(b.specifier);
    }
    return false;
  };
}

/**
 * The file's text with each `${…}` of a template replaced by placeholder characters of the same
 * length: an `x`, so a tag name built from it still starts with a letter, then `MARK`s. Line breaks
 * stay, so lines and columns don't move. Nested templates are inside the expressions, so they go too;
 * each is parsed on its own.
 */
function maskExpressions(ts: typeof TS, tree: TS.SourceFile, text: string, template: TS.TemplateExpression): string {
  const pieces: string[] = [];
  let copied = 0;
  let before: TS.Node = template.head;
  for (const span of template.templateSpans) {
    // From the `$` of `${`, at the end of the text before, to the `}` that starts the text after.
    const from = before.end - 2;
    const to = span.literal.getStart(tree) + 1;
    pieces.push(text.slice(copied, from));
    pieces.push(text.slice(from, to).replace(/[^\r\n]/g, (_, i: number) => (i === 0 ? 'x' : MARK)));
    copied = to;
    before = span.literal;
  }
  pieces.push(text.slice(copied));
  return pieces.join('');
}

/**
 * Parses `text` between `start` and `end` with Angular's HTML parser, read as HTML: no Angular
 * blocks, ICU messages or `@let`. In a Lit template the text is a JavaScript string's content.
 * `original` is the text before expressions were masked, for the text of a tag built from one.
 */
function parseMarkup(
  ng: typeof Ng,
  path: string,
  text: string,
  original: string,
  { start, end, lit }: { start: number; end: number; lit: boolean },
  errors: ParseError[],
): HtmlElement[] {
  const lowered = lowerTagNames(text, start, end);
  const options: NonNullable<Parameters<Ng.HtmlParser['parse']>[2]> = {
    tokenizeExpansionForms: false,
    tokenizeBlocks: false,
    tokenizeLet: false,
  };
  if (lit) {
    const before = text.slice(0, start);
    const startLine = before.split('\n').length - 1;
    const startCol = start - (before.lastIndexOf('\n') + 1);
    Object.assign(options, { escapedString: true, range: { startPos: start, startLine, startCol, endPos: end } });
  }
  const result = new ng.HtmlParser().parse(lowered, path, options);
  for (const e of result.errors) {
    if (NOT_HTML_ERRORS.some((pattern) => pattern.test(e.msg))) continue;
    // Browsers accept any HTML, so nothing here is a syntax error: it's markup that may be misread.
    errors.push({ message: e.msg, line: e.span.start.line + 1, column: e.span.start.col + 1, markup: true });
  }
  return collect(ng, result.rootNodes, original, lit, errors);
}

/**
 * The text with every tag name between `start` and `end` in lowercase, as HTML reads them, so
 * `<TABLE>…</table>` is one element to Angular's parser, which compares names as written. Only
 * letters change, so positions don't move. Comments, attribute values and the content of elements
 * such as `<script>` are left alone.
 */
function lowerTagNames(text: string, start: number, end: number): string {
  const pieces: string[] = [];
  let copied = 0;
  let lower: string | undefined;
  let i = start;
  while (i < end) {
    if (text.startsWith('<!--', i)) {
      const close = text.indexOf('-->', i + 4);
      i = close < 0 || close >= end ? end : close + 3;
      continue;
    }
    if (text[i] !== '<') {
      i++;
      continue;
    }
    let j = i + 1;
    const closing = text[j] === '/';
    if (closing) j++;
    if (!/[A-Za-z]/.test(text[j] ?? '')) {
      i++;
      continue;
    }
    const nameStart = j;
    while (j < end && !/[\s/>"'=<]/.test(text[j]!)) j++;
    const name = text.slice(nameStart, j);
    const lowerName = name.toLowerCase();
    if (lowerName !== name) {
      pieces.push(text.slice(copied, nameStart), lowerName);
      copied = j;
    }
    // To the end of the tag, over quoted attribute values, which may hold a `>`.
    while (j < end && text[j] !== '>') {
      const quote = text[j];
      if (quote === '"' || quote === "'") {
        const close = text.indexOf(quote, j + 1);
        j = close < 0 || close >= end ? end : close + 1;
      } else j++;
    }
    i = j;
    if (!closing && RAW_TEXT.has(lowerName)) {
      lower ??= text.toLowerCase();
      const close = lower.indexOf(`</${lowerName}`, j);
      i = close < 0 || close >= end ? end : close;
    }
  }
  if (copied === 0) return text;
  pieces.push(text.slice(copied));
  return pieces.join('');
}

/** The elements among the parser's nodes. An element left without its end tag is reported, unless HTML lets it be left out. */
function collect(ng: typeof Ng, nodes: readonly Ng.Node[], original: string, lit: boolean, errors: ParseError[]): HtmlElement[] {
  const out: HtmlElement[] = [];
  for (const node of nodes) {
    if (!(node instanceof ng.Element)) continue;
    const name = ng.splitNsName(node.name)[1];
    const line = node.startSourceSpan.start.line + 1;
    const column = node.startSourceSpan.start.col + 1;
    if (
      !node.endSourceSpan &&
      !node.isSelfClosing &&
      !node.isVoid &&
      !OPTIONAL_END.has(name) &&
      !ng.getHtmlTagDefinition(name).closedByParent &&
      !errors.some((e) => e.line === line && e.column === column)
    ) {
      errors.push({ message: `Element "${name}" is missing its end tag.`, line, column, markup: true });
    }
    const element: HtmlElement = { tag: name, line, column, attributes: [], children: collect(ng, node.children, original, lit, errors) };
    if (name.includes(MARK)) {
      // The tag as written, such as `${tag}`, right after the `<`.
      const at = node.startSourceSpan.start.offset + 1;
      element.tag = original.slice(at, at + name.length);
      element.fromExpression = true;
    }
    for (const attr of node.attrs) {
      // `<div ${ref(x)}>`: a Lit directive on the element, not an attribute.
      if (attr.name.includes(MARK)) continue;
      element.attributes.push(attribute(attr, lit));
    }
    out.push(element);
  }
  return out;
}

const LIT_PREFIXES: Record<string, HtmlAttribute['kind']> = { '.': 'property', '?': 'boolean', '@': 'event' };

function attribute(attr: Ng.Attribute, lit: boolean): HtmlAttribute {
  const kind = (lit && LIT_PREFIXES[attr.name[0]!]) || 'attribute';
  const bound = lit && attr.value.includes(MARK);
  return {
    kind,
    name: kind === 'attribute' ? attr.name : attr.name.slice(1),
    written: attr.name,
    value: attr.valueSpan && !bound ? attr.value : null,
    bound,
    line: attr.sourceSpan.start.line + 1,
    column: attr.sourceSpan.start.col + 1,
  };
}

function byPosition(a: ParseError, b: ParseError): number {
  return a.line - b.line || a.column - b.column;
}
