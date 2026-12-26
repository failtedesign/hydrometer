// The adapter contract, for adapters that run in process. The JSON Schemas in schema/v1 define the
// same events for adapters in any language; these types mirror them, and the tests check the two agree.
// The contract version is in contract.json.

// ---------------------------------------------------------------------------------------------
// Events

/** Where a component comes from. See schema/v1/instance.json for each value. */
export type Source = 'ds' | 'local' | 'third-party' | 'unresolved';

/** How an instance is written. */
export type Syntax = 'jsx' | 'createElement' | 'h' | 'template' | 'html' | 'input';

/** A prop's value: a literal, or `{ expression: true }` for anything else. */
export type PropValue = string | number | boolean | null | { expression: true };

/** Props by name. The key `...` is `true` when the instance has a spread. */
export type Props = Record<string, PropValue>;

interface InstanceFields {
  entry: string;
  adapter: string;
  platform: string;
  /** Relative to the repo root, with forward slashes. */
  file: string;
  /** 1-based. */
  line: number;
  /** 1-based. */
  column: number;
  syntax: Syntax;
  props: Props;
  alias?: string;
  parent?: string;
  /** For an `input` instance: the element its class is bound on, and the input. Since 1.10.0. */
  passedTo?: { component: string; input: string };
  /** Repo files the import passed through, in order. */
  via?: string[];
  /** For a third-party component, the package it comes from; left out when it isn't known. */
  package?: string;
  wraps?: string;
  /** The third-party package the component is built on: for a local component whose root element is a third-party component, found by the adapter. */
  builtOn?: string;
  filePlatform?: 'ios' | 'android' | 'native' | 'web';
  registered?: 'global' | 'components-option';
  case?: 'kebab' | 'pascal';
  /** Angular: matched only by the naming convention, not by a selector, so it may be wrong. */
  guessed?: true;
  recovered?: true;
}

/** One use of a component in a file. */
export type Instance = InstanceFields &
  ({ source: 'unresolved'; component: null } | { source: Exclude<Source, 'unresolved'>; component: string });

/** A line of instances.jsonl: an instance with the repo and commit the core adds. */
export type InstancesLine = Instance & { repo: string; commit: string | null };

/** A design system component's props, defaults and deprecations. */
export interface Definition {
  component: string;
  package: string;
  props: DefinitionProp[];
}

export interface DefinitionProp {
  name: string;
  /** The default value, when it is a literal. */
  default?: string | number | boolean | null;
  /** The deprecation message; empty when deprecated without one. */
  deprecated?: string;
}

/** Something worth knowing about a scan. */
export interface Diagnostic {
  level: 'error' | 'warning';
  message: string;
  file?: string;
  line?: number;
  column?: number;
  entry?: string;
  adapter?: string;
}

// ---------------------------------------------------------------------------------------------
// Adapters

/** A value that survives JSON, so facts can cross worker threads and processes. */
export type JsonValue = string | number | boolean | null | JsonValue[] | { [key: string]: JsonValue };

/** A file the adapter is given. */
export interface AdapterFile {
  /** Relative to the repo root, with forward slashes: the `file` of the instances found in it. */
  path: string;
  /** For reading the file. */
  absolutePath: string;
}

