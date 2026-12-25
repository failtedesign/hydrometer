import type { CollectedFact, Instance } from 'ds-scanner-contract';
import type { TS } from '../parse/typescript.js';

/**
 * Wrappers: a local component whose root element is a design system component. Each use of
 * one is a `local` instance whose `wraps` names that design system component.
 *
 * Each adapter knows its own syntax, so it says where a local component is defined, where that
 * definition's root elements are, and which instances a file has. This module puts those together:
 * it looks up the instance at each root, follows a root that is itself a wrapper, and stops at a cycle.
 */

/** Where a local component is defined: the repo file, and the name it's declared under there, or its tag. */
export interface Definition {
  file: string;
  name: string;
}

/**
 * A root element of a definition: the position of its `<` or call, in `file`. `tag` is the tag as
 * written when it's an HTML element or custom element, which no adapter but Web Components counts.
 */
export interface RootSite {
  file: string;
  line: number;
  column: number;
  tag?: string;
}

/** What an adapter tells the wrapper check. */
export interface WrapperReader {
  /** The instances of a repo file, without `wraps`, as the adapter finds them. */
  instances(file: string): Promise<readonly Instance[]>;
  /** The root elements of a definition, or undefined when it has no single kind of root, such as a fragment. */
  roots(definition: Definition): Promise<readonly RootSite[] | undefined>;
}

const definitions = new WeakMap<Instance, Definition>();

/** Records where a local instance's component is defined. */
export function setDefinition(instance: Instance, definition: Definition): void {
  definitions.set(instance, definition);
}

/**
 * What a wrapper's root is: a design system component, or a component from a third-party package
 *, directly or through another wrapper.
 */
export type WrapTarget = { kind: 'ds'; component: string } | { kind: 'third-party'; package: string };

/** Finds wrappers for one entry. */
export class Wrappers {
  private readonly customElements: Set<string>;
  private readonly found = new Map<string, Promise<WrapTarget | undefined>>();

  constructor(
    private readonly reader: WrapperReader,
    customElements: readonly string[] = [],
  ) {
    this.customElements = new Set(customElements.map((t) => t.toLowerCase()));
  }

  /**
   * Copies of the instances, with `wraps` on each local one whose component wraps a design system
   * component, and `builtOn` on each local one whose component is built on a third-party one.
   */
  async add(instances: readonly Instance[]): Promise<Instance[]> {
    const out: Instance[] = [];
    for (const instance of instances) {
      const definition = instance.source === 'local' ? definitions.get(instance) : undefined;
      const target = definition ? await this.target(definition) : undefined;
      if (target?.kind === 'ds') out.push(withField(instance, 'wraps', target.component));
      else if (target?.kind === 'third-party') out.push(withField(instance, 'builtOn', target.package));
      else out.push({ ...instance });
    }
    return out;
  }

  /** The design system component a definition wraps, or undefined when it isn't a wrapper of one. */
  async wraps(definition: Definition): Promise<string | undefined> {
    const target = await this.target(definition);
    return target?.kind === 'ds' ? target.component : undefined;
  }

  /** What a definition's root is, or undefined when it's neither a design system nor a third-party component. */
  target(definition: Definition): Promise<WrapTarget | undefined> {
    const key = keyOf(definition);
    let found = this.found.get(key);
    if (!found) {
      found = this.follow(definition, new Set());
      this.found.set(key, found);
    }
    return found;
  }

  /** Follows a definition's roots. `visiting` holds the definitions on the way here, so a cycle stops. */
  private async follow(definition: Definition, visiting: Set<string>): Promise<WrapTarget | undefined> {
    const key = keyOf(definition);
    if (visiting.has(key)) return undefined;
    const roots = await this.reader.roots(definition);
    if (!roots || roots.length === 0) return undefined;
    const inner = new Set(visiting).add(key);
    let found: WrapTarget | undefined;
    for (const root of roots) {
      const target = await this.rootTarget(root, inner);
      if (!target || (found !== undefined && !sameTarget(target, found))) return undefined;
      found = target;
    }
    return found;
  }

  /** What a root element is, directly or through another wrapper. */
  private async rootTarget(root: RootSite, visiting: Set<string>): Promise<WrapTarget | undefined> {
    const instances = await this.reader.instances(root.file);
    const instance = instances.find((i) => i.line === root.line && i.column === root.column);
    if (instance) {
      if (instance.source === 'ds') return { kind: 'ds', component: instance.component };
      // A third-party component whose package isn't known can't name a library, so it isn't followed.
      if (instance.source === 'third-party') return instance.package ? { kind: 'third-party', package: instance.package } : undefined;
      const definition = instance.source === 'local' ? definitions.get(instance) : undefined;
      return definition ? this.follow(definition, visiting) : undefined;
    }
    // A design system web component tag, which the framework's adapter leaves to the Web Components adapter.
    const tag = root.tag?.toLowerCase();
    return tag && this.customElements.has(tag) ? { kind: 'ds', component: tag } : undefined;
  }
}

