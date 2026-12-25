import { join, posix, relative, sep } from 'node:path';
import type { Adapter, AdapterFile, CollectedFact, Diagnostic, EntryContext, FileResult, Instance, JsonValue, Props, ScanContext } from 'ds-scanner-contract';
import { readManifests } from '../catalog/manifest.js';
import { parseComponents, parseTemplateFile, type NgElement } from '../parse/angular.js';
import { parseHtmlFile, parseLit, type HtmlAttribute, type HtmlElement } from '../parse/html.js';
import { PARSED_EXTENSIONS, readText, parseSource, typescript, type ParseError, type TS } from '../parse/typescript.js';
import { parseVueFile, type VueElement } from '../parse/vue.js';
import { parseErrorWarnings, unmatchedTagWarning, unreadableWarning } from '../parse/warnings.js';
import { packageOf, topLevelBinding } from '../scan/resolver.js';
import { findDeclaration, memo, perEntry, rootExpressions, setDefinition, Wrappers, type Definition, type RootSite } from '../scan/wrappers.js';
import { templateProps as angularProps } from './angular.js';
import { JSX_CONTRACT_VERSION, jsxProps } from './jsx.js';
import { templateProps as vueProps } from './vue.js';

/** The contract version the Web Components adapter was written for; a test checks it against contract.json. */
export const WEB_COMPONENTS_CONTRACT_VERSION = JSX_CONTRACT_VERSION;

/** Names with a hyphen that the HTML spec reserves, so they're never custom elements. */
const RESERVED = new Set([
  'annotation-xml',
  'color-profile',
  'font-face',
  'font-face-src',
  'font-face-uri',
  'font-face-format',
  'font-face-name',
  'missing-glyph',
]);

/** The packages Lit's `@customElement` decorator is imported from, including their subpaths, such as `lit/decorators.js`. */
const LIT_PACKAGES = new Set(['lit', 'lit-element', '@lit/reactive-element']);

/** What one file tells the others: a tag it defines, or an Angular template it points to. */
type Fact = { kind: 'defined'; tag: string } | { kind: 'angular-template'; path: string };

export const webComponentsAdapter: Adapter = {
  name: 'web-components',
  contractVersion: WEB_COMPONENTS_CONTRACT_VERSION,
  extensions: [...PARSED_EXTENSIONS, '.html', '.vue'],
  collect,
  scanFile,
};

function isScript(path: string): boolean {
  return PARSED_EXTENSIONS.some((ext) => path.endsWith(ext));
}

async function collect(file: AdapterFile, context: EntryContext): Promise<JsonValue[]> {
  if (!isScript(file.path)) return [];
  const text = readText(file.absolutePath);
  if (typeof text !== 'string') return [];
  const facts: Fact[] = definedTags(parseSource(file.absolutePath, text)).map((tag) => ({ kind: 'defined', tag }));
  if (text.includes('@angular/core')) {
    const parsed = await parseComponents(file.absolutePath, text, { templates: false });
    for (const component of parsed.components) {
      if (component.templateUrl) facts.push({ kind: 'angular-template', path: repoPath(context.root, component.templateUrl.path) });
    }
  }
  return facts as unknown as JsonValue[];
}

/** The tags a file defines: `customElements.define('x-a', A)`, and Lit's `@customElement('x-a')`. */
function definedTags(tree: TS.SourceFile): string[] {
  const ts = typescript();
  const tags: string[] = [];
  const visit = (node: TS.Node): void => {
    if (ts.isCallExpression(node) && node.arguments[0] && ts.isStringLiteralLike(node.arguments[0])) {
      const callee = node.expression;
      const isDefine =
        ts.isPropertyAccessExpression(callee) &&
        callee.name.text === 'define' &&
        // customElements.define, or window., globalThis. or self.customElements.define.
        ((ts.isIdentifier(callee.expression) && callee.expression.text === 'customElements') ||
          (ts.isPropertyAccessExpression(callee.expression) && callee.expression.name.text === 'customElements'));
      const isDecorator = ts.isDecorator(node.parent) && ts.isIdentifier(callee) && isLitCustomElement(ts, tree, callee.text);
      if (isDefine || isDecorator) tags.push(node.arguments[0].text.toLowerCase());
    }
    ts.forEachChild(node, visit);
  };
  visit(tree);
  return tags;
}