/** The config entry the files belong to. */
export interface EntryContext {
  /** The absolute path of the repo root. */
  root: string;
  /** The entry's name under `platforms`. */
  entry: string;
  adapter: string;
  platform: string;
  /** The design system packages in the entry's `packages`. */
  packages: readonly string[];
  /** The entry's config, for adapter-specific keys such as `globalComponents`. */
  options: Readonly<Record<string, unknown>>;
  /**
   * The names the catalog, `ds-components.json`, gives the entry's design system components, such as
   * Angular's `ftng-card`. Empty or absent when there's no catalog.
   */
  catalogNames?: readonly string[];
  /**
   * The catalog's components for the entry: the name instances go by, the canonical name, and the
   * class from the catalog's `classes`, when it gives one, such as Angular's
   * `{ name: 'ftng-close-icon', canonical: 'CloseIcon', class: 'FtngCloseIconComponent' }`. Empty or
   * absent when there's no catalog. Added in contract 1.10.0.
   */
  catalogComponents?: readonly CatalogComponentInfo[];
  /**
   * The design system tags of the config's web component entries, from their manifests and the
   * catalog, such as `failte-badge`. Adapters for frameworks whose templates can hold custom
   * elements, such as Vue and Angular, leave these tags to the Web Components adapter, as Vue's
   * `isCustomElement` and Angular's `CUSTOM_ELEMENTS_SCHEMA` tell the frameworks to. Empty or
   * absent when there are none.
   */
  customElements?: readonly string[];
}

/** One of the catalog's components, as an entry sees it. */
export interface CatalogComponentInfo {
  name: string;
  canonical: string;
  class?: string;
}

/** A fact one file's `collect` gave, with the file it came from. */
export interface CollectedFact {
  file: string;
  fact: JsonValue;
}

export interface ScanContext extends EntryContext {
  /** Every file's facts, sorted by file, the same whatever order files are scanned in. */
  facts: readonly CollectedFact[];
  resolver: Resolver;
}

/** What scanning one file found. */
export interface FileResult {
  instances: Instance[];
  diagnostics: Diagnostic[];
}

/**
 * An adapter that runs in process. The core calls `collect` on every file of an entry, then
 * `scanFile` on each file with every file's facts. Neither may depend on the order files come in,
 * or on state kept between calls, so the core can spread files across worker threads.
 */
export interface Adapter {
  name: string;
  /** The contract version the adapter was written for, such as `1.0.0`. */
  contractVersion: string;
  /** The extensions of the files the adapter reads, such as `.tsx`. */
  extensions: readonly string[];
  /** Reads a file for facts other files need, such as Vue global registrations. */
  collect?(file: AdapterFile, context: EntryContext): JsonValue[] | Promise<JsonValue[]>;
  /** Reads one file for instances. */
  scanFile(file: AdapterFile, context: ScanContext): FileResult | Promise<FileResult>;
  /**
   * Reads a design system package's component definitions: their props, defaults and deprecations.
   * `init` calls it for each package of an entry the adapter counts, and writes what it returns to
   * `ds-definitions.json`, which scans read. Added in contract 1.1.0.
   */
  definitions?(request: DefinitionRequest): Definition[] | Promise<Definition[]>;
}

/** The components of one design system package, for `definitions`. */
export interface DefinitionRequest {
  /** The package's name, which each definition's `package` repeats. */
  package: string;
  /** Each component and where it's declared. Subcomponents, such as `Modal.Header`, are listed on their own. */
  components: ComponentToRead[];
}

/** One component of a package, as `init` found it among the package's exports. */
export interface ComponentToRead {
  /** Named as instances name it: `Button`, `Modal.Header`, `ftng-button`, `failte-card`. */
  component: string;
  /**
   * The absolute path of the file that declares it: TypeScript or JavaScript source, a `.d.ts`
   * file, a `.vue` file, or for a web component, its Custom Elements Manifest.
   */
  file: string;
  /**
   * The name it's declared under in `file`: a function, class or variable name, `default` for a
   * default export such as a `.vue` file's, or for a web component, its tag.
   */
  declaration: string;
}

// ---------------------------------------------------------------------------------------------
// Resolver

/** Where an import leads: a repo file, or a package and subpath (`''` for its root, `button` for `pkg/button`). */
export type ResolvedImport = { kind: 'file'; file: string } | { kind: 'package'; package: string; subpath: string };

/**
 * Where an exported name is declared, after following re-exports: in a repo file, or in a package.
 * `name` is the name there (`Card` for `export { Card as FailteCard }`). A default export is named
 * by what it declares (`Card` for `export default function Card`), and `default` only when it is
 * anonymous or in a package. `via` lists the repo files that re-export it, in order, starting with the file asked about;
 * it is empty when that file declares the name itself. It becomes the instance's `via`.
 */
