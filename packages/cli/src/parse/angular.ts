import { existsSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import type * as Ng from '@angular/compiler';
import { topLevelBinding } from '../scan/resolver.js';
import { readText, syntaxErrors, typescript, parseSource, type ParseError, type TS } from './typescript.js';

// vendor/ sits next to src/ and dist/, so the same relative path works in both.
const VENDORED = fileURLToPath(new URL('../../vendor/angular-compiler/compiler.mjs', import.meta.url));

let loaded: Promise<typeof Ng> | undefined;

/**
 * Angular's compiler, bundled with the CLI, for its HTML parser, which also reads HTML files and Lit
 * templates. It's an ES module, so it's loaded once, on first use, with a dynamic import.
 */
export function angularCompiler(): Promise<typeof Ng> {
  if (!loaded) {
    if (!existsSync(VENDORED)) throw new Error(`The bundled Angular template parser is missing: ${VENDORED}. Run npm run build.`);
    loaded = import(pathToFileURL(VENDORED).href) as Promise<typeof Ng>;
  }
  return loaded;
}

/** An attribute of a template element, as written, at its 1-based line and column in the file. */
export interface NgAttribute {
  /**
   * - `static`: `title="Accounts"`, or `disabled` with no value.
   * - `property`: `[title]`, `bind-title`, `[attr.x]`, `[class.x]` or `[style.x]`.
   * - `event`: `(click)` or `on-click`.
   * - `two-way`: `[(ngModel)]` or `bindon-ngModel`.
   * - `structural`: `*ngIf`.
   * - `reference`: `#card` or `ref-card`.
   * - `variable`: `let-item` on `<ng-template>`.
   * - `animation`: `@fade` or `[@fade]`.
   */
  kind: 'static' | 'property' | 'event' | 'two-way' | 'structural' | 'reference' | 'variable' | 'animation';
  /** The name without its brackets or prefix: `title`, `attr.x`, `click`, `ngModel`, `ngIf`, `card`. */
  name: string;
  /** The name as written: `[title]`, `(click)`, `*ngIf`. */
  written: string;
  /** The value as written, without its quotes; null when there's none, as in `disabled`. */
  value: string | null;
  line: number;
  column: number;
}

/** An element in a template, at the 1-based line and column of its `<` in the file. */
export interface NgElement {
  tag: string;
  line: number;
  column: number;
  attributes: NgAttribute[];
  /** The elements inside it, including inside control flow blocks. */
  children: NgElement[];
  /** Set when it's directly inside a control flow block, such as `@if`, or an ICU message, rather than an element. */
  inBlock?: true;
}

/** A parsed template: its top-level elements and its syntax errors, in file order. */
export interface NgTemplate {
  elements: NgElement[];
  errors: ParseError[];
}

/** An `@Component` decorator in a `.ts` file. */
export interface NgComponent {
  /** The decorated class, or null for an anonymous one. */
  className: string | null;
  /** The `selector` option, when it's a plain string. */
  selector?: string;
  /** The 1-based line and column of the decorator's `@`. */
  line: number;
  column: number;
  /** The elements of the inline `template`, at the `.ts` file's positions. */
  template?: NgElement[];
  /** `templateUrl` as written, and the file it leads to, beside the `.ts` file. */
  templateUrl?: { written: string; path: string };
  /** Set when `template` or `templateUrl` isn't a plain string, such as `header + body`, so it isn't read. */
  templateNotRead?: true;
  /**
   * The class's instance properties set directly to a name, by property: `CloseIcon` for
   * `protected readonly CloseIcon = CloseIcon`, so a template binding to the property can be followed.
   */
  properties?: Record<string, string>;
}

/** A parsed component file: its tree, its components, and every syntax error in it and its inline templates. */
export interface ParsedAngularFile {
  tree: TS.SourceFile;
  components: NgComponent[];
  errors: ParseError[];
}

/** Reads and parses an external template, such as `app.component.html`. Never throws for the file's content or access. */
export async function parseTemplateFile(path: string): Promise<NgTemplate | { unreadable: string }> {
  const text = readText(path);
  if (typeof text !== 'string') return text;
  return parseTemplate(path, text);
}

/**
 * Parses a template. With `range`, only that part of `text` is parsed, as a JavaScript string's
 * content, so positions are those of the file the string is in.
 */
export async function parseTemplate(path: string, text: string, range?: { start: number; end: number }): Promise<NgTemplate> {
  const ng = await angularCompiler();
  const options: NonNullable<Parameters<Ng.HtmlParser['parse']>[2]> = { tokenizeExpansionForms: true, tokenizeBlocks: true, tokenizeLet: true };
  if (range) {
    const before = text.slice(0, range.start);
    const startLine = before.split('\n').length - 1;
    const startCol = range.start - (before.lastIndexOf('\n') + 1);
    Object.assign(options, { escapedString: true, range: { startPos: range.start, startLine, startCol, endPos: range.end } });
  }
  const result = new ng.HtmlParser().parse(text, path, options);
  const errors: ParseError[] = result.errors.map((e) => ({ message: e.msg, line: e.span.start.line + 1, column: e.span.start.col + 1 }));
  const elements = collect(ng, result.rootNodes, errors);
  errors.sort((a, b) => a.line - b.line || a.column - b.column);
  return { elements, errors };
}

/** Reads and parses a component file: the TypeScript, and every `@Component`'s inline template. */
export async function parseComponentFile(path: string): Promise<ParsedAngularFile | { unreadable: string }> {
  const text = readText(path);
  if (typeof text !== 'string') return text;
  return parseComponents(path, text);
}

/** Parses the text of a component file. With `templates: false`, inline templates are left unparsed. */
export async function parseComponents(path: string, text: string, settings: { templates?: boolean } = {}): Promise<ParsedAngularFile> {
  const ts = typescript();
  const tree = parseSource(path, text);
  const errors = [...syntaxErrors(tree)];
  const components: NgComponent[] = [];

  for (const statement of tree.statements) {
    if (!ts.isClassDeclaration(statement)) continue;
    for (const decorator of ts.getDecorators(statement) ?? []) {
      const options = componentOptions(ts, tree, decorator);
      if (!options) continue;
      const at = tree.getLineAndCharacterOfPosition(decorator.getStart(tree));
      const component: NgComponent = { className: statement.name?.text ?? null, line: at.line + 1, column: at.character + 1 };
      for (const property of options.properties) {
        if (!ts.isPropertyAssignment(property) || !property.name || !(ts.isIdentifier(property.name) || ts.isStringLiteral(property.name))) continue;
        const value = property.initializer;
        const plain = ts.isStringLiteral(value) || ts.isNoSubstitutionTemplateLiteral(value);
        switch (property.name.text) {
          case 'selector':
            if (plain) component.selector = value.text;
            break;
          case 'template':
            if (!plain) {
              component.templateNotRead = true;
              break;
            }
            if (settings.templates !== false) {
              // The string's content, between its quotes or backticks, read where it is in the file.
              const parsed = await parseTemplate(path, text, { start: value.getStart(tree) + 1, end: value.end - 1 });
              component.template = parsed.elements;
              errors.push(...parsed.errors);
            }
            break;
          case 'templateUrl':
            if (plain) component.templateUrl = { written: value.text, path: join(dirname(path), value.text) };
            else component.templateNotRead = true;
            break;
        }
      }
      const properties = directProperties(ts, statement);
      if (properties) component.properties = properties;
      components.push(component);
    }
  }
  errors.sort((a, b) => a.line - b.line || a.column - b.column);
  return { tree, components, errors };
}

/** A class's instance properties whose initializer is a name, such as `readonly CloseIcon = CloseIcon`. */
function directProperties(ts: typeof TS, node: TS.ClassDeclaration): Record<string, string> | undefined {
  const out: Record<string, string> = {};
  for (const member of node.members) {
    if (!ts.isPropertyDeclaration(member) || !member.initializer || !ts.isIdentifier(member.initializer)) continue;
    if ((ts.getModifiers(member) ?? []).some((m) => m.kind === ts.SyntaxKind.StaticKeyword)) continue;
    if (ts.isIdentifier(member.name)) out[member.name.text] = member.initializer.text; // A template can't read #private ones.
  }
  return Object.keys(out).length > 0 ? out : undefined;
}

/** The options object of `@Component({ ... })`, with `Component` imported from `@angular/core`. */
function componentOptions(ts: typeof TS, tree: TS.SourceFile, decorator: TS.Decorator): TS.ObjectLiteralExpression | undefined {
  const call = decorator.expression;
  if (!ts.isCallExpression(call)) return undefined;
  const [options] = call.arguments;
  if (!options || !ts.isObjectLiteralExpression(options)) return undefined;
  const callee = call.expression;
  if (ts.isIdentifier(callee)) {
    const binding = topLevelBinding(ts, tree, callee.text);
    return binding?.kind === 'import' && binding.specifier === '@angular/core' && binding.imported === 'Component' ? options : undefined;
  }
  if (ts.isPropertyAccessExpression(callee) && callee.name.text === 'Component' && ts.isIdentifier(callee.expression)) {
    const binding = topLevelBinding(ts, tree, callee.expression.text);
    return binding?.kind === 'namespace' && binding.specifier === '@angular/core' ? options : undefined;
  }
  return undefined;
}

/**
 * The elements among a template's nodes, looking inside control flow blocks and ICU messages. An
 * element left without its end tag is reported, unless HTML closes it by itself, because Angular's
 * parser doesn't report one at the end of a template.
 */
function collect(ng: typeof Ng, nodes: readonly Ng.Node[], errors: ParseError[]): NgElement[] {
  const out: NgElement[] = [];
  for (const node of nodes) {
    if (node instanceof ng.Element) {
      const line = node.startSourceSpan.start.line + 1;
      const column = node.startSourceSpan.start.col + 1;
      if (!node.endSourceSpan && !node.isSelfClosing && !node.isVoid && !ng.getHtmlTagDefinition(node.name).closedByParent) {
        if (!errors.some((e) => e.line === line && e.column === column)) {
          errors.push({ message: `Element "${node.name}" is missing its end tag.`, line, column, markup: true });
        }
      }
      out.push({ tag: node.name, line, column, attributes: node.attrs.map(attribute), children: collect(ng, node.children, errors) });
    } else if (node instanceof ng.Block) {
      out.push(...collect(ng, node.children, errors).map(inBlock));
    } else if (node instanceof ng.Expansion) {
      for (const option of node.cases) out.push(...collect(ng, option.expression, errors).map(inBlock));
    }
  }
  return out;
}

function inBlock(element: NgElement): NgElement {
  return { ...element, inBlock: true };
}

const PREFIXES: [RegExp, NgAttribute['kind']][] = [
  [/^\[\((.+)\)\]$/, 'two-way'],
  [/^bindon-(.+)$/, 'two-way'],
  [/^\[@(.+)\]$/, 'animation'],
  [/^@(.+)$/, 'animation'],
  [/^\[(.+)\]$/, 'property'],
  [/^bind-(.+)$/, 'property'],
  [/^\((.+)\)$/, 'event'],
  [/^on-(.+)$/, 'event'],
  [/^\*(.+)$/, 'structural'],
  [/^#(.+)$/, 'reference'],
  [/^ref-(.+)$/, 'reference'],
  [/^let-(.+)$/, 'variable'],
];

function attribute(attr: Ng.Attribute): NgAttribute {
  let kind: NgAttribute['kind'] = 'static';
  let name = attr.name;
  for (const [pattern, k] of PREFIXES) {
    const match = pattern.exec(attr.name);
    if (match) {
      kind = k;
      name = match[1]!;
      break;
    }
  }
  return {
    kind,
    name,
    written: attr.name,
    value: attr.valueSpan ? attr.value : null,
    line: attr.sourceSpan.start.line + 1,
    column: attr.sourceSpan.start.col + 1,
  };
}