function sameTarget(a: WrapTarget, b: WrapTarget): boolean {
  return a.kind === 'ds' ? b.kind === 'ds' && a.component === b.component : b.kind === 'third-party' && a.package === b.package;
}

function keyOf(definition: Definition): string {
  return `${definition.file}\0${definition.name}`;
}

/** The keys after each field the wrapper check adds, in the contract's order. */
const AFTER: Record<'wraps' | 'builtOn', Set<string>> = {
  wraps: new Set(['builtOn', 'filePlatform', 'registered', 'case', 'guessed', 'recovered']),
  builtOn: new Set(['filePlatform', 'registered', 'case', 'guessed', 'recovered']),
};

/** A copy of the instance with `wraps` or `builtOn`, placed where the contract lists it. */
export function withField(instance: Instance, key: 'wraps' | 'builtOn', value: string): Instance {
  const entries = Object.entries(instance).filter(([k]) => k !== key);
  const at = entries.findIndex(([k]) => AFTER[key].has(k));
  entries.splice(at === -1 ? entries.length : at, 0, [key, value]);
  return Object.fromEntries(entries) as unknown as Instance;
}

/** Per-entry state, built once from the facts: every file of an entry gets the same facts array. */
export function perEntry<T>(cache: WeakMap<readonly CollectedFact[], T>, facts: readonly CollectedFact[], make: () => T): T {
  let value = cache.get(facts);
  if (value === undefined) {
    value = make();
    cache.set(facts, value);
  }
  return value;
}

/** Caches a promise per key. */
export function memo<T>(map: Map<string, Promise<T>>, key: string, make: () => Promise<T>): Promise<T> {
  let value = map.get(key);
  if (!value) {
    value = make();
    map.set(key, value);
  }
  return value;
}

// ---------------------------------------------------------------------------------------------
// Reading a component's root from JavaScript and TypeScript

/** Calls whose first argument is the component itself: React's `forwardRef` and `memo`, and Vue's `defineComponent`. */
const COMPONENT_CALLS = new Set(['forwardRef', 'memo', 'defineComponent']);

/**
 * The top-level declaration of `name` in a file: a function, a class, or a variable's value. For
 * `default`, the value of `export default`. Undefined when the file doesn't declare it.
 */
export function findDeclaration(ts: typeof TS, tree: TS.SourceFile, name: string): TS.Node | undefined {
  for (const statement of tree.statements) {
    if (name === 'default' && ts.isExportAssignment(statement) && !statement.isExportEquals) return statement.expression;
    if (ts.isFunctionDeclaration(statement) || ts.isClassDeclaration(statement)) {
      const isDefault = statement.modifiers?.some((m) => m.kind === ts.SyntaxKind.DefaultKeyword);
      if (statement.name?.text === name || (name === 'default' && isDefault)) return statement;
    }
    if (ts.isVariableStatement(statement)) {
      for (const decl of statement.declarationList.declarations) {
        if (ts.isIdentifier(decl.name) && decl.name.text === name) return decl.initializer;
      }
    }
  }
  return undefined;
}

/**
 * The expressions a component renders as its root: what each `return` of its function gives, or of
 * its class's `render()`, or of a Vue component's `render` or the function its `setup` returns. Each
 * branch of a `?:` or `&&` is one; `null`, `false` and `undefined` are left out. Undefined when the
 * node isn't a component this can read.
 */
