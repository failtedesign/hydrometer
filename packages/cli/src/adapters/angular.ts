import { existsSync } from 'node:fs';
import { join, posix, relative, sep } from 'node:path';
import type { Adapter, AdapterFile, CollectedFact, Diagnostic, EntryContext, FileResult, Instance, JsonValue, Props, PropValue, ScanContext, Source } from 'ds-scanner-contract';
import { parseComponentFile, parseComponents, parseTemplateFile, type NgAttribute, type NgComponent, type NgElement } from '../parse/angular.js';
import { readText, typescript, type TS } from '../parse/typescript.js';
import { componentName, elementNames, hasAttributeSelector, matchesSelector, parseSelector, selectorParts, type ParsedSelector, type SelectorTarget } from '../catalog/selector.js';
import { MATERIAL_COMPONENTS } from './material.js';
import { componentTemplateNotReadWarning, parseErrorWarnings, unmatchedTagWarning, unreadableWarning } from '../parse/warnings.js';
import { packageOf, topLevelBinding } from '../scan/resolver.js';
import { memo, perEntry, setDefinition, Wrappers, type Definition, type RootSite } from '../scan/wrappers.js';
import { JSX_CONTRACT_VERSION, literal } from './jsx.js';

/** The contract version the Angular adapter was written for; a test checks it against contract.json. */
export const ANGULAR_CONTRACT_VERSION = JSX_CONTRACT_VERSION;

/** Angular's own elements, which render no component. */
const ANGULAR_OWN = new Set(['ng-container', 'ng-template', 'ng-content']);

/** Angular Material's packages: an entry that imports from one gets its components matched by their selectors. */
const MATERIAL = /^@angular\/material(\/|$)/;

/** Packages whose exports are never components, though their names could look like a tag's, such as `Input`. */
const NOT_COMPONENTS = new Set(['@angular/core']);

/**
 * What one file tells the others: the element names each component's selector declares, the first
 * being the name it goes by, with the whole selector when it has attributes; the templates it uses;
 * and the classes it imports.
 */
type Fact =
  | { kind: 'selectors'; selectors: string[]; selector?: string }
  | { kind: 'template'; path: string; classes?: BoundClasses }
  | { kind: 'import'; imported: string; specifier: string };

/** A class a component property is set to, as imported: `CloseIcon` from `@failte/ds-angular/icons`. */
interface BoundClass {
  imported: string;
  specifier: string;
}
/** A component's properties set directly to an imported class, by property name. */
type BoundClasses = Record<string, BoundClass>;

/** The properties of a parsed component that are set to an imported class: `readonly CloseIcon = CloseIcon`. */
function boundClasses(tree: TS.SourceFile, component: NgComponent): BoundClasses | undefined {
  if (!component.properties) return undefined;
  const ts = typescript();
  const out: BoundClasses = {};
  for (const [property, name] of Object.entries(component.properties)) {
    const binding = topLevelBinding(ts, tree, name);
    if (binding?.kind === 'import' && binding.imported !== 'default') out[property] = { imported: binding.imported, specifier: binding.specifier };
  }
  return Object.keys(out).length > 0 ? out : undefined;
}

/**
 * The names a binding's expression can be, for a class bound to an input: the name itself, or each
 * branch of a ternary, as in `open ? ChevronUpIcon : ChevronDownIcon`. A structural directive's
 * value, such as `*ngComponentOutlet="icon; inputs: { label }"`, is read up to its first `;`.
 */
export function boundNames(value: string | null, structural = false): string[] {
  if (!value) return [];
  const text = structural ? value.split(';')[0]!.trim() : value.trim();
  if (!text) return [];
  const ts = typescript();
  const file = ts.createSourceFile('binding.ts', `(${text});`, ts.ScriptTarget.Latest, false, ts.ScriptKind.TS);
  const [statement] = file.statements;
  if (file.statements.length !== 1 || !statement || !ts.isExpressionStatement(statement)) return [];
  const names = (node: TS.Expression): string[] => {
    if (ts.isParenthesizedExpression(node)) return names(node.expression);
    if (ts.isConditionalExpression(node)) return [...names(node.whenTrue), ...names(node.whenFalse)];
    if (ts.isIdentifier(node)) return [node.text];
    return [];
  };
  return names(statement.expression);
}

