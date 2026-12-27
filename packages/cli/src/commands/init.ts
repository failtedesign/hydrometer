import { existsSync, readFileSync } from 'node:fs';
import { writeFile } from 'node:fs/promises';
import { join, posix, resolve } from 'node:path';
import { command } from '../brand.js';
import { CATALOG_FILE, CONFIG_FILE } from '../constants.js';
import { draftCatalog, type Catalog, type CatalogDraft, type CatalogSource, type DraftDirective, type ReadSource } from '../catalog/draft.js';
import type { CatalogNames } from '../catalog/load.js';
import { normalSelector } from '../catalog/selector.js';
import type { ScanConfig } from '../config/config.js';
import { ConfigError, entryAdapter, fixHint, loadConfig, type LoadedConfig } from '../config/config.js';
import { UsageError } from '../errors.js';
import { formatJson } from '../json.js';
import type { Io } from '../io.js';
import { PLATFORM_LABELS } from '../platforms.js';
import { analyzeRepo, planConfig } from '../init/detect.js';
import { findInstalledPackage, findPackages } from '../init/packages.js';
import { closeAnswers } from '../init/answers.js';
import { askForPackages, formatCandidates } from '../init/prompt.js';
import { addDirectiveComponents, askForDirectives, countDirectiveUses, ignoredSelectors, type CountedDirective } from '../init/directives.js';
import type { FlagValues, InitRun } from '../extension/contract.js';
import { currentExtension, extensionFlagHelp, readExtensionFlag } from '../extension/load.js';
import { shellArg } from '../shell.js';
import { shownPath } from '../shown-path.js';

export function initHelp(): string {
  return `Usage: ${command} init [options]

Detects the platforms and design system packages in a repo and writes ${CONFIG_FILE}.
Also drafts ${CATALOG_FILE}, the list of components in the design system.

Options:
  --ds <package...>  Design system packages, separated by spaces or commas.
                     Without it, init lists candidate packages and asks.
  --dir <path>       Repo to set up. Defaults to the current folder.
  -f, --force        Overwrite an existing ${CONFIG_FILE}. An existing
                     ${CATALOG_FILE} is never overwritten.
  --no-catalog       Don't draft ${CATALOG_FILE}.
  --catalog-only     Draft ${CATALOG_FILE} from the existing ${CONFIG_FILE},
                     one key per config entry, without changing the config.
                     With a catalog already there, asks only which of the
                     Angular directives it doesn't list yet to count.
${extensionFlagHelp('init', 19)}  --strict           With --catalog-only: fail when the config has unknown
                     keys, instead of warning.
  -h, --help         Show this help.
`;
}

export interface InitOptions {
  ds?: string[];
  dir: string;
  force: boolean;
  catalog: boolean;
  catalogOnly: boolean;
  strict: boolean;
  help: boolean;
  /** The values of an extension's flags. */
  extension: FlagValues;
}

export function parseInitArgs(args: string[]): InitOptions {
  const options: InitOptions = { dir: '.', force: false, catalog: true, catalogOnly: false, strict: false, help: false, extension: {} };
  for (let i = 0; i < args.length; i++) {
    const arg = args[i]!;
    if (arg === '-f' || arg === '--force') {
      options.force = true;
    } else if (arg === '--no-catalog') {
      options.catalog = false;
    } else if (arg === '--catalog-only') {
      options.catalogOnly = true;
    } else if (arg === '--strict') {
      options.strict = true;
    } else if (arg === '-h' || arg === '--help') {
      options.help = true;
    } else if (arg === '--dir' || arg.startsWith('--dir=')) {
      const value = arg === '--dir' ? args[++i] : arg.slice('--dir='.length);
      if (!value) throw new UsageError('--dir needs a path.');
      options.dir = value;
    } else if (arg === '--ds' || arg.startsWith('--ds=')) {
      // --ds takes every following argument up to the next option.
      const values = arg === '--ds' ? [] : [arg.slice('--ds='.length)];
      while (arg === '--ds' && i + 1 < args.length && !args[i + 1]!.startsWith('-')) values.push(args[++i]!);
      const names = values.flatMap((v) => v.split(',')).map((v) => v.trim()).filter(Boolean);
      if (names.length === 0) throw new UsageError('--ds needs at least one package name.');
      options.ds = [...(options.ds ?? []), ...names];
    } else {
      const next = arg.startsWith('-') ? readExtensionFlag('init', args, i, options.extension, initHelp()) : undefined;
      if (next === undefined) throw new UsageError(`Unknown argument for init: ${arg}\n\n${initHelp()}`);
      i = next;
    }
  }
  return options;
}

