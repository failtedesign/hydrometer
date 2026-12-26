import { existsSync, readFileSync } from 'node:fs';
import { dirname, join, relative } from 'node:path';
import type { ComponentToRead } from 'ds-scanner-contract';
import { typescript, type TS } from '../parse/typescript.js';
import { CATALOG_FILE } from '../constants.js';
import type { PackageInfo } from '../init/packages.js';
import type { Platform } from '../platforms.js';
import { classify } from './classify.js';
import { moduleExports } from './ngmodule.js';
import { subpathTypes } from './entry.js';
import { manifestTags } from './manifest.js';
import { ModuleReader, type Target } from './exports.js';
import { barePascalNames, bareTagNames, kebabToPascal, type BareNames } from './names.js';
import { tagLikeName } from './selector.js';

/** Something to read components from, for one config entry. */
export interface CatalogSource {
  /** The config entry's name, which is the component's key in the catalog: react, react-legacy. */
  entry: string;
  /** The adapter whose rules read it. */
  adapter: Platform;
  /** The package's name, or for a manifest named in the config, its path. Used in notes and to find prefixes. */
  name: string;
  /** The package's package.json, from the repo or node_modules; undefined when it isn't installed. */
  info?: PackageInfo;
  /** A Custom Elements Manifest named in the config, as an absolute path. Read instead of the package's own. */
  manifest?: string;
}

export interface DraftOptions {
  /** How to try again after installing dependencies: "init again with --force". */
  rerun: string;
}

/** One component: its canonical name, and its name in each config entry that has it. */
export interface CatalogEntry {
  canonical: string;
  subcomponents?: string[];
  /** Keyed by config entry name, in config order. */
  platforms: Record<string, string>;
  /** An Angular component's class, keyed by config entry name, so a scan can match a class bound to an input. */
  classes?: Record<string, string>;
}

export interface Catalog {
  description: string;
  components: CatalogEntry[];
  /** Angular directives the user chose not to count, by config entry, so init doesn't ask about them again. */
  ignored?: Record<string, string[]>;
}

export interface CatalogDraft {
  catalog: Catalog;
  /** Things to check in the draft, printed under "Check:". */
  notes: string[];
  /** The components of each source that was read, with where each is declared, for reading their definitions. */
  read: ReadSource[];
  /** Angular directives found in the packages, which aren't in the catalog until the user chooses them. */
  directives: DraftDirective[];
}

/** An Angular directive a design system package exports. */
export interface DraftDirective {
  entry: string;
  package: string;
  /** The name it would go by in the results: its selector's first part, such as `[ftngTooltip]`. */
  name: string;
  /** Its whole selector, as the catalog would keep it. */
  selector: string;
  /** Its class, such as `FtngTooltipDirective`. */
  className: string;
  /** Its canonical name, if it were added to the catalog: `Tooltip`. */
  canonical: string;
  /** Where it's declared, for reading its inputs if it's chosen. */
  where: ComponentToRead[];
}

/** A source's components, as found, for an adapter's `definitions` call. */
export interface ReadSource {
  entry: string;
  adapter: Platform;
  /** The package the definitions belong to. */
  package: string;
  components: ComponentToRead[];
}

export const CATALOG_DESCRIPTION =
  'Component catalog: one canonical component, and its name on each platform. Drafted by init from the design system packages; review it before scanning.';

const TAG_PLATFORMS: ReadonlySet<Platform> = new Set(['angular', 'web-components']);

interface Found {
  name: string;
  /** Set for an Angular directive, which is kept apart from the components. */
  directive?: { className: string };
  /** An Angular component's whole selector, written to the catalog in place of its name. */
  selector?: string;
  subcomponents?: string[];
  /** Where it and its subcomponents are declared, when that's known. */
  where?: ComponentToRead[];
  /** An Angular component's class, as the package exports it. */
  className?: string;
  /** The package subpath it was found in: `.`, or one such as `./icons`. Its prefix is found with the others there. */
  subpath?: string;
}

/**
 * Reads the components each source exports and groups them by canonical name. Sources are
 * read in the order given, which is also the order of each component's keys.
 */