/** The inputs of an element that can hold a component class: its property bindings, and `*ngComponentOutlet`. */
function classInputs(element: NgElement): { input: string; names: string[]; attribute: NgAttribute }[] {
  const out: { input: string; names: string[]; attribute: NgAttribute }[] = [];
  for (const a of element.attributes) {
    if (a.kind === 'property' && !/^(attr|class|style)\./.test(a.name)) out.push({ input: a.name, names: boundNames(a.value), attribute: a });
    else if (a.kind === 'structural' && a.name === 'ngComponentOutlet') out.push({ input: a.name, names: boundNames(a.value, true), attribute: a });
  }
  return out.filter((i) => i.names.length > 0);
}

export const angularAdapter: Adapter = {
  name: 'angular',
  contractVersion: ANGULAR_CONTRACT_VERSION,
  extensions: ['.ts', '.html'],
  collect,
  scanFile,
};

async function collect(file: AdapterFile, context: EntryContext): Promise<JsonValue[]> {
  if (!file.path.endsWith('.ts')) return [];
  const text = readText(file.absolutePath);
  if (typeof text !== 'string') return [];
  const parsed = await parseComponents(file.absolutePath, text, { templates: false });
  const facts: Fact[] = [];
  for (const component of parsed.components) {
    if (component.selector) {
      const elements = elementNames(component.selector);
      const attributes = hasAttributeSelector(component.selector);
      if (elements.length || attributes) {
        facts.push({ kind: 'selectors', selectors: [componentName(component.selector), ...elements], ...(attributes ? { selector: component.selector } : {}) });
      }
    }
    if (component.templateUrl) {
      const classes = boundClasses(parsed.tree, component);
      facts.push({ kind: 'template', path: repoPath(context.root, component.templateUrl.path), ...(classes ? { classes } : {}) });
    }
  }
  const ts = typescript();
  for (const statement of parsed.tree.statements) {
    if (!ts.isImportDeclaration(statement) || !ts.isStringLiteral(statement.moduleSpecifier)) continue;
    const clause = statement.importClause;
    if (!clause || clause.isTypeOnly) continue;
    const specifier = statement.moduleSpecifier.text;
    if (NOT_COMPONENTS.has(specifier)) continue;
    if (clause.name) facts.push({ kind: 'import', imported: clause.name.text, specifier });
    if (clause.namedBindings && ts.isNamedImports(clause.namedBindings)) {
      for (const element of clause.namedBindings.elements) {
        if (!element.isTypeOnly) facts.push({ kind: 'import', imported: (element.propertyName ?? element.name).text, specifier });
      }
    }
  }
  return facts as unknown as JsonValue[];
}

function repoPath(root: string, path: string): string {
  return relative(root, path).split(sep).join(posix.sep);
}

async function scanFile(file: AdapterFile, context: ScanContext): Promise<FileResult> {
  const matcher = matcherFor(context);
  const result = await matcher.scan(file.path);
  return { instances: await matcher.wrappers.add(result.instances), diagnostics: result.diagnostics };
}

/**
 * The root of an Angular component: the one top-level element of its inline or external template.
 * Undefined when there are more, or the root is inside a control flow block such as `@if`.
 */
async function angularRoots(root: string, definition: Definition): Promise<RootSite[] | undefined> {
  const parsed = await parseComponentFile(join(root, definition.file));
  if ('unreadable' in parsed) return undefined;
  const component =
    parsed.components.find((c) => c.selector !== undefined && componentName(c.selector) === definition.name) ??
    parsed.components.find((c) => elementNames(c.selector).includes(definition.name)) ??
    parsed.components.find((c) => c.className && conventionTag(c.className) === definition.name);
  if (!component) return undefined;
  let elements = component.template;
  let file = definition.file;
  if (!elements && component.templateUrl) {
    const template = await parseTemplateFile(component.templateUrl.path);
    if ('unreadable' in template) return undefined;
    elements = template.elements;
    file = repoPath(root, component.templateUrl.path);
  }
  if (!elements || elements.length !== 1 || elements[0]!.inBlock) return undefined;
  const element = elements[0]!;
  return [{ file, line: element.line, column: element.column, tag: element.tag }];
}

