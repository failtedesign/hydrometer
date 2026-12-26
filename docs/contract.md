# Write an adapter against the contract

An adapter reads one platform's code and reports what it finds: each component use as an `instance`, each design system component's props as a `definition`, and anything worth knowing as a `diagnostic`. The contract defines those events as JSON Schemas, so an adapter can be written in any language, and checked, without reading the core's code. Adapters that run in process get TypeScript types for the calls the core makes; adapters in a separate process get the same calls as JSON lines, through [the out-of-process protocol](#the-out-of-process-protocol).

The contract lives in [`packages/contract`](../packages/contract). This page is for adapter authors, and for anyone reading `instances.jsonl` or `diagnostics.jsonl`. It covers:

- [Before you start](#before-you-start)
- [Quick start](#quick-start)
- [The schemas](#the-schemas)
- [Instance](#instance)
- [A line of `instances.jsonl`](#a-line-of-instancesjsonl)
- [Definition](#definition)
- [Diagnostic](#diagnostic)
- [How the core runs an adapter](#how-the-core-runs-an-adapter)
- [The resolver](#the-resolver)
- [The out-of-process protocol](#the-out-of-process-protocol)
- [Conformance](#conformance)
- [Versions](#versions)
- [Examples](#examples)
- [Troubleshooting](#troubleshooting)

## Before you start

- **Read the code, never run it.** Adapters build what they report from the files' text. The built-in JavaScript adapters use the shared parser described in [How Hydrometer reads JavaScript and TypeScript](parsing.md).
- **Know the config.** An adapter works on one config entry under `platforms` at a time, with that entry's `packages` and options. See [Every config key](config.md#every-config-key).
- **A JSON Schema validator** for checking your events, such as Ajv for JavaScript. The schemas use JSON Schema 2020-12.

> **Status:** The contract is in place, and all five built-in adapters use it. The core checks every adapter's contract version, and can run an adapter in a separate process over [the out-of-process protocol](#the-out-of-process-protocol); `hydrometer adapter-host` serves the built-in adapters that way. A config can't yet name an adapter that isn't built in; that's planned. See [List and check adapters](adapters.md).

## Quick start

1. Open the instance schema, [`packages/contract/schema/v1/instance.json`](../packages/contract/schema/v1/instance.json). Every field has a description.
2. Write one instance by hand for a component use in your platform. This is `<Button variant="solid">` on line 19 of `samples/apps/web-react/src/App.tsx`, as the React adapter will report it:

   ```json
   {"component":"Button","entry":"react","adapter":"react","platform":"react","source":"ds","file":"apps/web-react/src/App.tsx","line":19,"column":9,"syntax":"jsx","props":{"variant":"solid"}}
   ```

3. Check it against the schema. With Ajv:

   ```js
   import { Ajv2020 } from 'ajv/dist/2020.js';
   const ajv = new Ajv2020({ allowUnionTypes: true });
   const validate = ajv.compile(instanceSchema);
   validate(instance) || console.log(validate.errors);
   ```

4. For an adapter that runs in process, implement the `Adapter` type from [`packages/contract/index.d.ts`](../packages/contract/index.d.ts). See [How the core runs an adapter](#how-the-core-runs-an-adapter). For one in a separate process, in any language, read and write the messages in [The out-of-process protocol](#the-out-of-process-protocol), and compare yours with `hydrometer adapter-host`.

## The schemas

| Schema | What it describes | `$id` |
| --- | --- | --- |
| `instance.json` | One component use, as an adapter reports it. | `https://hydrometer-ds.com/schemas/contract/v1/instance.json` |
| `instances-line.json` | A line of `instances.jsonl`: an instance with `repo` and `commit`. | `…/contract/v1/instances-line.json` |
| `definition.json` | A design system component's props, defaults and deprecations. | `…/contract/v1/definition.json` |
| `diagnostic.json` | A line of `diagnostics.jsonl`. | `…/contract/v1/diagnostic.json` |
| `snapshot.json` | A repo's `snapshot.json`: what one scan found in it. | `…/contract/v1/snapshot.json` |
| `summary.json` | A scan's `summary.json`. Also holds the definitions `snapshot.json` shares with it. | `…/contract/v1/summary.json` |
| `token-coverage.json` | The token coverage definitions `snapshot.json` and `summary.json` share. | `…/contract/v1/token-coverage.json` |
| `values-line.json` | A line of `values.jsonl`: a hardcoded or unresolved style value, with its suggested token. | `…/contract/v1/values-line.json` |
| `scan-output.json` | What `scan --json` prints: `summary` and every repo's snapshot in `repos`. | `…/contract/v1/scan-output.json` |
| `message-*.json` | Each message of [the out-of-process protocol](#the-out-of-process-protocol), such as `message-hello.json`. | `…/contract/v1/message-hello.json` |
| `message.json` | Any message of the protocol. | `…/contract/v1/message.json` |

The schemas are published at their `$id` URLs when they change on `main`, next to the config schema. The domain is kept if the product is ever renamed, so the URLs keep working.

All of them reject keys they don't list, so a misspelled field fails validation instead of being dropped.

### Result files

`snapshot.json` and `summary.json` aren't events adapters emit: the core writes them from the events, for reports, dashboards and scripts. They have their own format version, `schemaVersion`, at the top of each file: `1.6` today: `1.1` added `pathInRepo` to `snapshot.json`, `1.2` added `tokenCoverage` to both files and `values.jsonl` beside them, `1.3` added `suggestion.import` to `values.jsonl`, `1.4` added `guessedInstances` to `snapshot.json`, `1.5` added `package` and `builtOn` to `instances.jsonl`, and `1.6` added `components` to `snapshot.json`. Before the public launch, `1.5` and `1.6` were changed in place, as [Breaking changes before the launch](#breaking-changes-before-the-launch) records. A new field raises its minor; a reader written for `1.0` can read any `1.x` by ignoring fields it doesn't know. Every field is described in [the scan guide](scan.md#snapshotjson). A snapshot for a failed repo must have `error`, and one for a repo that didn't fail mustn't.

## Instance

One use of a component in a file. These fields are always present:

| Field | Value |
| --- | --- |
| `component` | The component, named by its export (`Card`, not the local alias `FailteCard`), or its tag (`failte-badge`). Subcomponents in full (`Modal.Header`). `null` when `source` is `unresolved`, and only then. |
| `entry` | The config entry under `platforms` the file belongs to. |
| `adapter` | The adapter that found it, such as `react`. |
| `platform` | The component's platform: `react`, `react-native`, `vue`, `angular` or `web-components`. Usually the entry's, but a web component tag in a React file has `web-components`. |
| `source` | `ds` (a package in the entry's `packages`), `local` (declared in the repo), `third-party` (any other package) or `unresolved` (can't be known without running the code). A platform's own components, such as HTML elements or React Native's `View`, aren't instances. An adapter reports every source; the CLI lists `ds` and `unresolved` instances in its results. |
| `file` | Relative to the repo root, with forward slashes. |
| `line`, `column` | 1-based, at the `<` of a tag or the start of a call. |
| `syntax` | `jsx`, `createElement`, `h` (a Vue render function), `template` (a Vue or Angular template), `html` (an HTML file or a Lit `html` template) or `input` (an Angular component class bound to an input, such as `[leadingIcon]="CloseIcon"`, since `1.10.0`). |
| `props` | The props as written. See below. |

These fields are present only when they apply:

| Field | Value | Example |
| --- | --- | --- |
| `alias` | The name used in the file, when it differs from `component`. | `"DSButton"` for `import { Button as DSButton }` |
| `parent` | For a subcomponent, the component it belongs to. | `"Modal"` for `Modal.Header` |
| `passedTo` | For an `input` instance, the element its class is bound on, as its component name or else its tag, and the input. Since `1.10.0`. | `{ "component": "ftng-button", "input": "leadingIcon" }` for `<ftng-button [leadingIcon]="CloseIcon">` |
| `via` | The repo files the import passed through, in order. | `["apps/web-react/src/ui/index.ts"]` for a barrel |
| `package` | For a `third-party` instance, its package, when it's known. Web component tags have none. Since `1.8.0`. | `"react-select"` |
| `wraps` | For a local component whose root element is a design system component, that component. | `"Button"` for `PrimaryButton` |
| `builtOn` | For a `local` instance whose root element is a third-party package's component, that package. Adapters set it. Since `1.8.0`. | `"framer-motion"` for `Reveal` |
| `filePlatform` | The platform in a React Native file name: `ios`, `android`, `native` or `web`. | `"ios"` in `Profile.ios.tsx` |
| `registered` | How a Vue component was registered when it isn't imported: `global` or `components-option`. | `"global"` |
| `case` | How a Vue template tag is written: `kebab` or `pascal`. | `"kebab"` for `<failte-modal>` |
| `guessed` | `true` when the component was matched only by a naming convention, such as Angular's `FtngCardComponent` for `<ftng-card>`, not by its selector, so the match may be wrong. Since `1.7.0`. See [The naming convention is a guess](angular.md#the-naming-convention-is-a-guess). | `true` |
| `recovered` | `true` when the file has syntax errors, or markup problems the framework accepts but that may be misread, so the instance may be incomplete. See [Files with syntax errors](parsing.md#files-with-syntax-errors). | `true` |

**Props.** Each prop or attribute by name:

| Written as | In `props` |
| --- | --- |
| `variant="solid"`, `size={2}`, `disabled={false}`, `icon={null}` | `"variant": "solid"`, `"size": 2`, `"disabled": false`, `"icon": null` |
| `disabled` (shorthand) | `"disabled": true` |
| `onClick={() => go()}`, or any other expression | `"onClick": {"expression": true}`. The source text is never stored. |
| `{...props}` | `"...": true` |

Children are not props.

## A line of `instances.jsonl`

Each line is an instance with two fields the core adds, so lines from several repos can be combined into one file without losing where each came from:

| Field | Value |
| --- | --- |
| `repo` | The repo's name, as in its results folder. |
| `commit` | The full commit hash that was scanned, or `null` when the repo isn't in git. |

## Definition

A design system component's props, as an adapter's `definitions` call reads them from the package's source, type declarations or Custom Elements Manifest:

```json
{"component":"Alert","package":"@failte/ds-react","props":[{"name":"tone","default":"info"},{"name":"kind","deprecated":"Use tone."}]}
```

| Field | Value |
| --- | --- |
| `component` | Named as in an instance. |
| `package` | The package that exports it. |
| `props` | Each prop's `name`, with its `default` when it is a literal, and `deprecated` with the deprecation message (empty when there is none) when it is deprecated. |

## Diagnostic

A line of `diagnostics.jsonl`. Scans write these today, for example:

```json
{"level":"warning","message":"Not in a git repo, so the commit is unknown."}
```

| Field | Value |
| --- | --- |
| `level` | `error` or `warning`. |
| `message` | A sentence for people. When it's about a place in a file, it starts with `<file>:<line>:<column>: `. |
| `file`, `line`, `column` | Where, when it's about a place in a file. A `line` needs a `file`, and a `column` needs a `line`. |
| `entry`, `adapter` | The config entry and the adapter, when an adapter reported it. |

The messages scans write are listed in [`diagnostics.jsonl`](scan.md#diagnosticsjsonl).

## How the core runs an adapter

An in-process adapter implements `Adapter` from `index.d.ts`:

```ts
interface Adapter {
  name: string;
  contractVersion: string;          // '1.10.0'
  extensions: readonly string[];    // ['.tsx', '.ts', ...]
  collect?(file: AdapterFile, context: EntryContext): JsonValue[] | Promise<JsonValue[]>;
  scanFile(file: AdapterFile, context: ScanContext): FileResult | Promise<FileResult>;
  definitions?(request: DefinitionRequest): Definition[] | Promise<Definition[]>;
}
```

For each config entry, the core:

1. Calls `collect` on every file, if the adapter has it. `collect` returns facts other files need, such as Vue components registered globally in `main.ts`. Facts are plain JSON, so they can cross worker threads and processes.
2. Sorts the facts by file.
3. Calls `scanFile` on each file, one at a time, with every file's facts in `context.facts` and a [resolver](#the-resolver) in `context.resolver`. `scanFile` returns the file's instances and diagnostics.
4. Sorts the instances and diagnostics by file, line and column.

Each file is given as `path` (relative to the repo root, the instances' `file`) and `absolutePath` (for reading it). The context has the repo `root`, the `entry`, `adapter` and `platform`, the entry's `packages`, the entry's config as `options`, `catalogNames`: the names the catalog gives the entry's design system components, such as `ftng-card`, empty when there's no catalog, `catalogComponents`: each of those components' name, canonical name and, when the catalog's `classes` gives one, its class, such as `{ name: 'ftng-close-icon', canonical: 'CloseIcon', class: 'FtngCloseIconComponent' }` (since `1.10.0`), and `customElements`: the design system tags of every web component entry, from their manifests and the catalog. An adapter for a framework whose templates can hold custom elements leaves a tag in `customElements` to the Web Components adapter when it can't match it to a component of its own, as Vue and Angular do.

**Definitions.** `definitions` isn't part of a scan. `init` calls it once for each design system package of an entry the adapter counts, with the components it found among the package's exports:

```ts
interface DefinitionRequest {
  package: string;                  // '@failte/ds-react'
  components: ComponentToRead[];
}
interface ComponentToRead {
  component: string;                // 'Button', 'Modal.Header', 'ftng-button', 'failte-card'
  file: string;                     // absolute path of the declaring file, or of a web component's manifest
  declaration: string;              // its name in that file: 'Button', 'default', or a web component's tag
}
```

It returns a `definition` for each component it could read, and leaves out the rest; `init` notes those under **Check:**. It must not run the package's code. Added in contract 1.1.0, so an adapter without it still works: its packages simply have no definitions.

**One rule:** neither call may depend on the order files come in, or on anything kept between calls. Everything an adapter knows about other files comes from facts and the resolver. That is what lets the core spread files across worker threads without changing any adapter, and the tests check it: a test adapter scanned in all 24 orders of four files gives the same results every time.

## The resolver

The core answers questions about other files, so adapters don't each reimplement module resolution:

| Call | Answers | Example |
| --- | --- | --- |
| `resolveImport(fromFile, specifier)` | Where an import leads: `{kind: "file", file}` in the repo, or `{kind: "package", package, subpath}`. Follows `tsconfig.json` and `jsconfig.json` paths. `undefined` when it can't be found. | `('src/App.tsx', './ui')` gives `{kind: "file", file: "src/ui/index.ts"}` |
| `resolveExport(file, name)` | Where a name a repo file exports is declared, after following re-exports: in a repo file or a package, with the name there and the files passed through as `via`. `undefined` when the file doesn't export it. | `('src/ui/index.ts', 'FailteCard')` gives `{kind: "package", package: "@failte/ds-react", subpath: "", name: "Card", via: ["src/ui/index.ts"]}` |

`subpath` is `""` for a package's root and `button` for `@failte/ds-react/button`. `via` is empty when the file declares the name itself, and becomes the instance's `via`.

How the resolver decides where an import leads:

- **`node_modules` is never read.** A package is known by its import alone, so results are the same whether or not a repo's dependencies are installed.
- **The entry's own `packages` are always packages,** even when their source is in the repo and a path alias or workspace would lead there.
- **A workspace package,** one whose `package.json` is in the repo, leads to its source: its `source` field, then `exports`, `module`, `main` and `types`, then an `index` file in the package or its `src` folder. When none of those is in the repo, it leads to the package's `package.json`, so it still counts as the repo's own.
- **Platform files:** in React Native entries, an import that finds no file also tries `.ios`, `.android`, `.native` and `.web`, in that order, so `./Profile` finds `Profile.ios.tsx`. A plain `Profile.tsx` wins.
- **Path aliases** come from the `tsconfig.json` or `jsconfig.json` nearest the importing file, including what it `extends` within the repo: `paths` first, then `baseUrl`.
- **Default exports** are named by what they declare: `export default function Card()` and `export default Card` give `Card`. Only an anonymous default export, such as `export default () => null`, gives `default`.

## The out-of-process protocol

An adapter in a separate process, written in any language, gets the same calls as one in process, as JSON messages: one object per line, read from stdin and written to stdout. stdout carries nothing else, so logs belong on stderr. Each message has a `type`, and [`message.json`](../packages/contract/schema/v1/message.json) accepts any of them; each has its own schema, `message-<type>.json`.

The core starts one process for each config entry, in the repo's root folder. [How versions are checked](adapters.md#how-versions-are-checked) and what happens when an adapter breaks the protocol are in [List and check adapters](adapters.md#adapters-in-a-separate-process).

| Message | From | Fields | When |
| --- | --- | --- | --- |
| `hello` | adapter | `name`, `version` (its own), `contractVersion`, `platform`, `extensions`, and `collect` when it has a `collect` pass | First, as soon as it starts. The core checks `contractVersion` before it sends anything. |
| `request` | core | `contractVersion` (the core's) and `context`: the entry context an in-process adapter gets as `EntryContext` | Once, before the first call. |
| `collect` | core | `id` and `file` (`path` and `absolutePath`) | For every file, only when `hello` said `collect: true`. |
| `collected` | adapter | `id` and `facts`, plain JSON | The reply to `collect`. |
| `facts` | core | `facts`: `{file, fact}` for every fact, sorted by file | Once, after the last `collected` and before the first `scanFile`, even when there are none. |
| `scanFile` | core | `id` and `file` | For every file. |
| `resolve` | adapter | `id`, and `call: "import"` with `fromFile` and `specifier`, or `call: "export"` with `file` and `name` | While it handles `scanFile`, for each question for [the resolver](#the-resolver). |
| `resolved` | core | `id` and `result`: what the resolver gives, or `null` for undefined | The reply to `resolve`. |
| `scanned` | adapter | `id`, `instances` and `diagnostics` | The reply to `scanFile`. |
| `error` | adapter | `message`, and the `id` of the call it answers | Instead of a reply, when a call fails, as an in-process adapter would throw. Without an `id`, the adapter can't go on. |
| `done` | core | | Last. The adapter exits with code 0. |

The core sends one call at a time and waits for its reply, so the calls, their order and the facts are exactly those an in-process adapter gets. Each side numbers its own calls from 1: the core its `collect` and `scanFile` calls, the adapter its `resolve` calls.

The core checks every message against its schema. An invalid instance or diagnostic in `scanned` isn't counted and becomes an error in `diagnostics.jsonl`; anything else that breaks the protocol fails the repo. So does an adapter that exits before `done`, or doesn't reply within 60 seconds.

A whole session, recorded from the built-in Vue adapter served by `hydrometer adapter-host vue`, reading a `.vue` file that imports `FailteCard` from a barrel:

```text
adapter: {"type":"hello","name":"vue","version":"0.0.0","contractVersion":"1.10.0","platform":"vue","extensions":[".js",".jsx",".mjs",".cjs",".ts",".tsx",".mts",".cts",".vue"],"collect":true}
core:    {"type":"request","contractVersion":"1.10.0","context":{"root":"/repo","entry":"vue","adapter":"vue","platform":"vue","packages":["@failte/ds-vue"],"options":{},"catalogNames":[],"catalogComponents":[],"customElements":[]}}
core:    {"type":"collect","id":1,"file":{"path":"src/App.vue","absolutePath":"/repo/src/App.vue"}}
adapter: {"type":"collected","id":1,"facts":[]}
core:    {"type":"collect","id":2,"file":{"path":"src/ui/index.ts","absolutePath":"/repo/src/ui/index.ts"}}
adapter: {"type":"collected","id":2,"facts":[]}
core:    {"type":"facts","facts":[]}
core:    {"type":"scanFile","id":3,"file":{"path":"src/App.vue","absolutePath":"/repo/src/App.vue"}}
adapter: {"type":"resolve","id":1,"call":"import","fromFile":"src/App.vue","specifier":"./ui"}
core:    {"type":"resolved","id":1,"result":{"kind":"file","file":"src/ui/index.ts"}}
adapter: {"type":"resolve","id":2,"call":"export","file":"src/ui/index.ts","name":"FailteCard"}
core:    {"type":"resolved","id":2,"result":{"kind":"package","package":"@failte/ds-vue","subpath":"","name":"FtCard","via":["src/ui/index.ts"]}}
adapter: {"type":"scanned","id":3,"instances":[{"component":"FtCard","entry":"vue","adapter":"vue","platform":"vue","source":"ds","file":"src/App.vue","line":6,"column":3,"syntax":"template","props":{"title":"Plans"},"alias":"FailteCard","via":["src/ui/index.ts"],"case":"pascal"}],"diagnostics":[]}
core:    {"type":"scanFile","id":4,"file":{"path":"src/ui/index.ts","absolutePath":"/repo/src/ui/index.ts"}}
adapter: {"type":"scanned","id":4,"instances":[],"diagnostics":[]}
core:    {"type":"done"}
```

`definitions` isn't part of the protocol yet: `init` calls it on the built-in adapters only.

The TypeScript types for each message, such as `HelloMessage` and `ScannedMessage`, are in [`index.d.ts`](../packages/contract/index.d.ts), for adapters written in TypeScript that run on their own.

## Conformance

The conformance suite, [`packages/cli/test/conformance.test.ts`](../packages/cli/test/conformance.test.ts), holds each built-in adapter to the contract's promises. For the React, React Native, Vue, Angular and Web Components adapters, it reads the adapter's files in `samples/`, as a scan of the samples would give them, and checks:

- **In and out of process.** The adapter runs in process, then as a separate process served by `hydrometer adapter-host`, over [the out-of-process protocol](#the-out-of-process-protocol). The facts `collect` gives for each file, and the instances and diagnostics `scanFile` gives for each file, must be identical, in the same order, compared as the JSON the protocol carries.
- **File order.** The adapter runs in process again with its files in reverse order. Every file's facts, instances and diagnostics must be the same: an adapter may not depend on the order files come in, or on anything kept between calls. See [One rule](#how-the-core-runs-an-adapter).

Each run gets a fresh resolver, and the same files, context and resolver a scan gives the adapter, through the core's own `runAdapter`.

It runs with the other tests:

```bash
npm test
```

or on its own:

```bash
npx vitest run packages/cli/test/conformance.test.ts
```

```text
 ✓ packages/cli/test/conformance.test.ts (19 tests) 1580ms
```

Every pull request runs it, in [the test workflow](../.github/workflows/test.yml), with the build, the typecheck and the other tests on Node 22 and 24, and the pull request's check fails when it does.

**Reading a difference.** A failure names the adapter, how it was run, the file, and the first fact, instance or diagnostic that differs, with what the in-process run gave and what the other run gave. This one is from an `adapter-host` broken on purpose to drop each file's last instance:

```text
Error: The react adapter in a separate process gave a different instance 14 of 14 for apps/web-react/src/App.tsx:
  expected {"component":"Button","entry":"react","adapter":"react","platform":"react","source":"ds","file":"apps/web-react/src/App.tsx","line":31,"column":137,"syntax":"jsx","props":{}}
  got      (none)
```

- **`in a separate process`** means the adapter, or the protocol code in `packages/cli/src/contract/`, changes something on the way through: a field that doesn't survive JSON, such as `undefined` or a `Map`, or a call that depends on something the protocol doesn't carry.
- **`with its files in reverse order`** means the adapter depends on file order, or keeps state between calls. Move what one file needs from another into a `collect` fact.
- **`different facts from collect`** points at `collect`; `instance` and `diagnostic` point at `scanFile`.

An adapter that isn't built in has no in-process twin to compare with. A check that any adapter's command can run, for adapters in other languages, is planned.

## Versions

The contract version is `contractVersion` in [`packages/contract/contract.json`](../packages/contract/contract.json), currently `1.10.0`, and an adapter states the version it was written for in its own `contractVersion`. The major version is also in each schema's `$id` (`contract/v1/`).

- A new optional field or call is a minor version. Adapters written for an older minor keep working. `1.1.0` added the optional `definitions` call, `1.2.0` the schemas for `snapshot.json`, `summary.json` and `scan --json`, `1.3.0` `pathInRepo` in `snapshot.json`, `1.4.0` the out-of-process protocol, `1.5.0` token coverage: `tokenCoverage` in `snapshot.json` and `summary.json`, and `values-line.json`, `1.6.0` `suggestion.import` in `values-line.json`, for styles in code, `1.7.0` `guessed` on instances and `guessedInstances` in `snapshot.json`, `1.8.0` `package` and `builtOn` on instances, `1.9.0` `components` in `snapshot.json`, and `1.10.0` the `input` syntax and `passedTo` on instances, and `catalogComponents` in the entry context. Before the public launch, `1.8.0` and `1.9.0` were changed in place; see [Breaking changes before the launch](#breaking-changes-before-the-launch).
- Anything that would make a valid event invalid, or a new required call, is a major version, with new schemas under `contract/v2/`. The `v1` schemas stay published.

The core refuses an adapter whose major version differs from its own, or whose version isn't semver, and runs one on a newer minor with a warning. See [How versions are checked](adapters.md#how-versions-are-checked), and `hydrometer adapters` for the versions of the adapters this version runs.

### Breaking changes before the launch

Before the public launch, when no repo outside this one used them yet, these changes were made in place, without a new major version. From the launch on, the rules above apply.

| What | Change |
| --- | --- |
| Instances | `defaultProps`, `deprecatedProps`, `owner` and `ownerSource` are gone. `builtOn` is set by adapters on `local` instances only. |
| `instances.jsonl` | Lists only `ds` and `unresolved` instances. |
| `snapshot.json` | `componentShare`, `breakdown`, `byOwner`, `reach` and `unused` are gone, and `versions` gives each app's installed version without `latest` or drift. `components` is new: each design system component's uses, by entry. In `notCounted`, `recoveredInstances` and `guessedInstances` count only the instances the results list. |
| `summary.json` | `componentShare`, `breakdown`, `byOwner`, `reach`, `unused`, `props`, `versions` and `repos.adopting` are gone. |
| `ds-scanner.config.json` | `designSystem.latestVersions`, `metrics`, and the reserved `ownership`, `repos` and `output` are gone. A config that still has them gets an unknown-key warning, and scans without them. |
| Teams file | `teams.v1.json` is no longer part of this contract or published beside the config schema. |

The schema check that every pull request runs accepts exactly these changes to the published schemas, listed in [`packages/contract/breaking-before-launch.json`](../packages/contract/breaking-before-launch.json), until the changed schemas are published.

## Examples

**A design system component through a barrel.** `samples/apps/web-react/src/pages/Settings.tsx` imports `FailteCard` from `../ui`, which re-exports `Card` from `@failte/ds-react`:

```json
{"component":"Card","entry":"react","adapter":"react","platform":"react","source":"ds","file":"apps/web-react/src/pages/Settings.tsx","line":7,"column":7,"syntax":"jsx","props":{"title":"Notifications"},"alias":"FailteCard","via":["apps/web-react/src/ui/index.ts"]}
```

**A component that can't be known.** `createElement(Comp, null, 'Dynamic content')` in `samples/apps/web-react/src/pages/Dynamic.tsx`, where `Comp` is chosen at runtime:

```json
{"component":null,"entry":"react","adapter":"react","platform":"react","source":"unresolved","file":"apps/web-react/src/pages/Dynamic.tsx","line":7,"column":10,"syntax":"createElement","props":{}}
```

**A Vue render function.** `h(FailteCard)` in `samples/apps/web-vue/src/render/banner.ts` has `"syntax": "h"`.

**A React Native platform file.** `<Button>` in `samples/apps/mobile-rn/src/screens/Profile.ios.tsx` has `"filePlatform": "ios"`.

## Troubleshooting

**`must NOT have unevaluated properties`.** The event has a key the schema doesn't list. Check the spelling against the tables above: the names are camelCase, so `filePlatform`, not `file-platform`.

**`must be null` or `must be string` on `component`.** `component` is `null` exactly when `source` is `unresolved`.

**`must match pattern` on `file` or `via`.** Paths are relative to the repo root with forward slashes: `src/App.tsx`, not `/repo/src/App.tsx` or `src\App.tsx`.

**`must be equal to constant` on a prop.** An expression is `{"expression": true}`, with no other keys, and a spread is `"...": true`. Arrays and objects as values aren't stored; report them as expressions.

**Results differ between runs.** The adapter depends on file order or keeps state between calls. Move what one file needs from another into a `collect` fact.

**A scan says an adapter was refused, sent an invalid instance, crashed or didn't answer.** See [the adapters guide's troubleshooting](adapters.md#troubleshooting) for each message.

**`strict mode: use allowUnionTypes`** from Ajv. The schemas use union types such as `["string", "null"]`; pass `allowUnionTypes: true`.