export function rootExpressions(ts: typeof TS, node: TS.Node | undefined): TS.Expression[] | undefined {
  if (!node) return undefined;
  const at = unwrap(ts, node);
  if (ts.isCallExpression(at)) {
    const callee = at.expression;
    const name = ts.isIdentifier(callee) ? callee.text : ts.isPropertyAccessExpression(callee) ? callee.name.text : undefined;
    return name && COMPONENT_CALLS.has(name) ? rootExpressions(ts, at.arguments[0]) : undefined;
  }
  if (ts.isFunctionDeclaration(at) || ts.isFunctionExpression(at) || ts.isArrowFunction(at) || ts.isMethodDeclaration(at)) {
    return functionRoots(ts, at);
  }
  if (ts.isClassDeclaration(at) || ts.isClassExpression(at)) {
    const render = at.members.find((m) => ts.isMethodDeclaration(m) && memberName(ts, m) === 'render');
    return render ? rootExpressions(ts, render) : undefined;
  }
  if (ts.isObjectLiteralExpression(at)) {
    const member = (key: string) => {
      const property = at.properties.find((p) => memberName(ts, p) === key);
      if (!property) return undefined;
      return ts.isPropertyAssignment(property) ? property.initializer : property;
    };
    const render = member('render');
    if (render) return rootExpressions(ts, render);
    const setup = member('setup');
    const returned = setup ? rootExpressions(ts, setup) : undefined;
    if (!returned || returned.length === 0) return undefined;
    // setup() returns the render function.
    const roots: TS.Expression[] = [];
    for (const fn of returned) {
      if (!ts.isArrowFunction(fn) && !ts.isFunctionExpression(fn)) return undefined;
      const inner = functionRoots(ts, fn);
      if (!inner) return undefined;
      roots.push(...inner);
    }
    return roots;
  }
  return undefined;
}

function memberName(ts: typeof TS, member: TS.ObjectLiteralElementLike | TS.ClassElement): string | undefined {
  const name = member.name;
  return name && (ts.isIdentifier(name) || ts.isStringLiteral(name)) ? name.text : undefined;
}

function unwrap(ts: typeof TS, node: TS.Node): TS.Node {
  let at = node;
  while (ts.isParenthesizedExpression(at) || ts.isAsExpression(at) || ts.isSatisfiesExpression(at) || ts.isNonNullExpression(at) || ts.isTypeAssertionExpression(at)) {
    at = at.expression;
  }
  return at;
}

/** What a function's `return`s give, not counting functions inside it. */
function functionRoots(ts: typeof TS, fn: TS.SignatureDeclaration & { body?: TS.Node }): TS.Expression[] | undefined {
  const body = fn.body;
  if (!body) return undefined;
  if (!ts.isBlock(body)) return branches(ts, body as TS.Expression);
  const roots: TS.Expression[] = [];
  const visit = (node: TS.Node): void => {
    if (ts.isFunctionLike(node) || ts.isClassLike(node)) return;
    if (ts.isReturnStatement(node)) {
      if (node.expression) roots.push(...branches(ts, node.expression));
      return;
    }
    ts.forEachChild(node, visit);
  };
  ts.forEachChild(body, visit);
  return roots;
}

/** The branches an expression may give: both sides of `?:`, the right of `&&`, nothing for `null`, `false` or `undefined`. */
function branches(ts: typeof TS, expression: TS.Expression): TS.Expression[] {
  const at = unwrap(ts, expression) as TS.Expression;
  if (ts.isConditionalExpression(at)) return [...branches(ts, at.whenTrue), ...branches(ts, at.whenFalse)];
  if (ts.isBinaryExpression(at) && at.operatorToken.kind === ts.SyntaxKind.AmpersandAmpersandToken) return branches(ts, at.right);
  if (at.kind === ts.SyntaxKind.NullKeyword || at.kind === ts.SyntaxKind.FalseKeyword) return [];
  if (ts.isIdentifier(at) && at.text === 'undefined') return [];
  if (ts.isVoidExpression(at)) return [];
  return [at];
}

/**
 * The root sites of JSX and `createElement` or `h` roots: the `<` of a tag, or the start of a call.
 * Undefined when a root is anything else, such as a fragment, a string or a variable.
 */
export function jsxRootSites(ts: typeof TS, tree: TS.SourceFile, file: string, roots: readonly TS.Expression[] | undefined): RootSite[] | undefined {
  if (!roots || roots.length === 0) return undefined;
  const sites: RootSite[] = [];
  for (const root of roots) {
    let tag: string | undefined;
    if (ts.isJsxElement(root)) tag = intrinsic(ts, root.openingElement.tagName);
    else if (ts.isJsxSelfClosingElement(root)) tag = intrinsic(ts, root.tagName);
    else if (!ts.isCallExpression(root)) return undefined;
    const { line, character } = tree.getLineAndCharacterOfPosition(root.getStart(tree));
    sites.push({ file, line: line + 1, column: character + 1, ...(tag ? { tag } : {}) });
  }
  return sites;
}

/** An HTML or custom element tag as written, such as `failte-badge`; undefined for a component. */
function intrinsic(ts: typeof TS, name: TS.JsxTagNameExpression): string | undefined {
  return ts.isIdentifier(name) && /^[a-z]|-/.test(name.text) ? name.text : undefined;
}