/** A file's instances, without `wraps`. */
async function scanSource(file: AdapterFile, context: ScanContext, matcher: Matcher): Promise<FileResult> {
  const tag = (d: Diagnostic): Diagnostic => ({ ...d, entry: context.entry, adapter: context.adapter });
  const found: { elements: NgElement[]; classes?: BoundClasses }[] = [];
  const diagnostics: Diagnostic[] = [];
  let recovered = false;

  if (file.path.endsWith('.html')) {
    // Only templates a component points to are read: other HTML, such as index.html, isn't a template.
    if (!matcher.templates.has(file.path)) return { instances: [], diagnostics: [] };
    const parsed = await parseTemplateFile(file.absolutePath);
    if ('unreadable' in parsed) return { instances: [], diagnostics: [tag(unreadableWarning(file.path, parsed.unreadable))] };
    const classes = matcher.templateClasses.get(file.path);
    found.push({ elements: parsed.elements, ...(classes ? { classes } : {}) });
    diagnostics.push(...parseErrorWarnings(file.path, parsed.errors));
    recovered = parsed.errors.length > 0;
  } else {
    const parsed = await parseComponentFile(file.absolutePath);
    if ('unreadable' in parsed) return { instances: [], diagnostics: [tag(unreadableWarning(file.path, parsed.unreadable))] };
    diagnostics.push(...parseErrorWarnings(file.path, parsed.errors));
    recovered = parsed.errors.length > 0;
    for (const component of parsed.components) {
      if (component.template) {
        const classes = boundClasses(parsed.tree, component);
        found.push({ elements: component.template, ...(classes ? { classes } : {}) });
      }
      if (component.templateNotRead) {
        const name = component.selector ?? component.className ?? 'a component';
        diagnostics.push(componentTemplateNotReadWarning(file.path, component.line, component.column, name));
      }
      if (component.templateUrl && !existsSync(component.templateUrl.path)) {
        diagnostics.push(unreadableWarning(repoPath(context.root, component.templateUrl.path), 'the file does not exist'));
      }
    }
  }

  const instances: Instance[] = [];
  const unmatched = new Map<string, { tag: string; line: number; column: number; uses: number }>();
  for (const { element, classes } of found.flatMap((f) => flatten(f.elements).map((element) => ({ element, classes: f.classes })))) {
    const matches = await matcher.matchElement(element);
    const where = { entry: context.entry, adapter: context.adapter, platform: context.platform };
    const tail = recovered ? { recovered: true as const } : {};
    // A design system class bound to an input is a use of that component, where it's bound.
    if (classes) {
      const receiver = typeof matches === 'object' ? (matches[0]!.name ?? element.tag) : element.tag;
      for (const { input, names, attribute } of classInputs(element)) {
        for (const name of names) {
          const bound = classes[name];
          const used = bound ? await matcher.matchClass(bound, file.path) : undefined;
          if (!used) continue;
          instances.push({
            component: used.name,
            ...where,
            source: 'ds',
            file: file.path,
            line: attribute.line,
            column: attribute.column,
            syntax: 'input',
            props: {},
            passedTo: { component: receiver, input },
            ...(used.via?.length ? { via: used.via } : {}),
            ...(used.guessed ? { guessed: true as const } : {}),
            ...tail,
          });
        }
      }
    }
    if (matches === 'skip') continue;
    const base = {
      file: file.path,
      line: element.line,
      column: element.column,
      syntax: 'template' as const,
      props: templateProps(element.attributes),
    };
    if (matches === 'unmatched') {
      const key = element.tag.toLowerCase();
      const seen = unmatched.get(key);
      if (seen) seen.uses += 1;
      else unmatched.set(key, { tag: element.tag, line: element.line, column: element.column, uses: 1 });
      instances.push({ component: null, ...where, source: 'unresolved', ...base, ...tail });
      continue;
    }
    // An element can have a component and directives the catalog lists: one instance for each.
    for (const match of matches) {
      const props = { ...base.props };
      // The attribute that matched the selector isn't a prop when it has no value, as in <button ftngButton>.
      for (const name of match.matchedAttributes ?? []) {
        const written = element.attributes.find((a) => a.name === name);
        if (written?.kind === 'static' && written.value === null) delete props[name];
      }
      const instance: Instance = {
        component: match.name ?? element.tag,
        ...where,
        source: match.source,
        ...base,
        props,
        ...(match.via?.length ? { via: match.via } : {}),
        ...(match.source === 'third-party' && match.package ? { package: match.package } : {}),
        // `guessed` goes before `recovered`, where the contract lists them.
        ...(match.guessed ? { guessed: true as const } : {}),
        ...tail,
      };
      if (match.definition) setDefinition(instance, match.definition);
      instances.push(instance);
    }
  }
  for (const { tag: written, line, column, uses } of unmatched.values()) {
    diagnostics.push(unmatchedTagWarning('angular', file.path, line, column, written, uses));
  }
  return { instances, diagnostics: diagnostics.map(tag) };
}

