import { join } from 'node:path';
import type { Adapter, AdapterFile, CollectedFact, Diagnostic, EntryContext, FileResult, Instance, JsonValue, Props, PropValue, ScanContext } from 'ds-scanner-contract';
import { PARSED_EXTENSIONS, parseFile, typescript, type TS } from '../parse/typescript.js';
import { parseVueFile, type VueAttribute, type VueElement } from '../parse/vue.js';
import {
  pascalCase,
  scriptNotReadWarning,
  parseErrorWarnings,
  templateNotReadWarning,
  unreadableWarning,
  unregisteredTagWarning,
} from '../parse/warnings.js';
import { topLevelBinding, type TopLevelBinding } from '../scan/resolver.js';
import { findDeclaration, jsxRootSites, memo, perEntry, rootExpressions, setDefinition, Wrappers, type Definition, type RootSite } from '../scan/wrappers.js';
import { classifyBinding, expressionName, JSX_CONTRACT_VERSION, jsxRoots, literal, treeInstances, type Classified, type Written } from './jsx.js';

/** The contract version the Vue adapter was written for; a test checks it against contract.json. */
export const VUE_CONTRACT_VERSION = JSX_CONTRACT_VERSION;

/** Components from `vue` itself render nothing of their own and aren't counted. */
const OWN_PACKAGE = 'vue';
/** Vue's built-in components, which templates use without importing them. */
const VUE_OWN = new Set(['Transition', 'TransitionGroup', 'KeepAlive', 'Teleport', 'Suspense']);

/** A global registration found in code: `app.component('Name', X)` or `Vue.component('Name', X)`. */
interface Registration {
  name: string;
  root: string;
  members: string[];
  /** What `root` is bound to in the registering file; null when it isn't bound at the top of it. */
  binding: TopLevelBinding | null;
}

export const vueAdapter: Adapter = {
  name: 'vue',
  contractVersion: VUE_CONTRACT_VERSION,
  extensions: [...PARSED_EXTENSIONS, '.vue'],
  collect,
  scanFile,
};

/** The global registrations in a file, which every file's templates can use. */
function collect(file: AdapterFile, _context: EntryContext): JsonValue[] {
  const ts = typescript();
  const trees: TS.SourceFile[] = [];
  if (file.path.endsWith('.vue')) {
    const parsed = parseVueFile(file.absolutePath);
    if ('scripts' in parsed) trees.push(...parsed.scripts.map((s) => s.tree));
  } else {
    const parsed = parseFile(file.absolutePath);
    if ('tree' in parsed) trees.push(parsed.tree);
  }
  const found: Registration[] = [];
  for (const tree of trees) {
    const visit = (node: TS.Node): void => {
      if (
        ts.isCallExpression(node) &&
        ts.isPropertyAccessExpression(node.expression) &&
        node.expression.name.text === 'component' &&
        node.arguments.length >= 2 &&
        ts.isStringLiteralLike(node.arguments[0]!)
      ) {
        const written = expressionName(ts, node.arguments[1]!);
        if (written) {
          found.push({ name: node.arguments[0].text, ...written, binding: topLevelBinding(ts, tree, written.root) ?? null });
        }
      }
      ts.forEachChild(node, visit);
    };
    visit(tree);
  }
  return found as unknown as JsonValue[];
}

/** What the Vue adapter keeps for one entry: each file's scan, and the wrappers found. */
interface EntryState {
  scans: Map<string, Promise<FileResult>>;
  wrappers: Wrappers;
}

const states = new WeakMap<readonly CollectedFact[], EntryState>();

/** The entry's wrapper check, which `init` asks what a design system component is built on. */
export function vueWrappers(context: ScanContext): Wrappers {
  return stateFor(context).wrappers;
}

function stateFor(context: ScanContext): EntryState {
  return perEntry(states, context.facts, () => {
    const scans = new Map<string, Promise<FileResult>>();
    const scan = (path: string) => memo(scans, path, () => scanSource({ path, absolutePath: join(context.root, path) }, context));
    const wrappers = new Wrappers(
      { instances: async (path) => (await scan(path)).instances, roots: async (definition) => vueRoots(context.root, definition) },
      context.customElements,
    );
    return { scans, wrappers };
  });
}