export type ResolvedExport =
  | { kind: 'file'; file: string; name: string; via: string[] }
  | { kind: 'package'; package: string; subpath: string; name: string; via: string[] };

/**
 * The core's answers about other files. Files are relative to the repo root. `node_modules` is
 * never read, and the entry's own packages always resolve as packages.
 */
export interface Resolver {
  /** Resolves `specifier` as imported from `fromFile`, following tsconfig and jsconfig paths. Undefined when it can't be found. */
  resolveImport(fromFile: string, specifier: string): Promise<ResolvedImport | undefined>;
  /** Follows `name` exported from `file` through re-exports to where it is declared. Undefined when the file doesn't export it. */
  resolveExport(file: string, name: string): Promise<ResolvedExport | undefined>;
}

// ---------------------------------------------------------------------------------------------
// The out-of-process protocol
//
// An adapter in a separate process reads these messages from stdin and writes them to stdout, one
// JSON object per line. schema/v1/message-*.json define each one, and message.json any of them.
// The order: the adapter sends `hello`; the core sends `request`, then a `collect` call for every
// file (when `hello` said `collect: true`), then `facts`, then a `scanFile` call for every file,
// then `done`. Each call is answered before the next is sent. While it handles `scanFile`, the
// adapter may send `resolve` calls, which the core answers with `resolved`.

/** A file in a call, as `AdapterFile`. */
export type MessageFile = AdapterFile;

/** Adapter to core, first. */
export interface HelloMessage {
  type: 'hello';
  name: string;
  /** The adapter's own version. */
  version: string;
  contractVersion: string;
  platform: string;
  extensions: string[];
  /** Whether it has a `collect` pass. */
  collect?: boolean;
}

/** Core to adapter, after `hello`: the entry the calls that follow belong to. */
export interface RequestMessage {
  type: 'request';
  /** The core's contract version. */
  contractVersion: string;
  context: EntryContext;
}

/** Core to adapter: read a file for facts. */
export interface CollectMessage {
  type: 'collect';
  id: number;
  file: MessageFile;
}

/** Adapter to core: the reply to `collect`. */
export interface CollectedMessage {
  type: 'collected';
  id: number;
  facts: JsonValue[];
}

/** Core to adapter, once, before the first `scanFile`: every file's facts, sorted by file. */
export interface FactsMessage {
  type: 'facts';
  facts: CollectedFact[];
}

/** Core to adapter: read a file for instances. */
export interface ScanFileMessage {
  type: 'scanFile';
  id: number;
  file: MessageFile;
}

/** Adapter to core: the reply to `scanFile`. */
export interface ScannedMessage {
  type: 'scanned';
  id: number;
  instances: Instance[];
  diagnostics: Diagnostic[];
}

/** Adapter to core, while it handles `scanFile`: a question for the resolver. */
export type ResolveMessage =
  | { type: 'resolve'; id: number; call: 'import'; fromFile: string; specifier: string }
  | { type: 'resolve'; id: number; call: 'export'; file: string; name: string };

/** Core to adapter: the reply to `resolve`; null where the resolver gives undefined. */
export interface ResolvedMessage {
  type: 'resolved';
  id: number;
  result: ResolvedImport | ResolvedExport | null;
}

/** Adapter to core: a call failed (with its `id`), or the adapter can't go on (without one). */
export interface ErrorMessage {
  type: 'error';
  id?: number;
  message: string;
}

/** Core to adapter, last: no more calls. The adapter exits with code 0. */
export interface DoneMessage {
  type: 'done';
}

/** What an adapter sends. */
export type AdapterMessage = HelloMessage | CollectedMessage | ScannedMessage | ResolveMessage | ErrorMessage;

/** What the core sends. */
export type CoreMessage = RequestMessage | CollectMessage | FactsMessage | ScanFileMessage | ResolvedMessage | DoneMessage;