/** Every element, depth first, in file order. */
function flatten(elements: NgElement[]): NgElement[] {
  return elements.flatMap((e) => [e, ...flatten(e.children)]);
}

/**
 * What a tag matched. `name` is the component's name when it isn't the tag, as for the second
 * element name in a selector list. `guessed` is set when only the naming convention matched.
 * `matchedAttributes` are the attributes an attribute selector matched.
 */
type Found = {
  source: Exclude<Source, 'unresolved'>;
  name?: string;
  via?: string[];
  /** For a third-party component, its package, when it's known. */
  package?: string;
  definition?: Definition;
  guessed?: true;
  matchedAttributes?: string[];
};
type Match = Found | 'unmatched' | 'skip';

/** Components matched by attribute selectors: each with its name, the parts of its selector, and where it's from. */
interface AttributeComponent {
  name: string;
  parts: ParsedSelector[];
  source: Exclude<Source, 'unresolved'>;
  package?: string;
  definition?: Definition;
}

/** The parts of a selector list that name attributes or classes, parsed. */
function attributeParts(selector: string): ParsedSelector[] {
  return selectorParts(selector)
    .map(parseSelector)
    .filter((p): p is ParsedSelector => p !== undefined && (p.attributes.length > 0 || p.classes.length > 0));
}

/** What an element offers a selector: its tag, the names of its static and bound attributes, and its static classes. */
function selectorTarget(element: NgElement): SelectorTarget {
  const attributes = new Map<string, string | undefined>();
  const classes = new Set<string>();
  for (const a of element.attributes) {
    if (a.kind === 'static') {
      attributes.set(a.name, a.value ?? '');
      if (a.name === 'class' && a.value) for (const c of a.value.split(/\s+/).filter(Boolean)) classes.add(c);
    } else if ((a.kind === 'property' || a.kind === 'two-way') && !/^(attr|class|style)\./.test(a.name) && !attributes.has(a.name)) {
      attributes.set(a.name, undefined);
    }
  }
  return { tag: element.tag, attributes, classes };
}

/** A class imported from another module, with the tag Angular's naming convention gives it. */
interface Candidate {
  key: string;
  file: string;
  imported: string;
  specifier: string;
}

/**
 * Matches tags to components for one entry. Built once per entry from every file's facts: the
 * facts are the same array for every file of an entry.
 */
class Matcher {
  readonly templates = new Set<string>();
  /** The classes each external template's component binds, from its properties, by template path. */
  readonly templateClasses = new Map<string, BoundClasses>();
  private readonly classMatches = new Map<string, Promise<{ name: string; via?: string[]; guessed?: true } | undefined>>();
  readonly wrappers: Wrappers;
  /** The element names the repo's selectors declare, with the first file that declares each and the component's name. */
  private readonly local = new Map<string, { file: string; name: string }>();
  private readonly scans = new Map<string, Promise<FileResult>>();
  /** The element names in the catalog's selectors, with the name each component goes by. */
  private readonly catalog = new Map<string, string>();
  /** Components matched by attribute selectors: the catalog's, then the repo's, then Material's. */
  private readonly attributeComponents: AttributeComponent[] = [];
  /** Material's element names, with the name each component goes by, when the entry imports from Material. */
  private readonly material = new Map<string, string>();
  /** Material's source: `ds` when Material is one of the entry's design system packages. */
  private readonly materialSource: 'ds' | 'third-party';
  private readonly materialPackage: { package?: string };
  /** Web component design system tags, left to the Web Components adapter, as `CUSTOM_ELEMENTS_SCHEMA` does. */
  private readonly customElements: Set<string>;
  private readonly candidates: Candidate[] = [];
  private readonly resolved = new Map<Candidate, Promise<Exclude<Match, 'unmatched' | 'skip'>>>();
  private readonly matches = new Map<string, Promise<Match>>();

