import { join } from 'node:path';
import type { Adapter, AdapterFile, CollectedFact, Diagnostic, FileResult, Instance, Props, PropValue, ScanContext, Source } from 'ds-scanner-contract';
import { PARSED_EXTENSIONS, parseFile, typescript, type TS } from '../parse/typescript.js';
import { syntaxErrorWarning, unreadableWarning } from '../parse/warnings.js';
import { bindsName, packageOf, topLevelBinding, type TopLevelBinding } from '../scan/resolver.js';
import { findDeclaration, jsxRootSites, memo, perEntry, rootExpressions, setDefinition, Wrappers, type Definition } from '../scan/wrappers.js';

/** React's own components, which render nothing of their own and aren't counted. */
const REACT_OWN = new Set(['Fragment', 'Suspense', 'StrictMode', 'Profiler']);

/** The contract version the JSX adapters were written for; a test checks it against contract.json. */
export const JSX_CONTRACT_VERSION = '1.10.0';

/** What sets one JSX platform apart from another. */
export interface JsxOptions {
  /** A package whose components are the platform's own and aren't counted, such as `react-native`. */
  ownPackage?: string;
  /** Whether a file name carries a platform, as in React Native's `Profile.ios.tsx`. */
  filePlatforms?: boolean;
}

/** React Native's platform file suffixes, in the order imports try them. */
export const FILE_PLATFORMS = ['ios', 'android', 'native', 'web'] as const;
const FILE_PLATFORM = /\.(ios|android|native|web)\.[mc]?[jt]sx?$/;

/** An adapter that counts components in JSX and `createElement` calls. */
export function jsxAdapter(name: string, options: JsxOptions = {}): Adapter & { wrappers: (context: ScanContext) => Wrappers } {
  return {
    name,
    contractVersion: JSX_CONTRACT_VERSION,
    extensions: PARSED_EXTENSIONS,
    scanFile: (file, context) => scanFile(file, context, options),
    wrappers: (context) => stateFor(context, options).wrappers,
  };
}

/** How a component was written: its first name and any members after it, as in `DS.Modal.Header`. */
export interface Written {
  root: string;
  members: string[];
}

/** What a tree is read for: the platform's own package, and the call that creates elements. */
export interface TreeOptions {
  ownPackage?: string;
  /** `createElement` from `react`, or `h` from `vue`. */
  factory: 'createElement' | 'h';
}

export type Classified =
  | {
      source: Exclude<Source, 'unresolved'>;
      component: string;
      alias?: string;
      parent?: string;
      via?: string[];
      /** For a third-party component, the package it comes from, when it's known. */
      package?: string;
      /** For a local component, where it's declared, when the repo file is known. */
      definition?: Definition;
    }
  | { source: 'unresolved' };

/** What a JSX adapter keeps for one entry: each file's scan, and the wrappers found. */
interface EntryState {
  scans: Map<string, Promise<FileResult>>;
  wrappers: Wrappers;
}

const states = new WeakMap<readonly CollectedFact[], EntryState>();

/** The entry's state, built once from its facts. */
function stateFor(context: ScanContext, options: JsxOptions): EntryState {
  return perEntry(states, context.facts, () => {
    const scans = new Map<string, Promise<FileResult>>();
    const scan = (path: string) => memo(scans, path, () => scanSource(path, join(context.root, path), context, options));
    const wrappers = new Wrappers(
      { instances: async (path) => (await scan(path)).instances, roots: async (definition) => jsxRoots(context.root, definition) },
      context.customElements,
    );
    return { scans, wrappers };
  });
}

async function scanFile(file: AdapterFile, context: ScanContext, options: JsxOptions): Promise<FileResult> {
  const state = stateFor(context, options);
  const result = await memo(state.scans, file.path, () => scanSource(file.path, file.absolutePath, context, options));
  return { instances: await state.wrappers.add(result.instances), diagnostics: result.diagnostics };
}

/** The root sites of a component declared in a JavaScript or TypeScript file. */
export function jsxRoots(root: string, definition: Definition): ReturnType<typeof jsxRootSites> {
  const parsed = parseFile(join(root, definition.file));
  if (!('tree' in parsed)) return undefined;
  const ts = typescript();
  return jsxRootSites(ts, parsed.tree, definition.file, rootExpressions(ts, findDeclaration(ts, parsed.tree, definition.name)));
}

