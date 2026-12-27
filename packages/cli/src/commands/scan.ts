import { existsSync, statSync } from 'node:fs';
import type { Diagnostic, Instance, Source } from 'ds-scanner-contract';
import { mkdir, readdir, rm, writeFile } from 'node:fs/promises';
import { basename, dirname, join, relative, resolve } from 'node:path';
import { command } from '../brand.js';
import { loadCatalogNames } from '../catalog/load.js';
import { ConfigError, fixHint, loadConfig, type LoadedConfig, type ScanConfig } from '../config/config.js';
import { CONFIG_FILE } from '../constants.js';
import { UsageError } from '../errors.js';
import type { Io } from '../io.js';
import { formatJson } from '../json.js';
import { DEFAULT_IGNORE, assignFiles, listFiles, type AssignedFile } from '../scan/files.js';
import { SOURCE_ORDER, byPosition, countInstances, type Counted, type NotCounted } from '../scan/count.js';
import { cloneArgs, isGitMissing, isGitUrl, redactUrl, repoInfo, repoNameFromUrl, runGit, type GitRunner } from '../scan/git.js';
import { TempDirs, cleanUpOnSignal } from '../scan/temp.js';
import type { OpenAdapter } from '../scan/open-adapter.js';
import { AdapterRefusedError } from '../contract/version.js';
import type { FlagValues, RepoAdded, ScanRun } from '../extension/contract.js';
import { currentExtension, extensionFlagHelp, readExtensionFlag } from '../extension/load.js';
import { addFields, addToInstances, ExtensionChangedError } from '../extension/merge.js';
import { readVersions, type InstalledVersion } from '../versions/versions.js';
import { repoTokens, summarizeTokens, tokenLine, VALUES_FILE, type RepoTokens, type SummaryTokens } from '../tokens/repo.js';
import type { StyleValue, TokenCoverage } from '../tokens/measure.js';
import { RESULTS_SCHEMA_VERSION, VERSION } from '../version.js';
import { shownPath } from '../shown-path.js';

export const DEFAULT_OUT = 'scan-results';
export const SNAPSHOT_FILE = 'snapshot.json';
/** What scans wrote before snapshot.json, so a folder holding it is still known as a results folder. */
const OLD_REPO_FILE = 'repo.json';
export const SUMMARY_FILE = 'summary.json';
/** Where `report` keeps its reports, so no repo's folder may take the name. */
export const REPORTS_DIR = 'reports';
const FILES_FILE = 'files.jsonl';
export const DIAGNOSTICS_FILE = 'diagnostics.jsonl';
export const INSTANCES_FILE = 'instances.jsonl';

export const scanHelp = (): string => `Usage: ${command} scan <folder | git-url>... [options]

Scans local folders and git repos. Git URLs (https://, ssh:// or git@host:path) are
shallow-cloned into a temporary folder that is deleted afterwards.

Options:
  --config <file>  Config for every repo. Without it, each repo uses its own
                   ${CONFIG_FILE}.
  --out <folder>   Where results go, one folder per repo. Defaults to ${DEFAULT_OUT}.
  --strict         Fail a repo whose config has unknown keys, instead of warning.
  --json           Print the summary and every repo's snapshot as one JSON document
                   to stdout. Everything else goes to stderr.
${extensionFlagHelp('scan', 17)}  -h, --help       Show this help.

Exit codes: 0 when every repo was scanned, 2 when any failed, 1 for a usage error.
`;

export interface ScanOptions {
  inputs: string[];
  config?: string;
  out: string;
  strict: boolean;
  json: boolean;
  help: boolean;
  /** The values of the extension's flags. */
  extension: FlagValues;
}

export function parseScanArgs(args: string[]): ScanOptions {
  const options: ScanOptions = { inputs: [], out: DEFAULT_OUT, strict: false, json: false, help: false, extension: {} };
  for (let i = 0; i < args.length; i++) {
    const arg = args[i]!;
    const valueOf = (name: string) => {
      const value = arg === name ? args[++i] : arg.slice(name.length + 1);
      if (!value) throw new UsageError(`${name} needs a value.`);
      return value;
    };
    if (arg === '-h' || arg === '--help') options.help = true;
    else if (arg === '--strict') options.strict = true;
    else if (arg === '--json') options.json = true;
    else if (arg === '--config' || arg.startsWith('--config=')) options.config = valueOf('--config');
    else if (arg === '--out' || arg.startsWith('--out=')) options.out = valueOf('--out');
    else if (arg.startsWith('-')) {
      const last = readExtensionFlag('scan', args, i, options.extension);
      if (last === undefined) throw new UsageError(`Unknown option for scan: ${arg}\n\n${scanHelp()}`);
      i = last;
    }
    else options.inputs.push(arg);
  }
  return options;
}