  constructor(private readonly context: ScanContext) {
    this.materialSource = context.packages.includes('@angular/material') ? 'ds' : 'third-party';
    this.materialPackage = this.materialSource === 'third-party' ? { package: '@angular/material' } : {};
    this.wrappers = new Wrappers({ instances: async (path) => (await this.scan(path)).instances, roots: (d) => angularRoots(context.root, d) }, context.customElements);
    for (const selector of context.catalogNames ?? []) {
      const name = componentName(selector);
      for (const element of elementNames(selector)) if (!this.catalog.has(element)) this.catalog.set(element, name);
      const parts = attributeParts(selector);
      if (parts.length) this.attributeComponents.push({ name, parts, source: 'ds' });
    }
    const repoAttributes: AttributeComponent[] = [];
    let importsMaterial = false;
    this.customElements = new Set((context.customElements ?? []).map((n) => n.toLowerCase()));
    for (const { file, fact } of context.facts as readonly (CollectedFact & { fact: unknown })[]) {
      const f = fact as Fact;
      if (f.kind === 'selectors') {
        const [name, ...elements] = f.selectors;
        for (const s of elements) if (!this.local.has(s)) this.local.set(s, { file, name: name! });
        const parts = f.selector ? attributeParts(f.selector) : [];
        if (parts.length) repoAttributes.push({ name: name!, parts, source: 'local', definition: { file, name: name! } });
      }
      else if (f.kind === 'template') {
        this.templates.add(f.path);
        if (f.classes) this.templateClasses.set(f.path, { ...this.templateClasses.get(f.path), ...f.classes });
      }
      else {
        if (MATERIAL.test(f.specifier)) importsMaterial = true;
        const key = conventionTag(f.imported);
        if (key) this.candidates.push({ key, file, imported: f.imported, specifier: f.specifier });
      }
    }
    this.attributeComponents.push(...repoAttributes);
    if (importsMaterial) {
      // Material's components are matched by their selectors, so they aren't guesses.
      for (const { selector } of MATERIAL_COMPONENTS) {
        const name = componentName(selector);
        for (const element of elementNames(selector)) if (!this.material.has(element)) this.material.set(element, name);
        const parts = attributeParts(selector);
        if (parts.length) this.attributeComponents.push({ name, parts, source: this.materialSource, ...this.materialPackage });
      }
    }
  }

  /** A file's instances, without `wraps`, scanned once per entry. */
  scan(path: string): Promise<FileResult> {
    return memo(this.scans, path, () => scanSource({ path, absolutePath: join(this.context.root, path) }, this.context, this));
  }

  /**
   * Everything an element is: the component its tag matches, the components and catalog directives
   * its attributes match, and, when nothing else does, a third-party attribute component the naming
   * convention gives, as a guess. 'unmatched' for a hyphenated tag that matches nothing.
   */
  async matchElement(element: NgElement): Promise<Found[] | 'unmatched' | 'skip'> {
    const byTag = await this.match(element.tag);
    const found: Found[] = typeof byTag === 'object' ? [byTag] : [];
    if (ANGULAR_OWN.has(element.tag.toLowerCase())) return 'skip';
    const target = selectorTarget(element);
    for (const component of this.attributeComponents) {
      const part = component.parts.find((p) => matchesSelector(p, target));
      if (!part || found.some((f) => (f.name ?? element.tag.toLowerCase()) === component.name)) continue;
      found.push({
        source: component.source,
        name: component.name,
        ...(component.package ? { package: component.package } : {}),
        ...(component.definition ? { definition: component.definition } : {}),
        matchedAttributes: part.attributes.filter((a) => a.value === undefined).map((a) => a.name),
      });
    }
    if (found.length === 0) {
      // An attribute that is exactly the tag the convention gives an imported class, such as nz-button.
      for (const name of target.attributes.keys()) {
        if (!name.includes('-')) continue;
        const candidate = this.candidates.find((c) => c.key === name.toLowerCase());
        if (!candidate) continue;
        const resolved = await this.resolve(candidate);
        found.push({ ...resolved, name, guessed: true, matchedAttributes: [name], ...(resolved.definition ? { definition: { ...resolved.definition, name } } : {}) });
        break;
      }
    }
    if (found.length > 0) return found;
    return byTag === 'unmatched' ? 'unmatched' : 'skip';
  }