export async function runInit(args: string[], io: Io): Promise<number> {
  try {
    return await init(args, io);
  } finally {
    closeAnswers(io);
  }
}

async function init(args: string[], io: Io): Promise<number> {
  const options = parseInitArgs(args);
  if (options.help) {
    io.stdout.write(initHelp());
    return 0;
  }

  const root = resolve(options.dir);
  if (!existsSync(root)) throw new UsageError(`Folder not found: ${options.dir}`);
  const extension = currentExtension()?.init;
  const run: InitRun = extension ? await extension.begin({ flags: options.extension, options, root, io }) : {};
  if (run.instead) return run.instead();
  if (options.catalogOnly) return runCatalogOnly(options, root, io, run);
  if (options.strict) throw new UsageError('--strict only applies with --catalog-only, which reads an existing config.');
  const configPath = join(root, CONFIG_FILE);
  if (existsSync(configPath) && !options.force) {
    throw new UsageError(`${CONFIG_FILE} already exists. Run with --force to overwrite it.`);
  }

  const analysis = await analyzeRepo(root);
  for (const warning of analysis.warnings) io.stderr.write(`Warning: ${warning}\n`);
  if (analysis.apps.length === 0) {
    throw new UsageError('No package.json with dependencies found. Run init at the root of a JavaScript repo.');
  }

  const isKnown = (name: string) => analysis.dependencies.has(name);
  let dsNames: string[];
  if (options.ds) {
    const unknown = options.ds.filter((name) => !isKnown(name));
    if (unknown.length > 0) {
      throw new UsageError(
        `Not a dependency of any app in this repo: ${unknown.join(', ')}` +
          (analysis.candidates.length > 0 ? `\n\nCandidates:\n${formatCandidates(analysis.candidates)}` : ''),
      );
    }
    dsNames = [...new Set(options.ds)];
  } else if (analysis.candidates.length === 0) {
    throw new UsageError('Found no candidate design system packages. Name them with --ds <package...>.');
  } else if (!io.interactive) {
    throw new UsageError(
      `Candidate design system packages:\n${formatCandidates(analysis.candidates)}\n\n` +
        `Name yours with --ds <package...>, for example:\n  ${command} init --ds ${suggestedExample(analysis.candidates)}`,
    );
  } else {
    dsNames = await askForPackages(io, analysis.candidates, isKnown);
  }

  const plan = await planConfig(analysis, dsNames);
  if (plan.detected.length === 0) {
    throw new UsageError(`None of ${dsNames.join(', ')} could be matched to a platform. ${CONFIG_FILE} was not written.`);
  }
  const planned = (await run.planned?.({ analysis, dsNames })) ?? {};

  // The catalog is a draft the user edits, so an existing one is never replaced.
  const catalogPath = join(root, CATALOG_FILE);
  const keptCatalog = options.catalog && existsSync(catalogPath);
  let draft: CatalogDraft | undefined;
  let added: { files: { name: string; text: string }[]; lines: string[] } = { files: [], lines: [] };
  let chosenDirectives = 0;
  let catalogLine: string | undefined;
  const notes = [...plan.notes, ...(planned.notes ?? [])];
  if (options.catalog) {
    // init names each entry after its platform, so entry and adapter are the same.
    const sources: CatalogSource[] = plan.detected.flatMap((d) =>
      d.packages.map((name) => ({ entry: d.platform, adapter: d.platform, name, info: analysis.dependencies.get(name)?.info })),
    );
    let read: CatalogDraft | undefined;
    try {
      // The packages are read for the definitions even when the catalog is kept.
      read = draftCatalog(root, sources, { rerun: 'init again with --force' });
    } catch (error) {
      notes.push(`Could not read the design system packages: ${(error as Error).message}`);
    }
    if (read && !keptCatalog) {
      draft = read;
      notes.push(...draft.notes);
      const config = plan.config as unknown as ScanConfig;
      const decided = await decideDirectives(root, config, draft.catalog, draft.directives, io, 'init --catalog-only');
      notes.push(...decided.notes);
      chosenDirectives = addDirectives(draft.catalog, draft.read, decided.counted, decided.ignored);
      const marked = (await run.catalog?.({ root, config, sources, draft, catalog: draft.catalog, rerun: 'init --catalog-only' })) ?? {};
      notes.push(...(marked.notes ?? []));
      catalogLine = marked.line;
      if (draft.catalog.components.length === 0) {
        notes.push(`Found no components in the design system packages, so ${CATALOG_FILE} was not written.`);
        draft = undefined;
      }
    }
    let kept: Catalog | undefined;
    if (read && keptCatalog) {
      kept = readCatalogFile(catalogPath);
      const undecided = kept ? undecidedDirectives(kept, read.directives) : [];
      if (undecided.length > 0) notes.push(undecidedNote(undecided, 'init --catalog-only'));
    }
    if (read && run.packagesRead) {
      const more = await run.packagesRead({ root, sources, read, ...(kept ? { kept } : {}), keptCatalog });
      notes.push(...(more.notes ?? []));
      added = { files: more.files ?? [], lines: more.lines ?? [] };
    }
  }

  await writeFile(configPath, formatJson(plan.config));
  const written = (await run.configWritten?.({ root, config: plan.config as unknown as ScanConfig })) ?? {};
  notes.push(...(written.notes ?? []));
  if (draft) await writeFile(catalogPath, formatJson(draft.catalog));
  for (const file of [...added.files, ...(run.files?.() ?? [])]) await writeFile(join(root, file.name), file.text);

  const labelWidth = Math.max(...plan.detected.map((d) => PLATFORM_LABELS[d.platform].length));
  const packagesWidth = Math.max(...plan.detected.map((d) => d.packages.join(', ').length));
  io.stdout.write(`\nDetected ${plan.detected.length} platform${plan.detected.length === 1 ? '' : 's'}:\n`);
  for (const d of plan.detected) {
    const apps = d.apps.map((dir) => dir || '(root)').join(', ');
    io.stdout.write(`  ${PLATFORM_LABELS[d.platform].padEnd(labelWidth)}  ${d.packages.join(', ').padEnd(packagesWidth)}  in ${apps}\n`);
  }
  if (plan.tokens) {
    const code = plan.tokens.modules ? ` Code that imports them from ${plan.tokens.modules.join(', ')} uses them too.` : '';
    io.stdout.write(`\nFound ${plural(plan.tokens.count, 'design token')} in ${plan.tokens.files.join(', ')}, to measure token coverage.${code}\n`);
  }
  if (draft) {
    const count = draft.catalog.components.length;
    const directives = chosenDirectives > 0 ? `, ${plural(chosenDirectives, 'of them a directive', 'of them directives')}` : '';
    io.stdout.write(`\nDrafted ${CATALOG_FILE} with ${count} component${count === 1 ? '' : 's'}${directives}.\n`);
    if (catalogLine) io.stdout.write(`${catalogLine}\n`);
  } else if (keptCatalog) {
    io.stdout.write(`\nKept the existing ${CATALOG_FILE}. To draft a new one, delete it and run init again with --force.\n`);
  }
  for (const line of [...added.lines, ...(written.lines ?? [])]) io.stdout.write(`${line}\n`);
  if (notes.length > 0) {
    io.stdout.write('\nCheck:\n');
    for (const note of notes) io.stdout.write(`  - ${note}\n`);
  }
  const wrote = draft
    ? `Wrote ${CONFIG_FILE} and ${CATALOG_FILE}. Review both`
    : `Wrote ${CONFIG_FILE}. Review it`;
  io.stdout.write(`\n${wrote}, then run: ${scanCommand(options.dir)}\n`);
  return 0;
}