type Input = { kind: 'folder'; arg: string; path: string } | { kind: 'git'; arg: string; url: string };

/** What scan needs from the outside world. Tests replace cloning and the clock. */
export interface ScanDeps {
  git: GitRunner;
  clone: (url: string, dest: string) => Promise<void>;
  /** The time the scan started, recorded as `scannedAt`. */
  now?: () => Date;
  /** Gets each entry's adapter. The built-in adapters, in process, unless a test says otherwise. */
  openAdapter?: OpenAdapter;
}

export const defaultScanDeps: ScanDeps = {
  git: runGit,
  clone: async (url, dest) => {
    await runGit(cloneArgs(url, dest));
  },
};

/** A config given with --config, checked once and used for every repo. */
type Shared = LoadedConfig & { shownAs: string };

/** What a scan finds in one repo: snapshot.json without its header and its own summary. Key order is the order written. */
interface RepoResult {
  name: string;
  input: string;
  source: 'folder' | 'git';
  config: string | null;
  commit: string | null;
  remoteUrl: string | null;
  /** The scanned folder's path in its git repo, such as `samples/`, `""` at the root, or null outside a git repo. */
  pathInRepo: string | null;
  status: 'ok' | 'failed';
  error?: string;
  files: number;
  /** Files per config entry, by entry name. */
  entries: Record<string, number>;
  /** Design system and unresolved instances for each entry whose adapter counts, by entry name. Sources with none are left out. */
  instances: Record<string, Partial<Record<Source, number>>>;
  /** Uses of each design system component, by entry name, most used first. */
  components: Record<string, Record<string, number>>;
  /** How each entry's template tags are written, for entries with any: Vue's `<FailteModal>` or `<failte-modal>`. */
  byCase: Record<string, { pascal: number; kebab: number }>;
  /** For each entry whose adapter counts, its files with syntax errors, recovered instances and unreadable files, zeros included. */
  notCounted: Record<string, NotCounted>;
  /** Each app's installed version of each design system package. Empty when the repo failed. */
  versions: InstalledVersion[];
  /** How much of the repo's styling refers to the design system's tokens. Left out when the repo failed. */
  tokenCoverage?: TokenCoverage;
  /** Files, and folders ending in `/`, left out by the default ignore rules and `scan.ignore`. */
  ignoredFiles: string[];
}

/** The format, time and scanner of a results file, at its top. */
interface ResultsHeader {
  schemaVersion: string;
  /** When the scan started, as an ISO time. Every file of one scan has the same. */
  scannedAt: string;
  scannerVersion: string;
}

/** The contents of snapshot.json. An extension may add fields. */
export type Snapshot = ResultsHeader & RepoResult;

/** The contents of summary.json. An extension may add fields. */
export type SummaryFile = ResultsHeader & { repos: { scanned: number; failed: number }; tokenCoverage: SummaryTokens };

/** The sources free results list: design system uses, and uses that couldn't be told apart. */
export const LISTED_SOURCES: readonly Source[] = ['ds', 'unresolved'];

/** What `scan --json` prints. */
export interface ScanOutput {
  summary: SummaryFile;
  repos: Snapshot[];
}