  /**
   * The catalog component a class bound to an input is, when it comes from a design system package:
   * the one whose `classes` names it. A catalog without classes for the entry is matched by naming,
   * as a guess: the tag Angular's convention gives the class, or a canonical name the same as the
   * class's. Without a catalog, the convention's tag is the guess. Undefined for any other class.
   */
  matchClass(bound: BoundClass, file: string): Promise<{ name: string; via?: string[]; guessed?: true } | undefined> {
    return memo(this.classMatches, `${file}\0${bound.specifier}\0${bound.imported}`, async () => {
      const from = await this.source({ key: '', file, imported: bound.imported, specifier: bound.specifier });
      if (from.source !== 'ds') return undefined;
      const via = from.via?.length ? { via: from.via } : {};
      const components = this.context.catalogComponents ?? [];
      if (components.some((c) => c.class)) {
        const listed = components.find((c) => c.class === bound.imported);
        return listed ? { name: listed.name, ...via } : undefined;
      }
      const tag = conventionTag(bound.imported);
      if (components.length === 0 && (this.context.catalogNames ?? []).length === 0) return tag ? { name: tag, ...via, guessed: true } : undefined;
      const named = components.find((c) => c.name === tag) ?? components.find((c) => c.canonical === bound.imported);
      return named ? { name: named.name, ...via, guessed: true } : undefined;
    });
  }

  match(tag: string): Promise<Match> {
    const key = tag.toLowerCase();
    let found = this.matches.get(key);
    if (!found) {
      found = this.find(key);
      this.matches.set(key, found);
    }
    return found;
  }

  /**
   * The catalog makes a tag ds, so a design system in the same repo isn't local. Then a repo
   * selector makes it local, and then a class imported anywhere in the entry matches it by Angular's
   * naming convention, which is a guess. A web component design system tag that matches none of
   * these is skipped.
   */
  private async find(tag: string): Promise<Match> {
    if (ANGULAR_OWN.has(tag)) return 'skip';
    const listed = this.catalog.get(tag);
    // Tags without a hyphen are HTML elements, unless a component declares them.
    const convention = tag.includes('-') ? await this.convention(tag) : undefined;
    if (listed) {
      return { source: 'ds', ...(listed !== tag ? { name: listed } : {}), ...(convention?.source === 'ds' && convention.via ? { via: convention.via } : {}) };
    }
    const declared = this.local.get(tag);
    if (declared) return { source: 'local', ...(declared.name !== tag ? { name: declared.name } : {}), definition: { file: declared.file, name: declared.name } };
    const material = this.material.get(tag);
    if (material) return { source: this.materialSource, ...(material !== tag ? { name: material } : {}), ...this.materialPackage };
    if (convention) {
      const guessed = { ...convention, guessed: true as const };
      return convention.definition ? { ...guessed, definition: { ...convention.definition, name: tag } } : guessed;
    }
    // A tag that matches no component but is a web component design system tag is left to the Web
    // Components adapter, as CUSTOM_ELEMENTS_SCHEMA does.
    if (this.customElements.has(tag)) return 'skip';
    return tag.includes('-') ? 'unmatched' : 'skip';
  }

  /**
   * The longest convention tag that is the tag, or a prefix of it, as `ftng` is of `ftng-tooltip`.
   * Failing that, the classes whose tag starts with the same first part, as `mat-table` does for
   * `mat-header-row`, when they all come from the same place.
   */
  private async convention(tag: string): Promise<Exclude<Match, 'unmatched' | 'skip'> | undefined> {
    let best: Candidate | undefined;
    for (const candidate of this.candidates) {
      if (tag !== candidate.key && !tag.startsWith(`${candidate.key}-`)) continue;
      if (!best || candidate.key.length > best.key.length) best = candidate;
    }
    if (best) return this.resolve(best);
    const first = tag.split('-')[0];
    const family = this.candidates.filter((c) => c.key.split('-')[0] === first);
    if (family.length === 0) return undefined;
    const sources = await Promise.all(family.map((c) => this.resolve(c)));
    if (!sources.every((s) => s.source === sources[0]!.source)) return undefined;
    const pkg = sources[0]!.package;
    return { source: sources[0]!.source, ...(pkg && sources.every((s) => s.package === pkg) ? { package: pkg } : {}) };
  }