/**
 * init --catalog-only: drafts the catalog from the config already in the repo, keyed by its
 * entry names, and leaves the config alone. It exists to write the catalog, so anything that
 * stops it from writing one is an error.
 */
async function runCatalogOnly(options: InitOptions, root: string, io: Io, run: InitRun): Promise<number> {
  if (options.ds) {
    throw new UsageError(`--catalog-only uses the packages in ${CONFIG_FILE}, so it doesn't take --ds. Edit the config to change them.`);
  }
  if (options.force) {
    throw new UsageError(`--catalog-only never overwrites ${CATALOG_FILE}, so it doesn't take --force. Delete the file to draft a new one.`);
  }
  if (!options.catalog) throw new UsageError('--catalog-only and --no-catalog can\'t be used together.');

  const configPath = join(root, CONFIG_FILE);
  const shownConfig = shownPath(options.dir, [CONFIG_FILE]);
  if (!existsSync(configPath)) {
    throw new UsageError(`No ${CONFIG_FILE} in ${options.dir === '.' ? 'this folder' : options.dir}. Run init to write a config and draft the catalog together.`);
  }
  const catalogPath = join(root, CATALOG_FILE);
  const existing = existsSync(catalogPath);

  let loaded;
  try {
    loaded = await loadConfig(configPath, CONFIG_FILE, { strict: options.strict });
  } catch (error) {
    if (error instanceof ConfigError) {
      const lines = [error.message, ...error.warnings.map((w) => `Warning: ${w}`), fixHint(error.fixes, shownConfig)];
      throw new UsageError(lines.filter(Boolean).join('\n'));
    }
    throw error;
  }
  for (const warning of loaded.warnings) io.stderr.write(`Warning: ${warning}\n`);
  const hint = fixHint(loaded.fixes, shownConfig);
  if (hint) io.stderr.write(`${hint}\n`);

  const sources = await configSources(root, loaded, io);
  const draft = draftCatalog(root, sources, { rerun: 'init --catalog-only again' });
  if (existing) return updateCatalog(options, root, catalogPath, loaded.config, sources, draft, io, run);
  const decided = await decideDirectives(root, loaded.config, draft.catalog, draft.directives, io, 'init --catalog-only again');
  draft.notes.push(...decided.notes);
  addDirectives(draft.catalog, draft.read, decided.counted, decided.ignored);
  const marked = (await run.catalog?.({ root, config: loaded.config, sources, draft, catalog: draft.catalog, rerun: 'init --catalog-only again' })) ?? {};
  draft.notes.push(...(marked.notes ?? []));
  const count = draft.catalog.components.length;
  const entries = Object.keys(loaded.config.platforms).length;
  if (count > 0) {
    await writeFile(catalogPath, formatJson(draft.catalog));
    for (const file of run.files?.() ?? []) await writeFile(join(root, file.name), file.text);
    io.stdout.write(
      `Drafted ${CATALOG_FILE} with ${count} component${count === 1 ? '' : 's'} ` +
        `from the ${entries} entr${entries === 1 ? 'y' : 'ies'} in ${CONFIG_FILE}.\n`,
    );
    if (marked.line) io.stdout.write(`${marked.line}\n`);
  }
  if (draft.notes.length > 0) {
    io.stdout.write(`${count > 0 ? '\n' : ''}Check:\n`);
    for (const note of draft.notes) io.stdout.write(`  - ${note}\n`);
  }
  if (count === 0) {
    throw new UsageError(`Found no components in the design system packages, so ${CATALOG_FILE} was not written.`);
  }
  io.stdout.write(`\nReview ${CATALOG_FILE}, then run: ${scanCommand(options.dir)}\n`);
  return 0;
}

