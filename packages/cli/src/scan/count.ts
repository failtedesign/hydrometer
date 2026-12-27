import { join } from 'node:path';
import type { Adapter, AdapterFile, Diagnostic, EntryContext, Instance, Resolver, Source } from 'ds-scanner-contract';
import { angularAdapter } from '../adapters/angular.js';
import { FILE_PLATFORMS } from '../adapters/jsx.js';
import { reactNativeAdapter } from '../adapters/react-native.js';
import { reactAdapter } from '../adapters/react.js';
import { vueAdapter } from '../adapters/vue.js';
import { webComponentsAdapter } from '../adapters/web-components.js';
import type { CatalogComponentsByEntry, CatalogNames } from '../catalog/load.js';
import { CATALOG_FILE } from '../constants.js';
import { readManifests } from '../catalog/manifest.js';
import { entryAdapter, type ScanConfig } from '../config/config.js';
import { isMarkupWarning, isSyntaxErrorWarning, isUnreadableWarning, mergeUnmatchedTagWarnings, tagKey, unmatchedTag, type UnmatchedFramework } from '../parse/warnings.js';
import type { Platform } from '../platforms.js';
import type { AssignedFile } from './files.js';
import { builtInAdapters, type OpenAdapter } from './open-adapter.js';
import { RepoResolver } from './resolver.js';
import { runAdapter } from './run-adapter.js';

/** The adapters built into the CLI, by platform. */
export const BUILT_IN_ADAPTERS: Partial<Record<Platform, Adapter>> = {
  react: reactAdapter,
  'react-native': reactNativeAdapter,
  vue: vueAdapter,
  angular: angularAdapter,
  'web-components': webComponentsAdapter,
};

/** Platform file suffixes imports try, by adapter: `./Profile` finds `Profile.ios.tsx` in React Native. */
const PLATFORM_SUFFIXES: Partial<Record<Platform, readonly string[]>> = { 'react-native': FILE_PLATFORMS };

/** Extensions imports also try, by adapter: `./UserBadge` finds `UserBadge.vue` in Vue. */
const EXTRA_EXTENSIONS: Partial<Record<Platform, readonly string[]>> = { vue: ['.vue'] };

/** Declaration files describe components and never use them, so no adapter reads them. */
const DECLARATION = /\.d\.[mc]?ts$/;

/** The order sources are listed in. */
export const SOURCE_ORDER: Source[] = ['ds', 'local', 'third-party', 'unresolved'];

export interface NotCounted {
  /** Files with syntax errors, which were still read. */
  syntaxErrorFiles: number;
  /** Files with markup the framework accepts but that may be misread, which were still read. */
  markupProblemFiles: number;
  /** Instances in files with syntax errors or markup problems, marked `recovered`. */
  recoveredInstances: number;
  /** Instances matched only by a naming convention, marked `guessed`. */
  guessedInstances: number;
  /** Files that couldn't be read, and were skipped. */
  unreadableFiles: number;
}

export interface Counted {
  /** Every instance, sorted by file, line and column. */
  instances: Instance[];
  /** The adapters' diagnostics, sorted the same way. */
  diagnostics: Diagnostic[];
  /** Instances by source, for each entry whose adapter counts, in config order. Sources with none are left out. */
  bySource: Record<string, Partial<Record<Source, number>>>;
  /** Files given to an adapter and read. */
  parsedFiles: number;
  /** Files with syntax errors. */
  syntaxErrorFiles: number;
  /** Files that couldn't be read. */
  unreadableFiles: number;
  /** Files with markup the framework accepts but that may be misread. */
  markupProblemFiles: number;
  /** What each entry, of those whose adapter counts, read with less certainty or couldn't read, zeros included. */
  notCounted: Record<string, NotCounted>;
  /** How template tags are written, for each entry with any. */
  byCase: Record<string, { pascal: number; kebab: number }>;
  /** The component tags that match nothing, by framework, once each, in the order of their warnings: Vue's in PascalCase, Angular's as written. */
  unmatchedTags: Partial<Record<UnmatchedFramework, string[]>>;
}

/**
 * Runs each entry's adapter over the files it covers. When entries with the same adapter cover the
 * same file, each instance is kept once: a `ds` instance with the entry whose `packages` it comes
 * from, any other with the first of those entries in config order. A web component instance at the
 * same tag as another adapter's instance is dropped: that framework counted the tag as its own.
 *
 * @param allFiles Every file in the repo, relative to its root, for finding workspace packages.
 * @param catalogNames The names the catalog gives each entry's design system components.
 * @param openAdapter Gets each entry's adapter: the built-in adapters in process, unless told otherwise.
 * @param catalogComponents Each entry's catalog components, with canonical names and classes, for the adapters.
 * @param catalogMissing Whether there's no catalog file at all, so a warning can say so instead of that it lacks names.
 */