async function scanFile(file: AdapterFile, context: ScanContext): Promise<FileResult> {
  const state = stateFor(context);
  const result = await memo(state.scans, file.path, () => scanSource(file, context));
  return { instances: await state.wrappers.add(result.instances), diagnostics: result.diagnostics };
}

/**
 * The root of a Vue component: the one top-level tag of a single-file component's template, or
 * what its render function returns. A component declared in a script file is read as in React.
 */
function vueRoots(root: string, definition: Definition): RootSite[] | undefined {
  if (!definition.file.endsWith('.vue')) return jsxRoots(root, definition);
  const parsed = parseVueFile(join(root, definition.file));
  if ('unreadable' in parsed || parsed.templateNotRead) return undefined;
  if (parsed.template.length > 0) {
    if (parsed.template.length !== 1) return undefined;
    const element = parsed.template[0]!;
    return [{ file: definition.file, line: element.line, column: element.column, tag: element.tag }];
  }
  // No template: the component's render function, in the script's default export.
  const ts = typescript();
  for (const script of parsed.scripts) {
    if (script.setup) continue;
    const roots = rootExpressions(ts, findDeclaration(ts, script.tree, 'default'));
    if (roots) return jsxRootSites(ts, script.tree, definition.file, roots);
  }
  return undefined;
}

/** A file's instances, without `wraps`. */
async function scanSource(file: AdapterFile, context: ScanContext): Promise<FileResult> {
  const tag = (d: Diagnostic): Diagnostic => ({ ...d, entry: context.entry, adapter: context.adapter });
  const options = { factory: 'h' as const, ownPackage: OWN_PACKAGE };

  if (!file.path.endsWith('.vue')) {
    const parsed = parseFile(file.absolutePath);
    if ('unreadable' in parsed) return { instances: [], diagnostics: [tag(unreadableWarning(file.path, parsed.unreadable))] };
    const instances = await treeInstances(parsed.tree, file.path, context, options);
    return finish(instances, parseErrorWarnings(file.path, parsed.errors), parsed.errors.length > 0);
  }

  const parsed = parseVueFile(file.absolutePath);
  if ('unreadable' in parsed) return { instances: [], diagnostics: [tag(unreadableWarning(file.path, parsed.unreadable))] };

  const instances: Instance[] = [];
  for (const script of parsed.scripts) instances.push(...(await treeInstances(script.tree, file.path, context, options)));

  const scope = new TemplateScope(file.path, parsed.scripts, context);
  const unregistered = new Map<string, { tag: string; line: number; column: number; uses: number }>();
  for (const element of flatten(parsed.template)) {
    const instance = await scope.instance(element);
    if (!instance) continue;
    if (instance === 'unregistered') {
      const key = pascalCase(element.tag);
      const seen = unregistered.get(key);
      if (seen) seen.uses += 1;
      else unregistered.set(key, { tag: element.tag, line: element.line, column: element.column, uses: 1 });
      instances.push(unresolved(context, file.path, element));
      continue;
    }
    instances.push(instance);
  }

  const diagnostics: Diagnostic[] = [];
  diagnostics.push(...parseErrorWarnings(file.path, parsed.errors));
  if (parsed.templateNotRead) diagnostics.push(templateNotReadWarning(file.path, parsed.templateNotRead));
  if (parsed.scriptsNotRead) diagnostics.push(scriptNotReadWarning(file.path, parsed.scriptsNotRead));
  for (const { tag: written, line, column, uses } of unregistered.values()) {
    diagnostics.push(unregisteredTagWarning(file.path, line, column, written, uses));
  }
  return finish(instances, diagnostics, parsed.errors.length > 0);

  function finish(found: Instance[], warnings: Diagnostic[], recovered: boolean) {
    if (recovered) for (const instance of found) instance.recovered = true;
    return { instances: found, diagnostics: warnings.map(tag) };
  }
}