export async function runScan(args: string[], io: Io, deps: ScanDeps = defaultScanDeps): Promise<number> {
  const options = parseScanArgs(args);
  if (options.help) {
    io.stdout.write(scanHelp());
    return 0;
  }
  if (options.inputs.length === 0) throw new UsageError(`Name at least one folder or git URL to scan.\n\n${scanHelp()}`);
  const extension = currentExtension();

  // Every argument is checked before any repo is scanned.
  const inputs: Input[] = [];
  const bad: string[] = [];
  for (const arg of options.inputs) {
    if (existsSync(arg) && statSync(arg).isDirectory()) inputs.push({ kind: 'folder', arg, path: resolve(arg) });
    else if (isGitUrl(arg)) inputs.push({ kind: 'git', arg, url: arg });
    else bad.push(existsSync(arg) ? `${arg} is a file, not a folder.` : `${arg} is not a folder or a git URL.`);
  }
  if (bad.length > 0) {
    throw new UsageError(`${bad.join('\n')}\nGit URLs start with https://, ssh:// or user@host: (such as git@github.com:).`);
  }
  if (options.inputs.length > 1 && !extension?.scan?.severalRepos) {
    throw new UsageError(`${command} scans one repo at a time, and was given ${options.inputs.length}. Scan each on its own.`);
  }

  // A shared config applies to every repo, so a problem with it is a usage error.
  let shared: Shared | undefined;
  if (options.config) {
    try {
      shared = { ...(await loadConfig(resolve(options.config), options.config, { strict: options.strict })), shownAs: options.config };
    } catch (error) {
      if (error instanceof ConfigError) {
        const hint = fixHint(error.fixes, options.config);
        throw new UsageError(hint ? `${error.message}\n${hint}` : error.message);
      }
      throw error;
    }
  }

  // With --json, stdout holds only the JSON document, and what people read goes to stderr.
  const human = options.json ? io.stderr : io.stdout;
  const header: ResultsHeader = { schemaVersion: RESULTS_SCHEMA_VERSION, scannedAt: (deps.now ?? (() => new Date()))().toISOString(), scannerVersion: VERSION };
  const outRoot = resolve(options.out);
  await mkdir(outRoot, { recursive: true });
  // Inside the current folder, a relative path reads better; elsewhere, the full path is clearer.
  const fromCwd = relative(process.cwd(), outRoot);
  const shownOut = fromCwd === '' ? '.' : fromCwd.startsWith('..') ? outRoot : fromCwd;
  const names = uniqueNames(inputs.map((input) => (input.kind === 'git' ? repoNameFromUrl(input.url) : basename(input.path))));

  human.write(`Scanning ${inputs.length} repo${inputs.length === 1 ? '' : 's'} into ${shownOut}.\n\n`);
  // Warnings about a shared config are printed once here, and recorded in every repo's diagnostics.
  for (const warning of shared?.warnings ?? []) human.write(`Warning: ${warning}\n`);
  if (shared?.warnings.length) {
    const hint = fixHint(shared.fixes, shared.shownAs);
    human.write(`${hint ? `${hint}\n` : ''}\n`);
  }
  // An installed extension is told the scan is starting; a problem with its flags stops it here.
  const started = extension?.scan ? await extension.scan.begin({ flags: options.extension, repos: names }) : undefined;
  const run = started?.run;
  for (const line of started?.lines ?? []) human.write(`${line}\n`);
  if (started?.lines?.length) human.write('\n');
  const printedOnce = new Set(shared?.warnings);
  const temp = new TempDirs();
  const uninstall = cleanUpOnSignal(temp);
  let failed = 0;
  const snapshots: Snapshot[] = [];
  const by = extension?.name ?? '';
  const failedFields = (name: string) => (run?.repoFailed ? run.repoFailed(name) : undefined);
  try {
    for (const [i, input] of inputs.entries()) {
      const name = names[i]!;
      const { result, files, diagnostics, counted, hint, tokens, added } = await scanOne(input, name, shared, options.strict, outRoot, temp, deps, run);
      const fields = result.status === 'ok' ? added?.fields : failedFields(name);
      let snapshot = addFields({ ...header, ...result }, fields, 'snapshot.json', by) as unknown as Snapshot;
      // The CLI lists design system uses and unresolved ones; an extension may give back every use, with fields added.
      const all = counted?.instances ?? [];
      const instances = added?.instances ? addToInstances(all, added.instances, by) : all.filter((i) => LISTED_SOURCES.includes(i.source));
      const written = await writeResults(join(outRoot, name), snapshot, files, diagnostics, instances, tokens?.values ?? []);
      if (written) {
        result.status = 'failed';
        result.error = written;
        snapshot = addFields({ ...header, ...result }, failedFields(name), 'snapshot.json', by) as unknown as Snapshot;
      }
      snapshots.push(snapshot);
      if (result.status === 'failed') {
        failed++;
        io.stderr.write(`${name}: failed. ${result.error}\n`);
        for (const d of diagnostics.filter((d) => d.level === 'warning')) io.stderr.write(`  Warning: ${d.message}\n`);
        if (hint) io.stderr.write(`  ${hint}\n`);
      } else {
        const counts = Object.entries(result.entries).map(([entry, n]) => `${entry} ${n}`);
        const ignored = result.ignoredFiles.length > 0 ? `, ${result.ignoredFiles.length} ignored` : '';
        human.write(`${name}: ${result.files} file${result.files === 1 ? '' : 's'}${ignored} (${counts.join(', ')})${added?.repoText ?? ''}\n`);
        for (const line of countLines(snapshot, counted, added)) human.write(`  ${line}\n`);
        for (const line of added?.afterLines ?? []) human.write(`  ${line}\n`);
        const tokenText = tokens && tokenLine(tokens);
        if (tokenText) human.write(`  ${tokenText}\n`);
        // Warnings about one file are summed up above; the rest are printed.
        for (const d of diagnostics.filter((d) => d.file === undefined && !printedOnce.has(d.message))) {
          human.write(`  ${d.level === 'error' ? 'Error' : 'Warning'}: ${d.message}\n`);
        }
        if (hint) human.write(`  ${hint}\n`);
      }
    }
  } finally {
    temp.removeAllSync();
    uninstall();
  }

  // The summary across the repos of this scan, with what an extension adds.
  const coverages = snapshots.flatMap((s) => (s.tokenCoverage ? [s.tokenCoverage] : []));
  const ownSummary = { ...header, repos: { scanned: snapshots.length - failed, failed }, tokenCoverage: summarizeTokens(coverages) };
  const addedSummary = run?.summary ? await run.summary({ snapshots: snapshots as unknown as Record<string, unknown>[], failed }) : undefined;
  const summary = addFields(ownSummary, addedSummary?.fields, 'summary.json', by) as unknown as SummaryFile;
  await writeFile(join(outRoot, SUMMARY_FILE), formatJson(summary));
  const lines = addedSummary?.lines ?? [];
  if (lines.length > 0) human.write(`\n${lines.join('\n')}\n`);

  human.write(
    failed > 0
      ? `\n${inputs.length === 1 ? 'The repo' : `${failed} of ${inputs.length} repos`} failed. Results are in ${shownOut}.\n`
      : `\nScanned ${inputs.length} repo${inputs.length === 1 ? '' : 's'}. Results are in ${shownOut}.\n`,
  );
  if (options.json) io.stdout.write(formatJson({ summary, repos: snapshots } satisfies ScanOutput));
  return failed > 0 ? 2 : 0;
}