  private resolve(candidate: Candidate): Promise<Exclude<Match, 'unmatched' | 'skip'>> {
    let resolved = this.resolved.get(candidate);
    if (!resolved) {
      resolved = this.source(candidate);
      this.resolved.set(candidate, resolved);
    }
    return resolved;
  }

  /** Where an imported class comes from: a design system package, another package, or the repo. */
  async source(candidate: Candidate): Promise<Exclude<Match, 'unmatched' | 'skip'>> {
    const { resolver, packages } = this.context;
    const isDs = (name: string) => packages.includes(name);
    const pkg = packageOf(candidate.specifier);
    if (pkg && isDs(pkg.package)) return { source: 'ds' };
    const target = await resolver.resolveImport(candidate.file, candidate.specifier);
    if (!target) return pkg ? { source: 'third-party', package: pkg.package } : { source: 'local' };
    if (target.kind === 'package') return isDs(target.package) ? { source: 'ds' } : { source: 'third-party', package: target.package };
    const declared = await resolver.resolveExport(target.file, candidate.imported);
    if (!declared) return { source: 'local' };
    const source = declared.kind === 'file' ? 'local' : isDs(declared.package) ? 'ds' : 'third-party';
    return {
      source,
      ...(declared.via.length ? { via: declared.via } : {}),
      ...(source === 'third-party' && declared.kind === 'package' ? { package: declared.package } : {}),
      ...(declared.kind === 'file' ? { definition: { file: declared.file, name: declared.name } } : {}),
    };
  }
}

const matchers = new WeakMap<readonly CollectedFact[], Matcher>();

function matcherFor(context: ScanContext): Matcher {
  return perEntry(matchers, context.facts, () => new Matcher(context));
}

/** The entry's wrapper check, which `init` asks what a design system component is built on. */
export function angularWrappers(context: ScanContext): Wrappers {
  return matcherFor(context).wrappers;
}

/**
 * The tag Angular's naming convention gives a class: its name without `Component`, `Directive` or
 * `Module`, in kebab case. `FtngCardComponent` → `ftng-card`, `MatIconModule` → `mat-icon`,
 * `FtngModule` → `ftng`. Undefined for a name that isn't a class's.
 */
export function conventionTag(name: string): string | undefined {
  if (!/^[A-Z]/.test(name)) return undefined;
  const base = name.replace(/(Component|Directive|Module)$/, '');
  if (!base) return undefined;
  return base
    .replace(/([a-z0-9])([A-Z])/g, '$1-$2')
    .replace(/([A-Z]+)([A-Z][a-z])/g, '$1-$2')
    .toLowerCase();
}

/**
 * An element's props. Static attributes are strings, inputs are named without brackets, and
 * outputs keep theirs, as in `(close)`, so they never clash with an input.
 */
export function templateProps(attributes: readonly NgAttribute[]): Props {
  const props: Props = {};
  for (const attribute of attributes) {
    switch (attribute.kind) {
      case 'static':
        props[attribute.name] = attribute.value ?? true;
        break;
      case 'property':
        // [attr.x], [class.x] and [style.x] set the element's attributes and styles, not inputs.
        if (!/^(attr|class|style)\./.test(attribute.name)) props[attribute.name] = boundValue(attribute.value);
        break;
      case 'two-way':
        props[attribute.name] = { expression: true };
        break;
      case 'event':
        props[`(${attribute.name})`] = { expression: true };
        break;
    }
  }
  return props;
}

/** A bound value: its literal, or `{ expression: true }`. */
function boundValue(expression: string | null): PropValue {
  if (expression === null || !/^\s*(['"`\d.\-(]|true\b|false\b|null\b)/.test(expression)) return { expression: true };
  const ts = typescript();
  const tree = ts.createSourceFile('expression.ts', `(${expression})`, ts.ScriptTarget.Latest, false);
  const statement = tree.statements[0];
  if (tree.statements.length !== 1 || !statement || !ts.isExpressionStatement(statement)) return { expression: true };
  return literal(ts, statement.expression);
}