/** Every tag in a template, depth first, in file order. */
function flatten(elements: VueElement[]): VueElement[] {
  return elements.flatMap((e) => [e, ...flatten(e.children)]);
}

/** An instance whose component can't be known. */
function unresolved(context: ScanContext, file: string, element: VueElement, withCase = true): Instance {
  const written = caseOf(element.tag);
  return {
    component: null,
    entry: context.entry,
    adapter: context.adapter,
    platform: context.platform,
    source: 'unresolved',
    file,
    line: element.line,
    column: element.column,
    syntax: 'template',
    props: elementProps(element),
    ...(withCase && written ? { case: written } : {}),
  };
}

/** How a tag is written: `kebab` with a hyphen, `pascal` from a capital letter, otherwise neither. */
function caseOf(tag: string): Instance['case'] {
  if (tag.includes('-')) return 'kebab';
  return /^[A-Z]/.test(tag) ? 'pascal' : undefined;
}

type Resolution = { classified: Classified; registered?: Instance['registered'] } | 'skip' | 'unregistered';

/** What a `.vue` file's template can name: its scripts' bindings, its `components` option, and global registrations. */
class TemplateScope {
  private readonly ts = typescript();
  /** The trees whose top-level names the template can use: every script, when the file has `<script setup>`. */
  private readonly exposed: TS.SourceFile[];
  /** The Options API `components` option, by name in PascalCase. */
  private readonly options = new Map<string, { written: Written; binding: TopLevelBinding | null }>();

  constructor(
    private readonly file: string,
    scripts: { setup: boolean; tree: TS.SourceFile }[],
    private readonly context: ScanContext,
  ) {
    this.exposed = scripts.some((s) => s.setup) ? scripts.map((s) => s.tree) : [];
    for (const script of scripts) if (!script.setup) this.readComponentsOption(script.tree);
  }

  /** The instance a template tag is, `unregistered` for a component tag that resolves to nothing, or undefined when it isn't counted. */
  async instance(element: VueElement): Promise<Instance | 'unregistered' | undefined> {
    if (element.kind !== 'component') return undefined;
    const isDynamic = element.tag === 'component';
    let resolution: Resolution;
    let asWritten: string;
    if (isDynamic) {
      const target = await this.dynamic(element);
      if (target === undefined) return undefined;
      if (target === null) return unresolved(this.context, this.file, element, false);
      [resolution, asWritten] = target;
      // A dynamic component that resolves to nothing has no tag to warn about.
      if (resolution === 'unregistered') return unresolved(this.context, this.file, element, false);
    } else {
      asWritten = pascalCase(element.tag);
      if (VUE_OWN.has(asWritten)) return undefined;
      resolution = await this.resolve(element.tag);
      // A tag that isn't a Vue component but is a web component design system tag is left to the
      // Web Components adapter, as Vue's isCustomElement does.
      if (resolution === 'unregistered' && this.context.customElements?.includes(element.tag)) return undefined;
    }
    if (resolution === 'skip') return undefined;
    if (resolution === 'unregistered') return 'unregistered';
    const { classified, registered } = resolution;
    if (classified.source === 'unresolved') return unresolved(this.context, this.file, element, !isDynamic);
    const written = isDynamic ? undefined : caseOf(element.tag);
    const instance: Instance = {
      component: classified.component,
      entry: this.context.entry,
      adapter: this.context.adapter,
      platform: this.context.platform,
      source: classified.source,
      file: this.file,
      line: element.line,
      column: element.column,
      syntax: 'template',
      props: elementProps(element),
      // The name used in the template, in PascalCase, when it differs from the component's.
      ...(asWritten !== classified.component ? { alias: asWritten } : {}),
      ...(classified.parent ? { parent: classified.parent } : {}),
      ...(classified.via?.length ? { via: classified.via } : {}),
      ...(classified.package ? { package: classified.package } : {}),
      ...(registered ? { registered } : {}),
      ...(written ? { case: written } : {}),
    };
    if (classified.definition) setDefinition(instance, classified.definition);
    return instance;
  }