async function scanOne(
  input: Input,
  name: string,
  shared: Shared | undefined,
  strict: boolean,
  outRoot: string,
  temp: TempDirs,
  deps: ScanDeps,
  run?: ScanRun,
): Promise<{ result: RepoResult; files: AssignedFile[]; diagnostics: Diagnostic[]; counted?: Counted; hint?: string; tokens?: RepoTokens; added?: RepoAdded }> {
  const shownInput = input.kind === 'git' ? redactUrl(input.url) : input.arg;
  const result: RepoResult = {
    name,
    input: shownInput,
    source: input.kind,
    config: shared?.shownAs ?? null,
    commit: null,
    remoteUrl: null,
    pathInRepo: null,
    status: 'ok',
    files: 0,
    entries: {},
    instances: {},
    components: {},
    byCase: {},
    notCounted: {},
    versions: [],
    tokenCoverage: undefined,
    ignoredFiles: [],
  };
  const diagnostics: Diagnostic[] = [];
  let tokens: RepoTokens | undefined;
  let files: AssignedFile[] = [];
  let counted: Counted | undefined;
  let added: RepoAdded | undefined;
  let tempDir: string | undefined;
  // Only a local config can be fixed: a clone is deleted after the scan.
  let hint: string | undefined;

  try {
    let root: string;
    if (input.kind === 'git') {
      tempDir = await temp.create();
      root = join(tempDir, 'repo');
      try {
        await deps.clone(input.url, root);
      } catch (error) {
        throw new Error(
          isGitMissing(error)
            ? 'git is not installed or not on the PATH. Install git to scan git URLs.'
            : `Could not clone ${shownInput}: ${(error as Error).message}`,
        );
      }
    } else {
      root = input.path;
    }

    let loaded: LoadedConfig;
    if (shared) {
      loaded = shared;
    } else {
      const shownAs = input.kind === 'git' ? CONFIG_FILE : shownPath(input.arg, [CONFIG_FILE]);
      if (!existsSync(join(root, CONFIG_FILE))) {
        throw new Error(`${shownInput} has no ${CONFIG_FILE}. Pass --config <file>, or run init in the repo.`);
      }
      result.config = input.kind === 'git' ? CONFIG_FILE : shownAs;
      try {
        loaded = await loadConfig(join(root, CONFIG_FILE), shownAs, { strict });
      } catch (error) {
        if (error instanceof ConfigError) {
          for (const warning of error.warnings) diagnostics.push({ level: 'warning', message: warning });
          if (input.kind === 'folder') hint = fixHint(error.fixes, shownAs) || undefined;
        }
        throw error;
      }
      if (input.kind === 'folder') hint = fixHint(loaded.fixes, shownAs) || undefined;
    }
    const config: ScanConfig = loaded.config;
    for (const warning of loaded.warnings) diagnostics.push({ level: 'warning', message: warning });

    try {
      const info = await repoInfo(deps.git, root);
      if (info === 'not-a-repo') {
        diagnostics.push({ level: 'warning', message: 'Not in a git repo, so the commit is unknown.' });
      } else {
        result.commit = info.commit;
        result.remoteUrl = info.remoteUrl ?? (input.kind === 'git' ? shownInput : null);
        result.pathInRepo = info.pathInRepo;
        if (info.dirty) {
          diagnostics.push({
            level: 'warning',
            message: `Has uncommitted changes, so the results may not match commit ${info.commit?.slice(0, 12) ?? '(none)'}.`,
          });
        }
      }
    } catch (error) {
      if (!isGitMissing(error)) throw error;
      diagnostics.push({ level: 'warning', message: 'git is not installed, so the commit is unknown.' });
    }

    const listed = await listFiles(root, { skip: [outRoot], ignore: [...DEFAULT_IGNORE, ...(config.scan?.ignore ?? [])] });
    result.ignoredFiles = listed.ignored;
    files = assignFiles(listed.files, config);
    result.files = files.length;
    for (const entry of Object.keys(config.platforms)) {
      result.entries[entry] = files.filter((f) => f.entries.includes(entry)).length;
    }
    // The catalog is beside the config: the shared one, or the repo's own.
    const configDir = shared
      ? { path: dirname(resolve(shared.shownAs)), shown: dirname(shared.shownAs) }
      : { path: root, shown: input.kind === 'git' ? '.' : input.arg };
    const catalog = loadCatalogNames(configDir.path, configDir.shown);
    if (catalog.warning) diagnostics.push({ level: 'warning', message: catalog.warning });
    counted = await countInstances(root, config, files, listed.files, catalog.names, deps.openAdapter, catalog.byEntry, catalog.missing === true);
    result.instances = Object.fromEntries(Object.entries(counted.bySource).map(([entry, bySource]) => [entry, pickSources(bySource)]));
    // In config order, as instances are.
    const components = componentCounts(counted.instances);
    result.components = Object.fromEntries(Object.keys(result.instances).flatMap((entry) => (components[entry] ? [[entry, components[entry]]] : [])));
    result.byCase = counted.byCase;
    // Recovered and guessed instances are counted among those the results list: design system and unresolved ones.
    result.notCounted = listedProblems(counted.notCounted, counted.instances.filter((i) => LISTED_SOURCES.includes(i.source)));
    const versions = readVersions(root, config, files.map((f) => f.file), listed.files);
    result.versions = versions.versions;
    // The tokens files are beside the config too, like the catalog.
    tokens = repoTokens(root, config, files, configDir.path, configDir.shown);
    result.tokenCoverage = tokens.coverage;
    // An installed extension adds to what was found.
    added = run?.repo
      ? await run.repo({
          name,
          root,
          configDir,
          config,
          pathInRepo: result.pathInRepo,
          allFiles: listed.files,
          files,
          instances: counted.instances,
          bySource: counted.bySource,
          catalog: { components: catalog.components, names: catalog.names, missing: catalog.missing === true },
          snapshot: result as unknown as Record<string, unknown>,
        })
      : undefined;
    // When an extension gives back every instance, the results list them all, so they're all counted.
    if (added?.instances) result.notCounted = listedProblems(counted.notCounted, counted.instances);
    diagnostics.push(...(added?.diagnostics ?? []));
    diagnostics.push(...versions.diagnostics);
    diagnostics.push(...(added?.instanceDiagnostics ? [...counted.diagnostics, ...added.instanceDiagnostics].sort(byPosition) : counted.diagnostics));
    diagnostics.push(...tokens.diagnostics);
  } catch (error) {
    // An adapter the core can't run would give wrong numbers in every repo, so it stops the scan, as
    // does an extension that tries to change the CLI's numbers.
    if (error instanceof AdapterRefusedError || error instanceof ExtensionChangedError) throw error;
    result.status = 'failed';
    result.error = (error as Error).message;
    result.instances = {};
    result.components = {};
    result.byCase = {};
    result.notCounted = {};
    result.versions = [];
    result.tokenCoverage = undefined;
    tokens = undefined;
    added = undefined;
    diagnostics.push({ level: 'error', message: result.error });
    files = [];
    counted = undefined;
  } finally {
    if (tempDir) await temp.remove(tempDir);
  }
  return { result, files, diagnostics, ...(counted ? { counted } : {}), ...(hint ? { hint } : {}), ...(tokens ? { tokens } : {}), ...(added ? { added } : {}) };
}