function isLitCustomElement(ts: typeof TS, tree: TS.SourceFile, name: string): boolean {
  const binding = topLevelBinding(ts, tree, name);
  return binding?.kind === 'import' && binding.imported === 'customElement' && LIT_PACKAGES.has(packageOf(binding.specifier)?.package ?? '');
}

function repoPath(root: string, path: string): string {
  return relative(root, path).split(sep).join(posix.sep);
}

/**
 * A custom element tag found in a file. `html` tags, in HTML files and Lit templates, are all
 * reported; `framework` tags, in JSX, Vue and Angular templates, only when they're the design system's.
 */
interface Found {
  tag: string;
  fromExpression?: boolean;
  line: number;
  column: number;
  mode: 'html' | 'framework';
  syntax: Instance['syntax'];
  props: Props;
}

async function scanFile(file: AdapterFile, context: ScanContext): Promise<FileResult> {
  const tags = tagsFor(context);
  const result = await tags.scan(file.path);
  return { instances: await tags.wrappers.add(result.instances), diagnostics: result.diagnostics };
}

/** A file's instances, without `wraps`. */
async function scanSource(file: AdapterFile, context: ScanContext, tags: Tags): Promise<FileResult> {
  const tag = (d: Diagnostic): Diagnostic => ({ ...d, entry: context.entry, adapter: context.adapter });
  const read = await readFile(file, tags);
  if ('unreadable' in read) return { instances: [], diagnostics: [tag(unreadableWarning(file.path, read.unreadable))] };

  const { found, errors } = read;
  const recovered = errors.length > 0;
  const instances: Instance[] = [];
  const unmatched = new Map<string, { tag: string; line: number; column: number; uses: number }>();
  for (const element of found) {
    const source = element.fromExpression ? 'unresolved' : tags.source(element.tag, element.mode);
    if (!source) continue;
    if (source === 'prefixed') {
      const seen = unmatched.get(element.tag);
      if (seen) seen.uses += 1;
      else unmatched.set(element.tag, { tag: element.tag, line: element.line, column: element.column, uses: 1 });
    }
    // Fields in the order the other adapters give them: component, entry, adapter, platform, source, then where.
    const where = { entry: context.entry, adapter: context.adapter, platform: 'web-components' };
    const position = {
      file: file.path,
      line: element.line,
      column: element.column,
      syntax: element.syntax,
      props: element.props,
      ...(recovered ? { recovered: true as const } : {}),
    };
    const instance: Instance =
      source === 'unresolved' || source === 'prefixed'
        ? { component: null, ...where, source: 'unresolved', ...position }
        : { component: element.tag, ...where, source, ...position };
    const defined = source === 'local' ? tags.definedIn(element.tag) : undefined;
    if (defined) setDefinition(instance, { file: defined, name: element.tag });
    instances.push(instance);
  }

  const diagnostics: Diagnostic[] = [];
  diagnostics.push(...parseErrorWarnings(file.path, errors));
  for (const { tag: written, line, column, uses } of unmatched.values()) {
    diagnostics.push(unmatchedTagWarning('web-components', file.path, line, column, written, uses));
  }
  return { instances, diagnostics: diagnostics.map(tag) };
}

/**
 * Reads a file with the parser its framework's adapter uses, so a syntax error gives the same
 * warning from both, and the core keeps it once.
 */
async function readFile(file: AdapterFile, tags: Tags): Promise<{ found: Found[]; errors: ParseError[] } | { unreadable: string }> {
  const found: Found[] = [];

  if (file.path.endsWith('.html')) {
    if (tags.angularTemplates.has(file.path)) {
      const parsed = await parseTemplateFile(file.absolutePath);
      if ('unreadable' in parsed) return parsed;
      found.push(...angularElements(parsed.elements));
      return { found, errors: parsed.errors };
    }
    const parsed = await parseHtmlFile(file.absolutePath);
    if ('unreadable' in parsed) return parsed;
    found.push(...htmlElements(parsed.elements));
    return { found, errors: parsed.errors };
  }

  if (file.path.endsWith('.vue')) {
    const parsed = parseVueFile(file.absolutePath);
    if ('unreadable' in parsed) return parsed;
    found.push(...vueElements(parsed.template));
    for (const script of parsed.scripts) found.push(...jsxElements(script.tree));
    return { found: found.sort(byPosition), errors: parsed.errors };
  }

  const text = readText(file.absolutePath);
  if (typeof text !== 'string') return text;
  const lit = await parseLit(file.absolutePath, text);
  const errors = [...lit.errors];
  for (const template of lit.templates) found.push(...htmlElements(template.elements));
  found.push(...jsxElements(lit.tree));
  if (text.includes('@angular/core')) {
    // An Angular component's inline templates. Its script's errors are already in the list.
    const angular = await parseComponents(file.absolutePath, text);
    for (const component of angular.components) if (component.template) found.push(...angularElements(component.template));
    const known = new Set(errors.map(errorKey));
    for (const error of angular.errors) if (!known.has(errorKey(error))) errors.push(error);
    errors.sort(byPosition);
  }
  return { found: found.sort(byPosition), errors };
}