/** A file's instances, without `wraps`. */
async function scanSource(path: string, absolutePath: string, context: ScanContext, options: JsxOptions): Promise<FileResult> {
  const file = { path, absolutePath };
  const parsed = parseFile(file.absolutePath);
  const tag = (d: Diagnostic): Diagnostic => ({ ...d, entry: context.entry, adapter: context.adapter });
  if ('unreadable' in parsed) return { instances: [], diagnostics: [tag(unreadableWarning(file.path, parsed.unreadable))] };

  const { tree, errors } = parsed;
  const instances = await treeInstances(tree, file.path, context, { factory: 'createElement', ...(options.ownPackage ? { ownPackage: options.ownPackage } : {}) });
  const filePlatform = options.filePlatforms ? FILE_PLATFORM.exec(file.path)?.[1] : undefined;
  for (const instance of instances) {
    if (filePlatform) instance.filePlatform = filePlatform as Instance['filePlatform'];
    if (errors.length > 0) instance.recovered = true;
  }
  const diagnostics = errors.length > 0 ? [tag(syntaxErrorWarning(file.path, errors))] : [];
  return { instances, diagnostics };
}

/**
 * The instances in a parsed tree: JSX tags and `createElement` or `h` calls. `file` is the
 * repo-relative path of the file the tree is from, which may be a script block of a `.vue` file.
 */
export async function treeInstances(tree: TS.SourceFile, file: string, context: ScanContext, options: TreeOptions): Promise<Instance[]> {
  const ts = typescript();
  const found: { node: TS.Node; syntax: 'jsx' | 'createElement' | 'h'; written: Written | null; props: Props }[] = [];

  const visit = (node: TS.Node): void => {
    if (ts.isJsxSelfClosingElement(node) || ts.isJsxOpeningElement(node)) {
      const written = tagName(ts, node.tagName);
      // Lowercase and hyphenated tags without a dot are HTML or custom elements, not components.
      if (written !== 'intrinsic') found.push({ node, syntax: 'jsx', written, props: jsxProps(ts, node.attributes) });
    } else if (ts.isCallExpression(node) && isFactory(ts, tree, node, options.factory)) {
      const [type, props] = node.arguments;
      if (type && !ts.isStringLiteralLike(type) && !ts.isSpreadElement(type)) {
        const given = options.factory === 'h' && props && isChildren(ts, props) ? undefined : props;
        found.push({ node, syntax: options.factory, written: expressionName(ts, type), props: objectProps(ts, given) });
      }
    }
    ts.forEachChild(node, visit);
  };
  visit(tree);

  const instances: Instance[] = [];
  for (const { node, syntax, written, props } of found) {
    const classified = written ? await classify(ts, tree, file, node, written, context, options) : { source: 'unresolved' as const };
    if (classified === 'skip') continue;
    const { line, character } = tree.getLineAndCharacterOfPosition(node.getStart(tree));
    const where = {
      entry: context.entry,
      adapter: context.adapter,
      platform: context.platform,
    };
    const position = { file, line: line + 1, column: character + 1, syntax, props };
    const instance: Instance =
      classified.source === 'unresolved'
        ? { component: null, ...where, source: 'unresolved', ...position }
        : {
            component: classified.component,
            ...where,
            source: classified.source,
            ...position,
            ...(classified.alias ? { alias: classified.alias } : {}),
            ...(classified.parent ? { parent: classified.parent } : {}),
            ...(classified.via?.length ? { via: classified.via } : {}),
            ...(classified.package ? { package: classified.package } : {}),
          };
    if (classified.source !== 'unresolved' && classified.definition) setDefinition(instance, classified.definition);
    instances.push(instance);
  }
  return instances;
}

/** A second argument to `h()` that is children rather than props: a string, an array or a slot function. */
function isChildren(ts: typeof TS, argument: TS.Expression): boolean {
  return (
    ts.isStringLiteralLike(argument) ||
    ts.isTemplateExpression(argument) ||
    ts.isArrayLiteralExpression(argument) ||
    ts.isArrowFunction(argument) ||
    ts.isFunctionExpression(argument)
  );
}

/** A JSX tag's name, `intrinsic` for an HTML or custom element, or null when it can't be known, as with `this.x`. */
function tagName(ts: typeof TS, name: TS.JsxTagNameExpression): Written | 'intrinsic' | null {
  if (ts.isIdentifier(name)) return /^[a-z]|-/.test(name.text) ? 'intrinsic' : { root: name.text, members: [] };
  if (ts.isJsxNamespacedName(name)) return 'intrinsic';
  return expressionName(ts, name as TS.Expression);
}

/** `A`, `A.B` or `A.B.C` as a name and members; null for anything else, such as `this.x` or a call. */
export function expressionName(ts: typeof TS, expression: TS.Expression): Written | null {
  const members: string[] = [];
  let at: TS.Expression = expression;
  while (ts.isPropertyAccessExpression(at)) {
    if (!ts.isIdentifier(at.name)) return null;
    members.unshift(at.name.text);
    at = at.expression;
  }
  return ts.isIdentifier(at) ? { root: at.text, members } : null;
}

/**
 * The call that creates elements: `createElement(...)` imported from react, or `React.createElement(...)`;
 * `h(...)` imported from vue, or `Vue.h(...)` with a namespace import.
 */