/** Loads the config already in the repo, for an extension's runs that read it. */
export async function loadExistingConfig(options: InitOptions, root: string, io: Io): Promise<LoadedConfig> {
  const configPath = join(root, CONFIG_FILE);
  const shownConfig = shownPath(options.dir, [CONFIG_FILE]);
  if (!existsSync(configPath)) {
    throw new UsageError(`No ${CONFIG_FILE} in ${options.dir === '.' ? 'this folder' : options.dir}. Run init to write a config first.`);
  }
  let loaded;
  try {
    loaded = await loadConfig(configPath, CONFIG_FILE, { strict: options.strict });
  } catch (error) {
    if (error instanceof ConfigError) {
      const lines = [error.message, ...error.warnings.map((w) => `Warning: ${w}`), fixHint(error.fixes, shownConfig)];
      throw new UsageError(lines.filter(Boolean).join('\n'));
    }
    throw error;
  }
  for (const warning of loaded.warnings) io.stderr.write(`Warning: ${warning}\n`);
  const hint = fixHint(loaded.fixes, shownConfig);
  if (hint) io.stderr.write(`${hint}\n`);
  return loaded;
}

/** The packages and manifests a config's entries name, found the way init finds them: in the repo, then in node_modules. */
export async function configSources(root: string, loaded: LoadedConfig, io: Io): Promise<CatalogSource[]> {
  const analysis = await analyzeRepo(root);
  for (const warning of analysis.warnings) io.stderr.write(`Warning: ${warning}\n`);
  const found = (await findPackages(root)).packages;
  const local = new Map(found.flatMap((pkg) => (pkg.name ? [[pkg.name, pkg] as const] : [])));
  // The package in the repo a manifest belongs to: the deepest folder holding it.
  const holding = (manifest: string) =>
    found.filter((pkg) => pkg.dir === '' || manifest.startsWith(`${pkg.dir}/`)).sort((a, b) => b.dir.length - a.dir.length)[0];
  const sources: CatalogSource[] = [];
  for (const [entry, config] of Object.entries(loaded.config.platforms)) {
    const adapter = entryAdapter(entry, config);
    const manifests = config.manifest === undefined ? [] : [config.manifest].flat();
    if (adapter === 'web-components' && manifests.length > 0) {
      // A manifest named in the config is what the scan matches tags against, so draft from it.
      for (const manifest of manifests) {
        const name = config.packages?.[0];
        const info = (name ? local.get(name) : undefined) ?? holding(posix.normalize(manifest));
        sources.push({ entry, adapter, name: name ?? manifest, manifest: join(root, manifest), ...(info && info.dir !== '' ? { info } : {}) });
      }
      continue;
    }
    for (const name of config.packages ?? []) {
      const dependency = analysis.dependencies.get(name);
      const info = dependency?.info ?? local.get(name) ?? (await findInstalledPackage(root, dependency?.usedBy[0] ?? '', name));
      sources.push({ entry, adapter, name, info });
    }
  }
  return sources;
}