function errorKey(error: ParseError): string {
  return `${error.line}:${error.column}:${error.message}`;
}

/** The custom element tags in an HTML file or a Lit template, all reported. */
function htmlElements(elements: readonly HtmlElement[]): Found[] {
  return elements.flatMap((e) => [
    ...(e.fromExpression || e.tag.includes('-')
      ? [
          {
            tag: e.tag,
            ...(e.fromExpression ? { fromExpression: true } : {}),
            line: e.line,
            column: e.column,
            mode: 'html' as const,
            syntax: 'html' as const,
            props: htmlProps(e.attributes),
          },
        ]
      : []),
    ...htmlElements(e.children),
  ]);
}

/** The hyphenated tags in an Angular template, reported when they're the design system's. */
function angularElements(elements: readonly NgElement[]): Found[] {
  return elements.flatMap((e) => {
    const tag = e.tag.toLowerCase();
    const own: Found[] = tag.includes('-')
      ? [{ tag, line: e.line, column: e.column, mode: 'framework', syntax: 'template', props: angularProps(e.attributes) }]
      : [];
    return [...own, ...angularElements(e.children)];
  });
}

/** The hyphenated lowercase tags in a Vue template, reported when they're the design system's. */
function vueElements(elements: readonly VueElement[]): Found[] {
  return elements.flatMap((e) => {
    const own: Found[] =
      e.tag.includes('-') && e.tag === e.tag.toLowerCase()
        ? [{ tag: e.tag, line: e.line, column: e.column, mode: 'framework', syntax: 'template', props: vueProps(e.attributes) }]
        : [];
    return [...own, ...vueElements(e.children)];
  });
}

/** The hyphenated JSX tags in a tree, such as `<failte-badge>`, reported when they're the design system's. */
function jsxElements(tree: TS.SourceFile): Found[] {
  const ts = typescript();
  const found: Found[] = [];
  const visit = (node: TS.Node): void => {
    if ((ts.isJsxSelfClosingElement(node) || ts.isJsxOpeningElement(node)) && ts.isIdentifier(node.tagName) && node.tagName.text.includes('-')) {
      const { line, character } = tree.getLineAndCharacterOfPosition(node.getStart(tree));
      found.push({
        tag: node.tagName.text.toLowerCase(),
        line: line + 1,
        column: character + 1,
        mode: 'framework',
        syntax: 'jsx',
        props: jsxProps(ts, node.attributes),
      });
    }
    ts.forEachChild(node, visit);
  };
  visit(tree);
  return found;
}

/**
 * The props of a tag in an HTML file or a Lit template, by the name as written. Lit's `.`, `?` and
 * `@` keep their prefix, so `.items` never clashes with an `items` attribute.
 */
export function htmlProps(attributes: readonly HtmlAttribute[]): Props {
  const props: Props = {};
  for (const attribute of attributes) props[attribute.written] = attribute.bound ? { expression: true } : (attribute.value ?? true);
  return props;
}

type TagSource = 'ds' | 'local' | 'third-party' | 'prefixed' | 'unresolved' | undefined;

/**
 * What an entry knows about tags: the design system's, from its manifests and the catalog; those the
 * repo defines; and the Angular templates its components point to. Built once per entry from every
 * file's facts: the facts are the same array for every file of an entry.
 */
class Tags {
  readonly angularTemplates = new Set<string>();
  readonly wrappers: Wrappers;
  private readonly ds: Set<string>;
  /** The tags the repo defines, with the first file that defines each. */
  private readonly local = new Map<string, string>();
  private readonly prefix: string | undefined;
  private readonly scans = new Map<string, Promise<FileResult>>();