/**
 * The lines under a repo's line: each counting entry's instances by source, then one line each for
 * files with syntax errors and files that couldn't be read, rather than one per file.
 */
/** The sources free results list, in their order. */
/** Each entry's counts of what couldn't be counted, with recovered and guessed instances counted among `instances`. */
function listedProblems(notCounted: Record<string, NotCounted>, instances: readonly Instance[]): Record<string, NotCounted> {
  return Object.fromEntries(
    Object.entries(notCounted).map(([entry, counts]) => [
      entry,
      {
        ...counts,
        recoveredInstances: instances.filter((i) => i.entry === entry && i.recovered).length,
        guessedInstances: instances.filter((i) => i.entry === entry && i.guessed).length,
      },
    ]),
  );
}

function pickSources(bySource: Partial<Record<Source, number>>): Partial<Record<Source, number>> {
  return Object.fromEntries(Object.entries(bySource).filter(([source]) => LISTED_SOURCES.includes(source as Source)));
}

/** Uses of each design system component, by entry, most used first, then by name. */
function componentCounts(instances: readonly Instance[]): Record<string, Record<string, number>> {
  const byEntry = new Map<string, Map<string, number>>();
  for (const i of instances) {
    if (i.source !== 'ds' || !i.component) continue;
    const counts = byEntry.get(i.entry) ?? new Map<string, number>();
    byEntry.set(i.entry, counts.set(i.component, (counts.get(i.component) ?? 0) + 1));
  }
  return Object.fromEntries(
    [...byEntry].map(([entry, counts]) => [entry, Object.fromEntries([...counts].sort(([a, x], [b, y]) => y - x || a.localeCompare(b, 'en')))]),
  );
}