  /**
   * What `<component>` renders: a resolution and the name written, null when it can't be known, or
   * undefined when there's no `is`, as in Vue 2's `<component>` used as a plain tag.
   */
  private async dynamic(element: VueElement): Promise<[Resolution, string] | null | undefined> {
    const is = element.attributes.find((a) => (a.kind === 'static' || a.kind === 'bound') && a.name === 'is');
    if (!is) return undefined;
    if (is.kind === 'static') {
      const name = (is.value ?? '').replace(/^vue:/, '');
      return name ? [await this.resolve(name), pascalCase(name)] : null;
    }
    if (is.kind !== 'bound') return null;
    const expression = this.expression(is.expression);
    if (!expression) return null;
    if (this.ts.isStringLiteralLike(expression)) return [await this.resolve(expression.text), pascalCase(expression.text)];
    // Only an import is known to be a component; any other binding is a value chosen at runtime.
    const written = expressionName(this.ts, expression);
    if (!written) return null;
    for (const tree of this.exposed) {
      const binding = topLevelBinding(this.ts, tree, written.root);
      if (!binding) continue;
      if (binding.kind === 'declaration') return null;
      const classified = await classifyBinding(binding, this.file, written, this.context, { ownPackage: OWN_PACKAGE });
      return [classified === 'skip' ? 'skip' : { classified }, [written.root, ...written.members].join('.')];
    }
    return null;
  }

  /** A tag resolves to the file's script bindings, then its `components` option, then global registrations. */
  private async resolve(tag: string): Promise<Resolution> {
    const [first, ...members] = tag.split('.');
    // Vue looks a tag up as written, camelCased and PascalCased.
    const camel = first!.replace(/-+(\w)/g, (_, c: string) => c.toUpperCase());
    const names = [...new Set([first!, camel, pascalCase(first!)])];
    for (const tree of this.exposed) {
      for (const name of names) {
        const binding = topLevelBinding(this.ts, tree, name);
        if (!binding) continue;
        const classified = await classifyBinding(binding, this.file, { root: name, members }, this.context, { ownPackage: OWN_PACKAGE });
        return classified === 'skip' ? 'skip' : { classified };
      }
    }

    const key = pascalCase(tag);
    const option = this.options.get(pascalCase(first!));
    if (option) return this.registered(option.binding, this.file, { root: option.written.root, members: [...option.written.members, ...members] }, 'components-option');

    for (const { file, fact } of this.context.facts) {
      const registration = fact as unknown as Registration;
      if (pascalCase(registration.name) !== pascalCase(first!)) continue;
      return this.registered(registration.binding, file, { root: registration.root, members: [...registration.members, ...members] }, 'global');
    }

    const globals = this.context.options.globalComponents;
    if (Array.isArray(globals) && globals.some((g) => typeof g === 'string' && pascalCase(g) === key)) {
      return { classified: { source: 'ds', component: key }, registered: 'global' };
    }
    return 'unregistered';
  }

  private async registered(binding: TopLevelBinding | null, file: string, written: Written, registered: Instance['registered']): Promise<Resolution> {
    if (!binding) return { classified: { source: 'unresolved' } };
    const classified = await classifyBinding(binding, file, written, this.context, { ownPackage: OWN_PACKAGE });
    return classified === 'skip' ? 'skip' : { classified, registered };
  }