export function draftCatalog(root: string, sources: CatalogSource[], options: DraftOptions): CatalogDraft {
  const notes: string[] = [];
  const notInstalled: string[] = [];
  const reader = new ModuleReader();
  const entries = new Map<string, CatalogEntry>();
  const keyOrder = [...new Set(sources.map((s) => s.entry))];
  const read: ReadSource[] = [];
  const directives: DraftDirective[] = [];

  for (const pkg of sources) {
    if (!pkg.info && !pkg.manifest) {
      notInstalled.push(pkg.name);
      continue;
    }
    const all = readSource(root, pkg, reader, notes, options);
    const found = all.filter((c) => !c.directive);
    if (all.length === 0) continue;
    read.push({
      entry: pkg.entry,
      adapter: pkg.adapter,
      package: pkg.manifest ? manifestPackage(root, pkg.manifest) : pkg.name,
      components: found.flatMap((c) => c.where ?? []),
    });

    // An Angular attribute component, such as button[ftngButton], is named like the tag ftng-button.
    // Directives share the components' prefix, so they're named along with them.
    const keyOf = (c: Found) => (pkg.adapter === 'angular' ? tagLikeName(c.selector ?? c.name) : c.name);
    const named = all.filter((c) => c.directive);
    const bare = bareNamesBySubpath(pkg, [...found, ...named], keyOf, notes);
    for (const d of named) {
      directives.push({
        entry: pkg.entry,
        package: pkg.manifest ? manifestPackage(root, pkg.manifest) : pkg.name,
        name: d.name,
        selector: d.selector ?? d.name,
        className: d.directive!.className,
        canonical: bare.get(keyOf(d))!,
        where: d.where ?? [],
      });
    }

    for (const component of found) {
      const canonical = bare.get(keyOf(component))!;
      let entry = entries.get(canonical);
      if (entry?.platforms[pkg.entry] !== undefined) {
        // Two components in one config entry have the same canonical name. Keep them apart.
        const whole = TAG_PLATFORMS.has(pkg.adapter) ? kebabToPascal(keyOf(component)) : component.name;
        const alternative = uniqueName([whole, `${canonical}2`], entries);
        notes.push(
          `${entry.platforms[pkg.entry]} and ${component.name} both have the canonical name ${canonical} on ` +
            `${pkg.entry}, so ${component.name} has its own entry, ${alternative}. Merge or rename them.`,
        );
        entry = undefined;
        entries.set(alternative, (entry = { canonical: alternative, platforms: {} }));
      }
      if (!entry) entries.set(canonical, (entry = { canonical, platforms: {} }));
      entry.platforms[pkg.entry] = component.selector ?? component.name;
      if (component.className) entry.classes = { ...entry.classes, [pkg.entry]: component.className };
      if (component.subcomponents) {
        const subs = component.subcomponents.map((sub) => `${component.name}.${sub}`);
        entry.subcomponents = [...new Set([...(entry.subcomponents ?? []), ...subs])];
      }
    }
  }

  // Key order is the order written: canonical, subcomponents, then entries in config order.
  const components = [...entries.values()].map((entry) => ({
    canonical: entry.canonical,
    ...(entry.subcomponents && { subcomponents: entry.subcomponents }),
    platforms: Object.fromEntries(
      keyOrder.filter((key) => entry.platforms[key] !== undefined).map((key) => [key, entry.platforms[key]!]),
    ),
    ...(entry.classes && {
      classes: Object.fromEntries(keyOrder.filter((key) => entry.classes![key] !== undefined).map((key) => [key, entry.classes![key]!])),
    }),
  }));

  if (notInstalled.length > 0) {
    // Without components there is no file, so there is nothing to delete before trying again.
    const again =
      components.length > 0
        ? `Install dependencies, delete ${CATALOG_FILE} and run ${options.rerun}.`
        : `Install dependencies and run ${options.rerun}.`;
    const one = notInstalled.length === 1;
    notes.push(
      `${notInstalled.join(', ')} ${one ? 'is' : 'are'} not installed, so ${one ? 'its' : 'their'} components ` +
        `are not in ${CATALOG_FILE}. ${again}`,
    );
  }
  return { catalog: { description: CATALOG_DESCRIPTION, components }, notes, read, directives };
}

/**
 * Canonical names for a source's components, keyed by `keyOf`. Each subpath's prefix is found on
 * its own, since a package's icons often have none while its components do: `DsButton` in `.`
 * and `CloseIcon` in `./icons`. A subpath whose names all start with the main entry's prefix has
 * it removed too.
 */
function bareNamesBySubpath(pkg: CatalogSource, all: Found[], keyOf: (c: Found) => string, notes: string[]): Map<string, string> {
  const groups = new Map<string, string[]>();
  for (const c of all) {
    const subpath = c.subpath ?? '.';
    groups.set(subpath, [...(groups.get(subpath) ?? []), keyOf(c)]);
  }
  const bare = new Map<string, string>();
  let mainPrefix: string | undefined;
  // `.` first, so its prefix is known when the other subpaths are named.
  const order = [...groups.keys()].sort((a, b) => (a === '.' ? -1 : b === '.' ? 1 : 0));
  for (const subpath of order) {
    const name = subpath === '.' ? pkg.name : `${pkg.name}${subpath.slice(1)}`;
    const names = groups.get(subpath)!;
    const result: BareNames = TAG_PLATFORMS.has(pkg.adapter)
      ? bareTagNames(name, names, mainPrefix)
      : barePascalNames(name, names, mainPrefix);
    if (subpath === '.') mainPrefix = result.prefix;
    if (result.note) notes.push(result.note);
    for (const [key, value] of result.bare) bare.set(key, value);
  }
  return bare;
}