export async function countInstances(
  root: string,
  config: ScanConfig,
  files: readonly AssignedFile[],
  allFiles: readonly string[],
  catalogNames: CatalogNames = {},
  openAdapter: OpenAdapter = builtInAdapters(BUILT_IN_ADAPTERS),
  catalogComponents: CatalogComponentsByEntry = {},
  catalogMissing = false,
): Promise<Counted> {
  const resolver = new RepoResolver(root, allFiles);
  const kept = new Map<string, Instance[]>();
  const diagnostics = new Map<string, Diagnostic>();
  const bySource: Counted['bySource'] = {};
  // Each entry's files with syntax errors and unreadable files, from its own adapter's warnings, so a
  // file two entries read counts for both even though its warning is kept once.
  const problemFiles = new Map<string, { syntax: Set<string>; markup: Set<string>; unreadable: Set<string> }>();
  const given = new Set<string>();
  const customElements = webComponentTags(root, config, catalogNames, diagnostics);

  for (const [entry, settings] of Object.entries(config.platforms)) {
    const adapterName = entryAdapter(entry, settings);
    const opened = await openAdapter(adapterName, { root, entry });
    if (!opened) continue;
    const { adapter } = opened;
    for (const message of opened.warnings) diagnostics.set(`\0${message}`, { level: 'warning', message, entry, adapter: adapterName });
    bySource[entry] = {};
    const input = entryInput(root, entry, settings, adapter, opened.platform, files, catalogNames, customElements, resolver, catalogComponents);
    if (opened.platform === 'angular' && input.context.packages.length > 0 && input.files.length > 0 && input.context.catalogNames!.length === 0) {
      // Without the catalog's selectors, design system tags can only be guessed from class names.
      const message = catalogMissing
        ? `There's no ${CATALOG_FILE}, so the design system tags in platforms.${entry} are matched by Angular's ` +
          `naming convention and marked guessed. Install the design system packages and draft it with init ` +
          `--catalog-only, or write one with each component's selector under "${entry}".`
        : `${CATALOG_FILE} has no Angular names for platforms.${entry}, so its design system tags are matched by ` +
          `Angular's naming convention and marked guessed. Draft the catalog with init --catalog-only, or add each ` +
          `component's selector under "${entry}".`;
      diagnostics.set(`\0${message}`, { level: 'warning', message, entry, adapter: adapterName });
    }
    for (const f of input.files) given.add(f.path);
    let result;
    try {
      result = await runAdapter(adapter, input.files, input.context, input.resolver);
    } finally {
      await opened.close();
    }
    // A file two entries read gives the same position twice: the entry with a ds instance there
    // wins, else the first. One entry can give several instances at a position, as an Angular
    // element with a component and a directive, and they're all kept.
    const ours = new Map<string, Instance[]>();
    for (const instance of result.instances) {
      const key = [instance.adapter, instance.file, instance.line, instance.column].join('\0');
      const list = ours.get(key);
      if (list) list.push(instance);
      else ours.set(key, [instance]);
    }
    for (const [key, list] of ours) {
      const earlier = kept.get(key);
      if (!earlier || (!earlier.some((i) => i.source === 'ds') && list.some((i) => i.source === 'ds'))) kept.set(key, list);
    }
    const problems = { syntax: new Set<string>(), markup: new Set<string>(), unreadable: new Set<string>() };
    problemFiles.set(entry, problems);
    for (const d of result.diagnostics) {
      if (isSyntaxErrorWarning(d)) problems.syntax.add(d.file!);
      else if (isMarkupWarning(d)) problems.markup.add(d.file!);
      else if (isUnreadableWarning(d)) problems.unreadable.add(d.file!);
    }
    for (const d of result.diagnostics) {
      const key = `${d.file ?? ''}\0${d.message}`;
      if (!diagnostics.has(key)) diagnostics.set(key, d);
    }
  }

  // A tag another adapter counted as its own component, such as a Vue FailteButton written
  // <failte-button>, isn't also a web component.
  const all = [...kept.values()].flat();
  const claimed = new Set(all.filter((i) => i.adapter !== 'web-components').map((i) => `${i.file}\0${i.line}\0${i.column}`));
  for (const [key, [instance]] of kept) {
    if (instance!.adapter === 'web-components' && claimed.has(`${instance!.file}\0${instance!.line}\0${instance!.column}`)) kept.delete(key);
  }
  const instances = [...kept.values()].flat().sort(byPosition);
  for (const instance of instances) {
    const counts = (bySource[instance.entry] ??= {});
    counts[instance.source] = (counts[instance.source] ?? 0) + 1;
  }
  for (const [entry, counts] of Object.entries(bySource)) {
    bySource[entry] = Object.fromEntries(SOURCE_ORDER.filter((s) => counts[s]).map((s) => [s, counts[s]]));
  }
  const notCounted: Counted['notCounted'] = {};
  for (const [entry, problems] of problemFiles) {
    notCounted[entry] = {
      syntaxErrorFiles: problems.syntax.size,
      markupProblemFiles: problems.markup.size,
      recoveredInstances: instances.filter((i) => i.entry === entry && i.recovered).length,
      guessedInstances: instances.filter((i) => i.entry === entry && i.guessed).length,
      unreadableFiles: problems.unreadable.size,
    };
  }
  const byCase: Counted['byCase'] = {};
  for (const instance of instances) {
    if (!instance.case) continue;
    const counts = (byCase[instance.entry] ??= { pascal: 0, kebab: 0 });
    counts[instance.case] += 1;
  }
  const list = mergeUnmatchedTagWarnings([...diagnostics.values()]).sort(byPosition);
  const unmatchedTags: Counted['unmatchedTags'] = {};
  for (const d of list) {
    const found = unmatchedTag(d);
    if (!found) continue;
    const tags = (unmatchedTags[found.framework] ??= []);
    const name = found.framework === 'vue' ? tagKey('vue', found.tag) : found.tag;
    if (!tags.some((t) => tagKey(found.framework, t) === tagKey(found.framework, name))) tags.push(name);
  }
  const filesWith = (test: (d: Diagnostic) => boolean) => new Set(list.filter(test).map((d) => d.file)).size;
  const unreadableFiles = filesWith(isUnreadableWarning);
  return {
    instances,
    diagnostics: list,
    bySource,
    parsedFiles: given.size - unreadableFiles,
    syntaxErrorFiles: filesWith(isSyntaxErrorWarning),
    unreadableFiles,
    markupProblemFiles: filesWith(isMarkupWarning),
    notCounted,
    byCase,
    unmatchedTags,
  };
}