export function plural(count: number, noun: string, nouns = `${noun}s`): string {
  return `${count} ${count === 1 ? noun : nouns}`;
}

/**
 * Asks which directives to count, when someone can answer. Without a terminal nothing is
 * counted or ignored, and a note lists the directives so they can be chosen later.
 */
async function decideDirectives(
  root: string,
  config: ScanConfig,
  catalog: Catalog,
  directives: readonly DraftDirective[],
  io: Io,
  rerun: string,
): Promise<{ counted: CountedDirective[]; ignored: CountedDirective[]; notes: string[] }> {
  const undecided = undecidedDirectives(catalog, directives);
  if (undecided.length === 0) return { counted: [], ignored: [], notes: [] };
  const counted = await countDirectiveUses(root, config, catalogNames(catalog), undecided);
  if (!io.interactive) return { counted: [], ignored: [], notes: [undecidedNote(counted, rerun)] };
  return { ...(await askForDirectives(io, counted)), notes: [] };
}

/** Directives neither the catalog's components nor its ignored list name. */
export function undecidedDirectives<T extends DraftDirective>(catalog: Catalog, directives: readonly T[]): T[] {
  const known = (entry: string, selector: string) =>
    catalog.components.some((c) => c.platforms[entry] !== undefined && normalSelector(c.platforms[entry]!) === normalSelector(selector)) ||
    (catalog.ignored?.[entry] ?? []).some((s) => normalSelector(s) === normalSelector(selector));
  return directives.filter((d) => !known(d.entry, d.selector));
}

function undecidedNote(directives: readonly (DraftDirective & { uses?: number })[], rerun: string): string {
  const listed = directives.map((d) => `${d.name}${d.uses === undefined ? '' : ` (${plural(d.uses, 'use')})`}`).join(', ');
  const one = directives.length === 1;
  return (
    `${one ? 'This directive is' : 'These directives are'} not counted: ${listed}. Run ${rerun} in a terminal to choose ` +
    `which to count, or add ${one ? 'it' : 'each'} to ${CATALOG_FILE} under "components" to count or "ignored" to leave out.`
  );
}

/** Adds the chosen directives to the catalog and their declarations to what's read for definitions. Returns how many were added. */
function addDirectives(catalog: Catalog, read: ReadSource[], counted: readonly DraftDirective[], ignored: readonly DraftDirective[]): number {
  addDirectiveComponents(catalog.components, counted);
  if (ignored.length > 0) catalog.ignored = ignoredSelectors(ignored, catalog.ignored);
  for (const d of counted) {
    const source = read.find((r) => r.entry === d.entry && r.package === d.package);
    if (source) source.components.push(...d.where);
  }
  return counted.length;
}