function isFactory(ts: typeof TS, tree: TS.SourceFile, call: TS.CallExpression, factory: TreeOptions['factory']): boolean {
  const pkg = factory === 'h' ? 'vue' : 'react';
  const callee = call.expression;
  if (ts.isIdentifier(callee)) {
    const binding = topLevelBinding(ts, tree, callee.text);
    return binding?.kind === 'import' && binding.specifier === pkg && binding.imported === factory;
  }
  if (ts.isPropertyAccessExpression(callee) && callee.name.text === factory && ts.isIdentifier(callee.expression)) {
    const object = callee.expression.text;
    const binding = topLevelBinding(ts, tree, object);
    if (!binding) return factory === 'createElement' && object === 'React';
    return (
      (binding.kind === 'namespace' && binding.specifier === pkg) ||
      (binding.kind === 'import' && binding.specifier === pkg && binding.imported === 'default')
    );
  }
  return false;
}

/** Where a component comes from, or `skip` for React's own components and the platform's. */
async function classify(
  ts: typeof TS,
  tree: TS.SourceFile,
  file: string,
  node: TS.Node,
  written: Written,
  context: ScanContext,
  options: Pick<TreeOptions, 'ownPackage'>,
): Promise<Classified | 'skip'> {
  const { root, members } = written;
  // A name bound inside a function, such as a parameter or `const Comp = flag ? A : B`, can't be known.
  if (boundInFunction(ts, node, root)) return { source: 'unresolved' };
  const binding = topLevelBinding(ts, tree, root);
  if (!binding) {
    // React as a global, as in old UMD builds.
    if (root === 'React' && REACT_OWN.has(members[0] ?? '')) return 'skip';
    return { source: 'unresolved' };
  }
  return classifyBinding(binding, file, written, context, options);
}

/**
 * Where a component comes from, given what its first name is bound to at the top of `file`, or
 * `skip` for React's own components and the platform's.
 */
export async function classifyBinding(
  binding: TopLevelBinding,
  file: string,
  written: Written,
  context: ScanContext,
  options: Pick<TreeOptions, 'ownPackage'>,
): Promise<Classified | 'skip'> {
  const { root, members } = written;
  if (binding.kind === 'declaration') {
    const local = named(root, members, written, 'local');
    return members.length === 0 ? { ...local, definition: { file, name: root } } : local;
  }

  let specifier: string;
  let imported: string;
  let rest: string[];
  if (binding.kind === 'namespace') {
    if (members.length === 0) return { source: 'unresolved' };
    specifier = binding.specifier;
    imported = members[0]!;
    rest = members.slice(1);
  } else {
    specifier = binding.specifier;
    imported = binding.imported;
    rest = members;
  }
  if (specifier === 'react') {
    const own = imported === 'default' ? rest[0] : imported;
    if (own && REACT_OWN.has(own)) return 'skip';
  }
  // A default export is named by its declaration in the repo, or else by the name the file gives it.
  const nameOf = (name: string) => (name === 'default' ? root : name);
  const isDs = (pkg: string) => context.packages.includes(pkg);

  const isOwn = (pkg: string) => pkg === options.ownPackage;

  const pkg = packageOf(specifier);
  if (pkg && isDs(pkg.package)) return named(nameOf(imported), rest, written, 'ds');
  if (pkg && isOwn(pkg.package)) return 'skip';
  const target = await context.resolver.resolveImport(file, specifier);
  if (!target) return named(nameOf(imported), rest, written, pkg ? 'third-party' : 'local', undefined, pkg?.package);
  if (target.kind === 'package') {
    if (isOwn(target.package)) return 'skip';
    return named(nameOf(imported), rest, written, isDs(target.package) ? 'ds' : 'third-party', undefined, target.package);
  }
  const resolved = await context.resolver.resolveExport(target.file, imported);
  if (!resolved) return named(nameOf(imported), rest, written, 'local');
  // The platform's own components are left out even when a repo file re-exports them.
  if (resolved.kind === 'package' && isOwn(resolved.package)) return 'skip';
  const source = resolved.kind === 'file' ? 'local' : isDs(resolved.package) ? 'ds' : 'third-party';
  const classified = named(nameOf(resolved.name), rest, written, source, resolved.via, resolved.kind === 'package' ? resolved.package : undefined);
  // A subcomponent, such as Local.Header, is a property of its parent; its declaration isn't read.
  if (resolved.kind === 'file' && rest.length === 0) return { ...classified, definition: { file: resolved.file, name: resolved.name } };
  return classified;
}