function readSource(root: string, pkg: CatalogSource, reader: ModuleReader, notes: string[], options: DraftOptions): Found[] {
  let found: Found[] | undefined;
  if (pkg.manifest) found = readManifestFile(pkg.manifest, pkg.name, notes);
  else if (pkg.adapter === 'web-components') found = readManifest(root, pkg.name, pkg.info!, notes);
  else found = readTypes(root, pkg, pkg.info!, reader, notes, options);
  if (found && found.length === 0) notes.push(`Found no components in ${pkg.name}.`);
  return found ?? [];
}

/** Components from type declarations. Undefined when there are none to read; a note says why. */
function readTypes(
  root: string,
  pkg: CatalogSource,
  info: PackageInfo,
  reader: ModuleReader,
  notes: string[],
  options: DraftOptions,
): Found[] | undefined {
  const subpaths = subpathTypes(root, info);
  const readable = subpaths.flatMap((s) => ('path' in s ? [{ subpath: s.subpath, path: s.path }] : []));
  for (const s of subpaths) {
    if (!('missing' in s)) continue;
    const name = `${pkg.name}${s.subpath.slice(1)}`;
    const what = s.missing.includes('*') ? `no file matches its types, ${s.missing}` : `its types file, ${s.missing}, doesn't exist`;
    notes.push(
      `${name}: ${what}, so its components are not in ${CATALOG_FILE}. ` +
        `If the package isn't built, build it and run ${options.rerun}.`,
    );
  }
  if (readable.length === 0) {
    if (subpaths.length > 0) return undefined;
    notes.push(
      `${pkg.name} has no type declarations (no "types", "typings" or "exports" types, and no index.d.ts), ` +
        `so its components are not in ${CATALOG_FILE}. Add them by hand.`,
    );
    return undefined;
  }

  const found: Found[] = [];
  const unsure: string[] = [];
  for (const { subpath, path } of readable) readSubpath(pkg, subpath, path, reader, found, unsure);
  if (unsure.length > 0) {
    notes.push(`Not in ${CATALOG_FILE}; add any of these ${pkg.name} exports that are components: ${unsure.join(', ')}.`);
  }
  return found;
}

/** Adds the components one subpath's types export to `found`, skipping names already there. */
function readSubpath(pkg: CatalogSource, subpath: string, entry: string, reader: ModuleReader, found: Found[], unsure: string[]): void {
  const direct = reader.exportsOf(entry);
  // An Angular NgModule's exports can be used by any app that imports it, so they're read too.
  const viaModules = pkg.adapter === 'angular' ? direct.flatMap((e) => (e.typeOnly ? [] : (moduleExports(e.target, reader) ?? []))) : [];
  const fromModule = new Set(viaModules);
  for (const exported of [...direct, ...viaModules]) {
    const verdict = classify(pkg.adapter, exported, reader);
    // A module's export that can't be read, such as one from another package, isn't the package's to list.
    if (verdict.kind === 'unsure' && fromModule.has(exported)) continue;
    if (verdict.kind === 'directive') {
      if (found.some((c) => c.name === verdict.name)) continue;
      const where = declaredAt(reader, verdict.name, exported.target, []);
      found.push({ name: verdict.name, selector: verdict.selector, directive: { className: verdict.className }, where, subpath });
    } else if (verdict.kind === 'component') {
      if (found.some((c) => c.name === verdict.name)) continue; // Two exports of one Angular selector.
      const where = declaredAt(reader, verdict.name, exported.target, verdict.subcomponents ?? []);
      found.push({
        name: verdict.name,
        ...(verdict.selector && { selector: verdict.selector }),
        ...(verdict.subcomponents?.length && { subcomponents: verdict.subcomponents }),
        ...(pkg.adapter === 'angular' && { className: exported.name }),
        where,
        subpath,
      });
    } else if (verdict.kind === 'unsure') {
      const note = `${exported.name} (${verdict.reason})`;
      if (!unsure.includes(note)) unsure.push(note);
    }
  }
}