  constructor(private readonly context: ScanContext) {
    this.wrappers = new Wrappers({ instances: async (path) => (await this.scan(path)).instances, roots: (d) => litRoots(context.root, d) }, context.customElements);
    const { tags } = readManifests(context.root, context.options.manifest);
    this.ds = new Set([...tags, ...(context.catalogNames ?? [])].map((t) => t.toLowerCase()));
    const prefix = context.options.tagPrefix;
    this.prefix = typeof prefix === 'string' && prefix ? prefix.toLowerCase() : undefined;
    for (const { file, fact } of context.facts as readonly (CollectedFact & { fact: unknown })[]) {
      const f = fact as Fact;
      if (f.kind === 'defined') {
        if (!this.local.has(f.tag)) this.local.set(f.tag, file);
      }
      else this.angularTemplates.add(f.path);
    }
  }

  /** A file's instances, without `wraps`, scanned once per entry. */
  scan(path: string): Promise<FileResult> {
    return memo(this.scans, path, () => scanSource({ path, absolutePath: join(this.context.root, path) }, this.context, this));
  }

  /** The file that defines a tag the repo defines. */
  definedIn(tag: string): string | undefined {
    return this.local.get(tag);
  }

  /**
   * A tag's source, or undefined when it isn't counted. `prefixed` is a tag that starts with the
   * design system's prefix but isn't in its manifest: unresolved, with a warning.
   */
  source(tag: string, mode: Found['mode']): TagSource {
    if (!tag.includes('-') || RESERVED.has(tag)) return undefined;
    if (this.ds.has(tag)) return 'ds';
    if (mode === 'framework') return undefined;
    if (this.local.has(tag)) return 'local';
    if (this.prefix && tag.startsWith(this.prefix)) return 'prefixed';
    return 'third-party';
  }
}

const known = new WeakMap<readonly CollectedFact[], Tags>();

function tagsFor(context: ScanContext): Tags {
  return perEntry(known, context.facts, () => new Tags(context));
}

/** The entry's wrapper check, which `init` asks what a design system component is built on. */
export function webComponentWrappers(context: ScanContext): Wrappers {
  return tagsFor(context).wrappers;
}

/**
 * The root of a custom element the repo defines: the one top-level element of the `html` template
 * its class's `render()` returns. Undefined when it returns anything else, such as two elements.
 */
async function litRoots(root: string, definition: Definition): Promise<RootSite[] | undefined> {
  const text = readText(join(root, definition.file));
  if (typeof text !== 'string') return undefined;
  const parsed = await parseLit(join(root, definition.file), text);
  const ts = typescript();
  const tree = parsed.tree;
  const roots = rootExpressions(ts, definingClass(ts, tree, definition.name));
  if (!roots || roots.length === 0) return undefined;
  const sites: RootSite[] = [];
  for (const expression of roots) {
    if (!ts.isTaggedTemplateExpression(expression)) return undefined;
    const { line, character } = tree.getLineAndCharacterOfPosition(expression.tag.getStart(tree));
    const template = parsed.templates.find((t) => t.line === line + 1 && t.column === character + 1);
    if (!template || template.elements.length !== 1) return undefined;
    const element = template.elements[0]!;
    sites.push({ file: definition.file, line: element.line, column: element.column, tag: element.tag });
  }
  return sites;
}

/** The class a file defines a tag with: Lit's `@customElement('x-a')`, or `customElements.define('x-a', A)`. */
function definingClass(ts: typeof TS, tree: TS.SourceFile, tag: string): TS.Node | undefined {
  let found: TS.Node | undefined;
  const visit = (node: TS.Node): void => {
    if (found) return;
    if (ts.isCallExpression(node) && node.arguments[0] && ts.isStringLiteralLike(node.arguments[0]) && node.arguments[0].text.toLowerCase() === tag) {
      if (ts.isDecorator(node.parent) && ts.isClassLike(node.parent.parent)) {
        found = node.parent.parent;
        return;
      }
      const target = node.arguments[1];
      if (target && ts.isPropertyAccessExpression(node.expression) && node.expression.name.text === 'define') {
        found = ts.isIdentifier(target) ? findDeclaration(ts, tree, target.text) : target;
        return;
      }
    }
    ts.forEachChild(node, visit);
  };
  visit(tree);
  return found;
}

function byPosition(a: { line: number; column: number }, b: { line: number; column: number }): number {
  return a.line - b.line || a.column - b.column;
}