function countLines(result: Snapshot, counted: Counted | undefined, added: RepoAdded | undefined): string[] {
  const lines: string[] = [];
  for (const [entry, bySource] of Object.entries(result.instances)) {
    const total = Object.values(bySource).reduce((sum, n) => sum + (n ?? 0), 0);
    const parts = SOURCE_ORDER.filter((s) => bySource[s]).map((s) => `${bySource[s]} ${s}`);
    const notCounted = result.notCounted[entry];
    if (notCounted?.recoveredInstances) parts.push(`${notCounted.recoveredInstances} recovered`);
    if (notCounted?.guessedInstances) parts.push(`${notCounted.guessedInstances} guessed`);
    const errors = notCounted?.syntaxErrorFiles ?? 0;
    const markup = notCounted?.markupProblemFiles ?? 0;
    const files = [
      errors > 0 ? `${errors} file${errors === 1 ? '' : 's'} with syntax errors` : '',
      markup > 0 ? `${markup} file${markup === 1 ? '' : 's'} with markup problems` : '',
    ];
    const inside = [parts.join(', '), ...files].filter(Boolean).join('; ');
    lines.push(`${entry}: ${total} instance${total === 1 ? '' : 's'}${inside ? ` (${inside})` : ''}${added?.entryText?.[entry] ?? ''}`);
    const written = result.byCase[entry];
    if (written && written.pascal > 0 && written.kebab > 0) {
      lines.push(`${entry}: tags are written both ways (${written.pascal} PascalCase, ${written.kebab} kebab-case).`);
    }
  }
  lines.push(...(added?.lines ?? []));
  if (!counted) return lines;
  const vue = counted.unmatchedTags.vue ?? [];
  if (vue.length > 0) {
    const are = vue.length === 1 ? "tag isn't" : "tags aren't";
    lines.push(`${vue.length} Vue component ${are} imported or registered (${vue.join(', ')}); see ${DIAGNOSTICS_FILE}.`);
  }
  const angular = counted.unmatchedTags.angular ?? [];
  if (angular.length > 0) {
    const match = angular.length === 1 ? "tag doesn't" : "tags don't";
    lines.push(`${angular.length} Angular ${match} match a component (${angular.join(', ')}); see ${DIAGNOSTICS_FILE}.`);
  }
  const prefixed = counted.unmatchedTags['web-components'] ?? [];
  if (prefixed.length > 0) {
    const are = prefixed.length === 1 ? "tag starts with the design system's prefix but isn't" : "tags start with the design system's prefix but aren't";
    lines.push(`${prefixed.length} web component ${are} in its manifest (${prefixed.join(', ')}); see ${DIAGNOSTICS_FILE}.`);
  }
  const { syntaxErrorFiles: errors, unreadableFiles: unreadable, parsedFiles: parsed } = counted;
  if (errors > 0) {
    lines.push(`${errors} file${errors === 1 ? ' has' : 's have'} syntax errors; see ${DIAGNOSTICS_FILE}.`);
    if (errors * 4 >= parsed) lines.push("The repo may use syntax the parser doesn't support, such as Flow.");
  }
  const markup = counted.markupProblemFiles;
  if (markup > 0) lines.push(`${markup} file${markup === 1 ? ' has' : 's have'} markup problems that may be misread; see ${DIAGNOSTICS_FILE}.`);
  if (unreadable > 0) lines.push(`${unreadable} file${unreadable === 1 ? '' : 's'} couldn't be read; see ${DIAGNOSTICS_FILE}.`);
  return lines;
}