/** Adds the declarations of the directives the catalog counts to what's read for definitions. */
export function readCatalogDirectives(draft: CatalogDraft, catalog: Catalog): void {
  const undecided = new Set(undecidedDirectives(catalog, draft.directives));
  const ignored = (d: DraftDirective) => (catalog.ignored?.[d.entry] ?? []).some((s) => normalSelector(s) === normalSelector(d.selector));
  for (const d of draft.directives) {
    if (undecided.has(d) || ignored(d)) continue;
    const source = draft.read.find((r) => r.entry === d.entry && r.package === d.package);
    if (source) source.components.push(...d.where);
  }
}

function catalogNames(catalog: Catalog): CatalogNames {
  const names: CatalogNames = {};
  for (const component of catalog.components) {
    for (const [entry, name] of Object.entries(component.platforms)) if (name) (names[entry] ??= []).push(name);
  }
  return names;
}

export function readCatalogFile(path: string): Catalog | undefined {
  try {
    const parsed = JSON.parse(readFileSync(path, 'utf8')) as Partial<Catalog>;
    if (!Array.isArray(parsed.components)) return undefined;
    // Anything else the file holds is kept as it is.
    return { ...parsed, description: String(parsed.description ?? ''), components: parsed.components, ...(parsed.ignored && { ignored: parsed.ignored }) };
  } catch {
    return undefined;
  }
}

/**
 * init --catalog-only with a catalog already there: it's never redrafted, but the directives it
 * doesn't name yet can be chosen and added to it, and the components it doesn't mark as
 * built on a third-party library or not are read or asked about.
 */
async function updateCatalog(
  options: InitOptions,
  root: string,
  catalogPath: string,
  config: ScanConfig,
  sources: readonly CatalogSource[],
  draft: CatalogDraft,
  io: Io,
  run: InitRun,
): Promise<number> {
  const catalog = readCatalogFile(catalogPath);
  if (!catalog) throw new UsageError(`${CATALOG_FILE} already exists, and init never overwrites it. Delete it to draft a new one.`);
  const undecided = undecidedDirectives(catalog, draft.directives);
  if (undecided.length === 0 && (run.todo?.(catalog) ?? 0) === 0) {
    throw new UsageError(`${CATALOG_FILE} already exists, and init never overwrites it. Delete it to draft a new one.`);
  }
  const notes: string[] = [];
  let added: string | undefined;
  if (undecided.length > 0) {
    const counted = await countDirectiveUses(root, config, catalogNames(catalog), undecided);
    if (!io.interactive) notes.push(undecidedNote(counted, 'init --catalog-only again'));
    else {
      const chosen = await askForDirectives(io, counted);
      addDirectives(catalog, [], chosen.counted, chosen.ignored);
      added = `${plural(chosen.counted.length, 'directive')} to ${CATALOG_FILE} and ignored ${chosen.ignored.length}`;
    }
  }
  const more = (await run.catalog?.({ root, config, sources, draft, catalog, rerun: 'init --catalog-only again' })) ?? {};
  notes.push(...(more.notes ?? []));
  const pending = more.pending ?? false;
  const scan = scanCommand(options.dir);
  const sentence = more.sentence ? more.sentence(added, scan) : added === undefined ? undefined : `Added ${added}. Then run: ${scan}`;
  const wrote = sentence !== undefined;
  if (wrote) {
    await writeFile(catalogPath, formatJson(catalog));
    for (const file of run.files?.() ?? []) await writeFile(join(root, file.name), file.text);
    io.stdout.write(`\n${sentence}\n`);
  }
  if (notes.length > 0) {
    io.stdout.write(`${wrote ? '\n' : ''}Check:\n`);
    for (const note of notes) io.stdout.write(`  - ${note}\n`);
  }
  return notes.length > 0 && (pending || !io.interactive) ? 1 : 0;
}

/** The scan command for the folder init set up, as typed with --dir, quoted for the shell when needed. */
export function scanCommand(dir: string, platform: NodeJS.Platform = process.platform): string {
  return `${command} scan ${shellArg(dir, platform)}`;
}

function suggestedExample(candidates: { name: string; suggested: boolean }[]): string {
  const suggested = candidates.filter((c) => c.suggested).map((c) => c.name);
  return (suggested.length > 0 ? suggested : [candidates[0]!.name]).join(' ');
}