  /**
   * Reads `components: { ... }` from the component's options: `export default { ... }`,
   * `export default defineComponent({ ... })` or `Vue.extend({ ... })`, and a Vue 2 class component's
   * decorator, `@Component({ ... })` from vue-class-component or `@Options({ ... })` in its later version.
   */
  private readComponentsOption(tree: TS.SourceFile): void {
    const ts = this.ts;
    const options: TS.ObjectLiteralExpression[] = [];
    for (const statement of tree.statements) {
      if (ts.isExportAssignment(statement) && !statement.isExportEquals) {
        let value: TS.Expression = statement.expression;
        if (ts.isCallExpression(value) && value.arguments[0]) value = value.arguments[0];
        if (ts.isObjectLiteralExpression(value)) options.push(value);
      } else if (ts.isClassDeclaration(statement)) {
        for (const decorator of ts.getDecorators(statement) ?? []) {
          const call = decorator.expression;
          if (ts.isCallExpression(call) && call.arguments[0] && ts.isObjectLiteralExpression(call.arguments[0])) options.push(call.arguments[0]);
        }
      }
    }
    for (const value of options) {
      for (const property of value.properties) {
        if (!property.name || !ts.isIdentifier(property.name) || property.name.text !== 'components') continue;
        if (!ts.isPropertyAssignment(property) || !ts.isObjectLiteralExpression(property.initializer)) continue;
        for (const entry of property.initializer.properties) {
          if (ts.isShorthandPropertyAssignment(entry)) {
            const name = entry.name.text;
            this.options.set(pascalCase(name), { written: { root: name, members: [] }, binding: topLevelBinding(ts, tree, name) ?? null });
          } else if (ts.isPropertyAssignment(entry) && (ts.isIdentifier(entry.name) || ts.isStringLiteral(entry.name))) {
            const written = expressionName(ts, entry.initializer);
            this.options.set(pascalCase(entry.name.text), {
              written: written ?? { root: entry.name.text, members: [] },
              binding: written ? (topLevelBinding(ts, tree, written.root) ?? null) : null,
            });
          }
        }
      }
    }
  }

  /** A bound attribute's expression, parsed on its own. */
  private expression(text: string): TS.Expression | undefined {
    const tree = this.ts.createSourceFile('expression.ts', `(${text})`, this.ts.ScriptTarget.Latest, true);
    const statement = tree.statements[0];
    if (!statement || !this.ts.isExpressionStatement(statement)) return undefined;
    let at = statement.expression;
    while (this.ts.isParenthesizedExpression(at)) at = at.expression;
    return at;
  }
}

/** A tag's props. On `<component>`, `is` picks the component and isn't a prop. */
function elementProps(element: VueElement): Props {
  const isDynamic = element.tag === 'component';
  return templateProps(element.attributes.filter((a) => !(isDynamic && (a.kind === 'static' || a.kind === 'bound') && a.name === 'is')));
}

/** `max-length` → `maxLength`, as Vue normalizes prop names. */
function camelize(name: string): string {
  return name.replace(/-+(\w)/g, (_, c: string) => c.toUpperCase());
}

/**
 * A template tag's props, as Vue passes them: static values are strings, bound literals keep their
 * value, events are `onX`, `v-model` is `modelValue`. Other directives aren't props.
 */
export function templateProps(attributes: readonly VueAttribute[]): Props {
  const props: Props = {};
  for (const attribute of attributes) {
    switch (attribute.kind) {
      case 'static':
        props[camelize(attribute.name)] = attribute.value ?? true;
        break;
      case 'bound':
        if (attribute.name === null) props['...'] = true;
        else props[camelize(attribute.name)] = boundValue(attribute.expression);
        break;
      case 'spread':
        props['...'] = true;
        break;
      case 'event':
        if (attribute.name === null) props['...'] = true;
        else props[`on${pascalCase(attribute.name)}`] = attribute.expression === undefined ? true : { expression: true };
        break;
      case 'directive':
        if (attribute.name === 'model') props[attribute.argument ? camelize(attribute.argument) : 'modelValue'] = { expression: true };
        break;
    }
  }
  return props;
}

/** A bound attribute's value: its literal, or `{ expression: true }`. */
function boundValue(expression: string): PropValue {
  // Most bound values are names or calls; only what may be a literal is parsed.
  if (!/^\s*(['"`\d.\-(]|true\b|false\b|null\b)/.test(expression)) return { expression: true };
  const ts = typescript();
  const tree = ts.createSourceFile('expression.ts', `(${expression})`, ts.ScriptTarget.Latest, false);
  const statement = tree.statements[0];
  if (tree.statements.length !== 1 || !statement || !ts.isExpressionStatement(statement)) return { expression: true };
  return literal(ts, statement.expression);
}
