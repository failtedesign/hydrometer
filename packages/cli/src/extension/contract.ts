/**
 * The extension contract: what an extension package gives the CLI, and the points it adds to.
 * Its version is in packages/contract/contract.json, apart from the adapter contract's, since the two
 * change for different reasons. See docs/extensions.md.
 *
 * An extension can't change the free numbers: what it returns is added beside them, and a field that
 * would replace one of the CLI's own is refused.
 */
import type { Diagnostic, Instance, Source } from 'ds-scanner-contract';
import type { CatalogComponent, CatalogNames } from '../catalog/load.js';
import type { InitOptions } from '../commands/init.js';
import type { Snapshot } from '../commands/scan.js';
import type { Catalog, CatalogDraft, CatalogSource } from '../catalog/draft.js';
import type { Io } from '../io.js';
import type { RepoAnalysis } from '../init/detect.js';
import type { ScanConfig } from '../config/config.js';
import type { Cell } from '../report/html.js';
import type { InstanceLine, RepoData, Results } from '../report/load.js';
import type { ReportBrand } from '../report/theme.js';
import type { AssignedFile } from '../scan/files.js';
import type { Api } from './api.js';

/** The extension contract version this CLI implements; a test checks it against packages/contract/contract.json. */
export const EXTENSION_CONTRACT_VERSION = '1.0.0';

/** The commands an extension can add flags to. */
export type ExtensionCommand = 'init' | 'scan' | 'report';

/** A flag an extension adds to a command, such as `--colors <file>`. */
export interface ExtensionFlag {
  /** With its dashes, such as `--colors`. */
  name: string;
  /** What the value is called in the help, such as `file`. Left out for a flag without a value. */
  value?: string;
  /** One line for the command's help. */
  help: string;
  /** What a usage error says when the value is missing, instead of `--flag needs a value.` */
  needs?: string;
}

/** The values of an extension's flags, by flag name without its dashes: a string, or true for a flag without a value. */
export type FlagValues = Record<string, string | true>;

/** What an extension package's default export returns, given the CLI's helpers. */
export interface Extension {
  /** The extension's package name, for messages. */
  name: string;
  /** The extension contract version it was written for, such as `1.0.0`. */
  extensionContract: string;
  /** Flags it adds, by command. */
  flags?: Partial<Record<ExtensionCommand, ExtensionFlag[]>>;
  /** What it adds to `scan`. */
  scan?: ScanHooks;
  /** What it adds to `report`. */
  report?: ReportHooks;
  /** What it adds to `init`. */
  init?: InitHooks;
}

/** What an extension adds to `init`. */
export interface InitHooks {
  /** After init's options are read, before anything else. A UsageError stops the run, as a bad flag does. */
  begin(start: InitStart): InitRun | Promise<InitRun>;
}

export interface InitStart {
  flags: FlagValues;
  options: InitOptions;
  /** The folder being set up. */
  root: string;
  io: Io;
}

/** One run's additions to init. */
export interface InitRun {
  /** Instead of init's own run, for a flag of the extension's that runs something else. Returns the exit code. */
  instead?(): Promise<number>;
  /** After init works out the config to write, before the catalog: notes under **Check:**. */
  planned?(step: { analysis: RepoAnalysis; dsNames: readonly string[] }): Promise<{ notes?: string[] }>;
  /** After a catalog is drafted, or when an existing one is updated, before it is written. */
  catalog?(step: CatalogStep): Promise<CatalogAdded>;
  /** How many things in an existing catalog the extension still has to ask about, so `--catalog-only` updates it. */
  todo?(catalog: Catalog): number;
  /** After the design system packages are read, whether the catalog was drafted or kept. */
  packagesRead?(step: PackagesRead): Promise<PackagesAdded>;
  /** After the config is written. Its lines are printed after the catalog's. */
  configWritten?(step: { root: string; config: ScanConfig }): Promise<{ notes?: string[]; lines?: string[] }>;
  /** Files of the extension's own to write in the folder being set up, after the catalog, such as its config file. */
  files?(): { name: string; text: string }[];
}

export interface CatalogStep {
  root: string;
  config: ScanConfig;
  sources: readonly CatalogSource[];
  draft: CatalogDraft;
  /** The catalog to be written: the draft's, or the one already in the repo. */
  catalog: Catalog;
  /** The command to run again, for notes. */
  rerun: string;
}

export interface CatalogAdded {
  notes?: string[];
  /** Printed after the line saying the catalog was drafted. */
  line?: string;
  /** Something is still to be decided, so `--catalog-only` exits 1. */
  pending?: boolean;
  /**
   * When an existing catalog is updated: the sentence saying what was done, given what init added
   * itself, if anything, and the scan command to run next. Undefined when nothing was done.
   */
  sentence?(added: string | undefined, scan: string): string | undefined;
}

export interface PackagesRead {
  root: string;
  sources: readonly CatalogSource[];
  read: CatalogDraft;
  /** The catalog already in the repo, when init keeps it, if it can be read. */
  kept?: Catalog;
  keptCatalog: boolean;
}

export interface PackagesAdded {
  notes?: string[];
  /** Files to write in the folder being set up, after the catalog. */
  files?: { name: string; text: string }[];
  /** Printed after what init says about the catalog. */
  lines?: string[];
}

/** What an extension adds to `report`. */
export interface ReportHooks {
  /** Before the results are read or anything is written. A UsageError stops the run, as a bad flag does. */
  begin(start: ReportStart): ReportRun | Promise<ReportRun>;
}

export interface ReportStart {
  flags: FlagValues;
  /** Where the reports go, and how that folder is shown in messages. */
  reportsDir: string;
  shown: string;
}