/**
 * Writes a repo's results, replacing its earlier ones. Returns an error message instead of
 * deleting a folder that isn't a results folder.
 */
async function writeResults(
  dir: string,
  result: Snapshot,
  files: AssignedFile[],
  diagnostics: Diagnostic[],
  instances: readonly Instance[],
  values: StyleValue[],
): Promise<string | undefined> {
  if (existsSync(dir)) {
    const isResults = existsSync(join(dir, SNAPSHOT_FILE)) || existsSync(join(dir, OLD_REPO_FILE)) || (await readdir(dir)).length === 0;
    if (!isResults) {
      return `${dir} already exists and doesn't hold scan results, so it was left alone. Choose another --out.`;
    }
    await rm(dir, { recursive: true, force: true });
  }
  await mkdir(dir, { recursive: true });
  await writeFile(join(dir, SNAPSHOT_FILE), formatJson(result));
  await writeFile(join(dir, FILES_FILE), files.map((f) => `${JSON.stringify(f)}\n`).join(''));
  await writeFile(join(dir, DIAGNOSTICS_FILE), diagnostics.map((d) => `${JSON.stringify(d)}\n`).join(''));
  // Each line carries the repo and commit, so lines from several repos can be combined.
  const lines = instances.map((i) => `${JSON.stringify({ ...i, repo: result.name, commit: result.commit })}\n`);
  await writeFile(join(dir, INSTANCES_FILE), lines.join(''));
  // Hardcoded and unresolved style values, for token coverage, with the repo and commit too.
  await writeFile(join(dir, VALUES_FILE), values.map((v) => `${JSON.stringify({ ...v, repo: result.name, commit: result.commit })}\n`).join(''));
  return undefined;
}

/** Folder-safe names, with -2, -3 for repeats. Case is ignored, as on macOS and Windows. */
export function uniqueNames(raw: string[]): string[] {
  // The report command keeps its reports in this folder beside the repos' folders.
  const taken = new Set<string>([REPORTS_DIR]);
  return raw.map((name) => {
    const base = name.replace(/[^A-Za-z0-9._-]+/g, '-').replace(/^[.-]+/, '') || 'repo';
    let candidate = base;
    for (let n = 2; taken.has(candidate.toLowerCase()); n++) candidate = `${base}-${n}`;
    taken.add(candidate.toLowerCase());
    return candidate;
  });
}