/** The component's full name, its parent for a subcomponent, and the alias when the file writes it differently. */
function named(
  name: string,
  rest: string[],
  written: Written,
  source: Exclude<Source, 'unresolved'>,
  via?: string[],
  pkg?: string,
): Exclude<Classified, { source: 'unresolved' }> {
  const component = [name, ...rest].join('.');
  const asWritten = [written.root, ...written.members].join('.');
  return {
    source,
    component,
    ...(asWritten !== component ? { alias: asWritten } : {}),
    ...(rest.length > 0 ? { parent: [name, ...rest.slice(0, -1)].join('.') } : {}),
    ...(via && via.length > 0 ? { via } : {}),
    // Only a third-party instance names its package: a design system one has its entry's packages.
    ...(source === 'third-party' && pkg ? { package: pkg } : {}),
  };
}

/** Whether `name`, where `node` uses it, is declared inside a function rather than at the top of the file. */
function boundInFunction(ts: typeof TS, node: TS.Node, name: string): boolean {
  for (let at: TS.Node | undefined = node.parent; at && !ts.isSourceFile(at); at = at.parent) {
    if (ts.isFunctionLike(at)) {
      if (at.parameters.some((p) => bindsName(ts, p.name, name))) return true;
      if (ts.isFunctionExpression(at) && at.name?.text === name) return true;
    }
    if (ts.isClassExpression(at) && at.name?.text === name) return true;
    if (ts.isCatchClause(at) && at.variableDeclaration && bindsName(ts, at.variableDeclaration.name, name)) return true;
    if ((ts.isForStatement(at) || ts.isForOfStatement(at) || ts.isForInStatement(at)) && at.initializer && ts.isVariableDeclarationList(at.initializer)) {
      if (at.initializer.declarations.some((d) => bindsName(ts, d.name, name))) return true;
    }
    const statements = ts.isBlock(at) || ts.isModuleBlock(at) || ts.isCaseClause(at) || ts.isDefaultClause(at) ? at.statements : undefined;
    for (const statement of statements ?? []) {
      if (ts.isVariableStatement(statement) && statement.declarationList.declarations.some((d) => bindsName(ts, d.name, name))) return true;
      if ((ts.isFunctionDeclaration(statement) || ts.isClassDeclaration(statement)) && statement.name?.text === name) return true;
    }
  }
  return false;
}

/** A JSX element's props. Children are not props. */
export function jsxProps(ts: typeof TS, attributes: TS.JsxAttributes): Props {
  const props: Props = {};
  for (const attribute of attributes.properties) {
    if (ts.isJsxSpreadAttribute(attribute)) {
      props['...'] = true;
      continue;
    }
    const name = ts.isIdentifier(attribute.name) ? attribute.name.text : `${attribute.name.namespace.text}:${attribute.name.name.text}`;
    const value = attribute.initializer;
    if (!value) props[name] = true;
    else if (ts.isStringLiteral(value)) props[name] = value.text;
    else if (ts.isJsxExpression(value)) props[name] = value.expression ? literal(ts, value.expression) : { expression: true };
    else props[name] = { expression: true };
  }
  return props;
}

/** `createElement`'s props argument. Shorthand properties are expressions; an unknown object is a spread. */
function objectProps(ts: typeof TS, argument: TS.Expression | undefined): Props {
  const props: Props = {};
  if (!argument || argument.kind === ts.SyntaxKind.NullKeyword || (ts.isIdentifier(argument) && argument.text === 'undefined')) return props;
  if (!ts.isObjectLiteralExpression(argument)) {
    props['...'] = true;
    return props;
  }
  for (const property of argument.properties) {
    if (ts.isSpreadAssignment(property)) {
      props['...'] = true;
      continue;
    }
    const name = property.name && (ts.isIdentifier(property.name) || ts.isStringLiteral(property.name) || ts.isNumericLiteral(property.name)) ? property.name.text : undefined;
    if (name === undefined) {
      // A computed name, such as [key]: value, isn't known.
      props['...'] = true;
      continue;
    }
    props[name] = ts.isPropertyAssignment(property) ? literal(ts, property.initializer) : { expression: true };
  }
  return props;
}

/** A literal's value, or `{ expression: true }` for anything else. Its source text is never kept. */
export function literal(ts: typeof TS, expression: TS.Expression): PropValue {
  let at = expression;
  while (ts.isParenthesizedExpression(at)) at = at.expression;
  if (ts.isStringLiteral(at) || ts.isNoSubstitutionTemplateLiteral(at)) return at.text;
  if (ts.isNumericLiteral(at)) return Number(at.text.replace(/_/g, ''));
  if (ts.isPrefixUnaryExpression(at) && at.operator === ts.SyntaxKind.MinusToken && ts.isNumericLiteral(at.operand)) return -Number(at.operand.text.replace(/_/g, ''));
  if (at.kind === ts.SyntaxKind.TrueKeyword) return true;
  if (at.kind === ts.SyntaxKind.FalseKeyword) return false;
  if (at.kind === ts.SyntaxKind.NullKeyword) return null;
  return { expression: true };
}