/** One run's additions to the reports. */
export interface ReportRun {
  /** A brand for every page, instead of the default look. */
  brand?: ReportBrand;
  /** What it adds to the report of the whole scan. */
  scanPage?(results: Results): PageAdded;
  /** What it adds to a repo's own report. */
  repoPage?(repo: RepoData): PageAdded;
  /** Notes on an instance in the list of every instance, after the CLI's own, such as `default: size`. */
  instanceNotes?(instance: InstanceLine): string[];
  /** Rows added to each repo's facts, after its instances. */
  repoFacts?(snapshot: Snapshot): [label: string, html: string][];
  /** After the reports are written. Returns lines printed after the list of reports. */
  written?(written: ReportsWritten): { lines?: string[] } | Promise<{ lines?: string[] }>;
}

/** What an extension adds to a page. Its HTML must be escaped already. */
export interface PageAdded {
  /** Key findings, before the CLI's. */
  findings?: string[];
  /** Sections after the first, with their entries in the contents. */
  sections?: { id: string; title: string; html: string }[];
  /** For the scan's summary: its introduction instead of the CLI's, stats at positions, and columns in its table. */
  summary?: { intro?: string; stats?: { at: number; html: string }[]; columns?: { at: number; head: string; numeric?: boolean; cells: Cell[] }[] };
}

export interface ReportsWritten {
  results: Results;
  /** Each report written, with its repo's snapshot for a repo's own report. */
  files: { file: string; html: string; repo?: Snapshot }[];
  reportsDir: string;
  shown: string;
  /** When the reports were written, as an ISO time. */
  writtenAt: string;
}

/** What an extension adds to `scan`: it's told when a scan starts, and gives a run that sees each repo and the summary. */
export interface ScanHooks {
  /** Whether a scan may take several repos. Without it, the CLI scans one repo at a time. */
  severalRepos?: boolean;
  /** Before any repo is scanned. A UsageError stops the scan, as a bad flag does. */
  begin(start: ScanStart): ScanStarted | Promise<ScanStarted>;
}

export interface ScanStart {
  /** The extension's flags, as given. */
  flags: FlagValues;
  /** Each repo's name, as its results folder is named, in order. */
  repos: readonly string[];
}

export interface ScanStarted {
  /** Lines to print before the repos are scanned, such as a warning about a flag's file. */
  lines?: string[];
  run: ScanRun;
}

/** One scan's hooks. */
export interface ScanRun {
  /** After a repo is counted. Not called for a repo that failed. */
  repo?(repo: RepoScan): RepoAdded | Promise<RepoAdded>;
  /** For a repo that failed: fields added to its snapshot.json, under the same rule. */
  repoFailed?(name: string): Record<string, unknown> | undefined;
  /** After every repo, before summary.json is written. */
  summary?(summary: SummaryScan): SummaryAdded | Promise<SummaryAdded>;
}

/** What a repo's scan found, for an extension to add to. Everything is the CLI's own, so it's read only. */
export interface RepoScan {
  name: string;
  /** The repo's folder, or its clone. */
  root: string;
  /** The folder the config is in, where files beside it are read from, and how it's shown in messages. */
  configDir: { path: string; shown: string };
  config: ScanConfig;
  /** The scanned folder's path in its git repo, `""` at its root, or null outside a git repo. */
  pathInRepo: string | null;
  /** Every file in the repo, relative to its root. */
  allFiles: readonly string[];
  /** The files the config's entries cover. */
  files: readonly AssignedFile[];
  /**
   * Every instance found, of every source, sorted by file, line and column. The CLI's results list
   * only the design system and unresolved ones; an extension may give them all back, in `RepoAdded`.
   */
  instances: readonly Instance[];
  /** Instances by source for each entry whose adapter counts, every source included. */
  bySource: Readonly<Record<string, Partial<Record<Source, number>>>>;
  /** The catalog beside the config: its components, and the names it gives each entry. */
  catalog: { components: readonly CatalogComponent[]; names: CatalogNames; missing: boolean };
  /** The repo's snapshot so far, with the CLI's own fields. */
  snapshot: Readonly<Record<string, unknown>>;
}

/** What an extension adds to a repo. Each part is optional. */
export interface RepoAdded {
  /** Every instance in `RepoScan`, in the same order, each the CLI's own with fields added. Written to instances.jsonl instead of the CLI's list. */
  instances?: Instance[];
  /** Fields added to snapshot.json. A field the CLI already has may only gain fields, never change a value. */
  fields?: Record<string, unknown>;
  /** Diagnostics before the counting's, such as warnings about the extension's own files. */
  diagnostics?: Diagnostic[];
  /** Diagnostics about instances, sorted in with the counting's by file, line and column. */
  instanceDiagnostics?: Diagnostic[];
  /** Added to the end of the repo's line in the terminal, such as `, 12 colors`. */
  repoText?: string;
  /** Added to the end of an entry's line, by entry. */
  entryText?: Record<string, string>;
  /** Lines after the entries' lines. */
  lines?: string[];
  /** Lines after the counting's own lines. */
  afterLines?: string[];
}

/** Every repo's snapshot, for the summary across them. */
export interface SummaryScan {
  /** Each repo's snapshot, failed ones too, with what the extension added. */
  snapshots: readonly Readonly<Record<string, unknown>>[];
  failed: number;
}

export interface SummaryAdded {
  /** Fields added to summary.json, under the same rule as a repo's. */
  fields?: Record<string, unknown>;
  /** Lines printed after the repos, before the closing line. */
  lines?: string[];
}

/** An extension package's default export. */
export type ExtensionFactory = (api: Api) => Extension;