/** Tags from the package's Custom Elements Manifest. Undefined when there is none to read. */
function readManifest(root: string, name: string, info: PackageInfo, notes: string[]): Found[] | undefined {
  if (!info.customElements) {
    notes.push(
      `${name} has no Custom Elements Manifest ("customElements" in its package.json), ` +
        `so its tags are not in ${CATALOG_FILE}. Add them by hand.`,
    );
    return undefined;
  }
  return readManifestFile(join(root, info.dir, info.customElements), name, notes);
}

/** Tags in a Custom Elements Manifest file. Undefined when it can't be read; a note says why. */
function readManifestFile(path: string, name: string, notes: string[]): Found[] | undefined {
  let manifest: unknown;
  try {
    manifest = JSON.parse(readFileSync(path, 'utf8'));
  } catch (error) {
    notes.push(`Could not read the Custom Elements Manifest of ${name}: ${(error as Error).message}`);
    return undefined;
  }

  const tags = manifestTags(manifest);
  return tags.map((tag) => ({ name: tag, where: [{ component: tag, file: path, declaration: tag }] }));
}

/**
 * Where a component and its subcomponents are declared: the file and the name there. A
 * subcomponent is found when it's set from a name in the same file, as in
 * `Object.assign(ModalRoot, { Header: ModalHeader })` or `Modal.Header = ModalHeader`.
 */
function declaredAt(reader: ModuleReader, name: string, target: Target, subcomponents: string[]): ComponentToRead[] {
  if (target.kind === 'vue-file') return [{ component: name, file: target.path, declaration: 'default' }];
  if (target.kind !== 'declaration') return [];
  const ts = typescript();
  const node = target.node;
  const declared = declaredName(ts, node);
  const out: ComponentToRead[] = [{ component: name, file: target.file.fileName, declaration: declared }];
  if (subcomponents.length === 0) return out;
  const parts = new Map<string, string>();
  const initializer = ts.isVariableDeclaration(node) ? node.initializer : undefined;
  if (initializer && ts.isCallExpression(initializer) && initializer.expression.getText() === 'Object.assign') {
    for (const arg of initializer.arguments.slice(1)) {
      if (!ts.isObjectLiteralExpression(arg)) continue;
      for (const property of arg.properties) {
        if (ts.isShorthandPropertyAssignment(property)) parts.set(property.name.text, property.name.text);
        else if (ts.isPropertyAssignment(property) && ts.isIdentifier(property.name) && ts.isIdentifier(property.initializer)) {
          parts.set(property.name.text, property.initializer.text);
        }
      }
    }
  }
  for (const statement of target.file.statements) {
    const e = ts.isExpressionStatement(statement) ? statement.expression : undefined;
    if (
      e && ts.isBinaryExpression(e) && e.operatorToken.kind === ts.SyntaxKind.EqualsToken && ts.isPropertyAccessExpression(e.left) &&
      ts.isIdentifier(e.left.expression) && e.left.expression.text === declared && ts.isIdentifier(e.right)
    ) {
      parts.set(e.left.name.text, e.right.text);
    }
  }
  for (const sub of subcomponents) {
    const local = parts.get(sub);
    const found = local ? reader.resolveLocal(target.file, local).target : undefined;
    if (found?.kind === 'declaration') {
      out.push({ component: `${name}.${sub}`, file: found.file.fileName, declaration: declaredName(ts, found.node) });
    }
  }
  return out;
}

/** The name a declaration has in its file, or `default` for an anonymous default export. */
function declaredName(ts: typeof TS, node: TS.Node): string {
  if ((ts.isFunctionDeclaration(node) || ts.isClassDeclaration(node)) && node.name) return node.name.text;
  if (ts.isVariableDeclaration(node) && ts.isIdentifier(node.name)) return node.name.text;
  return 'default';
}

/**
 * The package a Custom Elements Manifest belongs to: the name in the nearest package.json at or
 * above it, inside the repo. Its repo-relative path when there's none. A scan works it out the
 * same way, to match the web component entry with its definitions.
 */
export function manifestPackage(root: string, manifest: string): string {
  let dir = dirname(manifest);
  while (dir.startsWith(root)) {
    const file = join(dir, 'package.json');
    if (existsSync(file)) {
      try {
        const name = (JSON.parse(readFileSync(file, 'utf8')) as { name?: unknown }).name;
        if (typeof name === 'string' && name) return name;
      } catch {
        // An unreadable package.json names nothing; keep looking above it.
      }
    }
    if (dir === root) break;
    dir = dirname(dir);
  }
  return relative(root, manifest).split('\\').join('/');
}

function uniqueName(candidates: string[], taken: Map<string, unknown>): string {
  for (const candidate of candidates) if (!taken.has(candidate)) return candidate;
  let n = 3;
  while (taken.has(`${candidates[0]}${n}`)) n++;
  return `${candidates[0]}${n}`;
}