/**
 * The design system tags of every web component entry, from its manifests and the catalog, for the
 * adapters of frameworks whose templates can hold them. Manifests that can't be used, and an entry
 * with no tags at all, give a warning.
 */
/** What an entry's adapter is given: its files, its context and its resolver. */
export interface EntryInput {
  files: AdapterFile[];
  context: EntryContext;
  resolver: Resolver;
}

/**
 * An entry's files that its adapter reads, by the adapter's extensions and leaving out declaration
 * files, with the context and resolver the adapter gets for them.
 */
export function entryInput(
  root: string,
  entry: string,
  settings: ScanConfig['platforms'][string],
  adapter: Pick<Adapter, 'extensions'>,
  platform: string,
  files: readonly AssignedFile[],
  catalogNames: CatalogNames,
  customElements: readonly string[],
  resolver: RepoResolver,
  catalogComponents: CatalogComponentsByEntry = {},
): EntryInput {
  const adapterName = entryAdapter(entry, settings);
  const own = files
    .filter((f) => f.entries.includes(entry) && adapter.extensions.some((ext) => f.file.endsWith(ext)) && !DECLARATION.test(f.file))
    .map((f) => ({ path: f.file, absolutePath: join(root, f.file) }));
  const { packages, paths: _paths, adapter: _adapter, ...options } = settings;
  const packageList = packages ?? [];
  return {
    files: own,
    context: {
      root,
      entry,
      adapter: adapterName,
      platform,
      packages: packageList,
      options,
      catalogNames: catalogNames[entry] ?? [],
      catalogComponents: catalogComponents[entry] ?? [],
      customElements: [...customElements],
    },
    resolver: resolver.forEntry(packageList, PLATFORM_SUFFIXES[adapterName], EXTRA_EXTENSIONS[adapterName]),
  };
}

/**
 * The design system tags of the config's web component entries, from their manifests and the
 * catalog, for every adapter's `customElements`. Problems reading a manifest go into `diagnostics`.
 */
export function webComponentTags(root: string, config: ScanConfig, catalogNames: CatalogNames, diagnostics: Map<string, Diagnostic>): string[] {
  const tags = new Set<string>();
  for (const [entry, settings] of Object.entries(config.platforms)) {
    if (entryAdapter(entry, settings) !== 'web-components') continue;
    const read = readManifests(root, settings.manifest);
    for (const { file, message } of read.problems) {
      diagnostics.set(`${file}\0${message}`, { level: 'warning', message, file, entry, adapter: 'web-components' });
    }
    const named = catalogNames[entry] ?? [];
    if (read.tags.length === 0 && named.length === 0 && read.problems.length === 0) {
      const message = `platforms.${entry} has no Custom Elements Manifest and no catalog names, so no tag is counted as the design system's. Add "manifest" to the entry.`;
      diagnostics.set(`\0${message}`, { level: 'warning', message, entry, adapter: 'web-components' });
    }
    for (const tag of [...read.tags, ...named]) tags.add(tag.toLowerCase());
  }
  return [...tags].sort();
}

interface Position {
  file?: string;
  line?: number;
  column?: number;
}

/** By file, then line, then column, comparing by code point so the locale doesn't matter. */
export function byPosition(a: Position, b: Position): number {
  const fa = a.file ?? '';
  const fb = b.file ?? '';
  return (fa < fb ? -1 : fa > fb ? 1 : 0) || (a.line ?? 0) - (b.line ?? 0) || (a.column ?? 0) - (b.column ?? 0);
}
