# Scan repos with `hydrometer scan`

`hydrometer scan` scans one repo, from a local folder or a git URL, and writes its results to a folder. It reads the repo's config, works out which files each platform in the config covers, counts every design system component instance in them, and records the repo's commit so the results can be traced back to the code.

> **Status:** every platform is counted; see [Count React components](react.md), [Count React Native components](react-native.md), [Count Vue components](vue.md), [Count Angular components](angular.md) and [Count web components](web-components.md). The result files, `snapshot.json` and `summary.json`, have JSON Schemas, and `--json` prints them for scripts.

This page covers:

- [Before you start](#before-you-start)
- [Quick start](#quick-start)
- [What you can scan](#what-you-can-scan)
- [Options and exit codes](#options-and-exit-codes)
- [Which config each repo uses](#which-config-each-repo-uses)
- [Which files each platform covers](#which-files-each-platform-covers)
- [Scanning git URLs](#scanning-git-urls)
- [Working offline](#working-offline)
- [The results folder](#the-results-folder)
- [Review the results](#review-the-results)
- [Examples](#examples)
- [Troubleshooting](#troubleshooting)

## Before you start

- **Node 22 or later.**
- **A config for each repo, or one for all of them.** Write one with [`hydrometer init`](init.md), or pass your own with `--config`. See [Which config each repo uses](#which-config-each-repo-uses).
- **git, for git URLs.** Cloning uses the `git` on your PATH and the sign-in you already have for it: SSH keys or a credential helper. Scanning local folders works without git, but then the commit isn't recorded.

`scan` reads files only and never runs a repo's code. It works offline: its only network traffic is cloning the git URLs you pass. See [Working offline](#working-offline).

> **Install:** `npm install -g hydrometer`, or run it without installing with `npx hydrometer`. See [Install Hydrometer](install.md).

## Quick start

1. Make sure the repo has a config. In this repo, `samples/` already has one.

2. Scan the repo:

   ```bash
   hydrometer scan samples
   ```

   ```text
   Scanning 1 repo into scan-results.

   samples: 63 files, 1 ignored (react 25, react-native 6, vue 18, angular 8, web-components 63)
     react: 23 instances (22 ds, 1 unresolved, 1 recovered; 1 file with syntax errors)
     react-native: 11 instances (11 ds)
     vue: 14 instances (13 ds, 1 unresolved, 1 recovered; 1 file with syntax errors)
     vue: tags are written both ways (12 PascalCase, 2 kebab-case).
     angular: 20 instances (20 ds, 1 recovered; 1 file with syntax errors)
     web-components: 12 instances (12 ds; 3 files with syntax errors)
     3 files have syntax errors; see diagnostics.jsonl.
     Token coverage 37.4% (color 50.0%, spacing 29.4%, type 26.1%, radius 60.0%, shadow 0.0%); 67 hardcoded values, 10 unresolved; see values.jsonl.

   Scanned 1 repo. Results are in scan-results.
   ```

   The line for each repo gives the number of files the config covers and the number left out by [ignore rules](#files-left-out), then the number each platform covers. The one ignored file here is `apps/web-react/src/components/Button.test.tsx`. A file can count toward several platforms: in `samples/`, the `web-components` entry covers `apps/**`, so every app's files count for it too.

   Under it, each platform that counts gives its design system instances and the unresolved ones, whose component can't be known without running the code. Vue says its tags are written both ways, one line sums up the files with syntax errors, and one gives the [token coverage](tokens.md). See [The terminal](#the-terminal).

3. Open `scan-results/samples/`. It holds `snapshot.json`, `files.jsonl`, `instances.jsonl`, `diagnostics.jsonl` and `values.jsonl`. Beside it, `scan-results/summary.json` sums up the scan. See [The results folder](#the-results-folder).

## What you can scan

Pass one folder or git URL:

```bash
hydrometer scan ./web
hydrometer scan https://github.com/failte/storefront.git
hydrometer scan git@github.com:failte/admin.git
```

The argument is:

- **A folder** if one exists at that path. The folder is the repo's root: its config and every path in the config are taken from there. It can be a whole repo or one folder inside a repo, like `samples` here.
- **A git URL** if it starts with `https://` or `ssh://`, or has the form `user@host:path`, such as `git@github.com:failte/web.git`.

Anything else, including `http://` URLs and files, is refused before anything is scanned:

```text
$ hydrometer scan nope
nope is not a folder or a git URL.
Git URLs start with https://, ssh:// or user@host: (such as git@github.com:).
```

`scan` scans one repo at a time. Given several, it stops before reading any of them:

```text
$ hydrometer scan ./web ./mobile
hydrometer scans one repo at a time, and was given 2. Scan each on its own.
```

To scan several repos, scan each on its own, with its own `--out` folder, so each keeps its results and its report. See [Examples](#examples).

## Options and exit codes

| Option | Description |
| --- | --- |
| `--config <file>` | The config for the repo. Without it, the repo uses the `ds-scanner.config.json` at its root. |
| `--out <folder>` | Where results go. Defaults to `scan-results` in the current folder. Created if it doesn't exist. |
| `--strict` | Fail a repo whose config has unknown keys, instead of warning. See [the config guide](config.md#unknown-keys-warn-fail-or-fix). |
| `--json` | Print the summary and every repo's snapshot to stdout as one JSON document, for scripts. Everything else goes to stderr. The files are written as usual. See [`--json`](#--json). |
| `-h`, `--help` | Show help for `scan`. |

### Exit codes

| Code | Meaning |
| --- | --- |
| `0` | Every repo was scanned. Warnings in the diagnostics don't change this. |
| `2` | The repo failed. Its `snapshot.json` says why. |
| `1` | Nothing was scanned: an argument or option was wrong, or the `--config` file can't be used. The reason is printed to stderr. |
| `130` | The scan was interrupted with Ctrl-C. Temporary clones were removed. (`143` for `SIGTERM`, `129` for `SIGHUP`.) |

## Which config each repo uses

**With `--config`,** that file is used for the repo. This suits a consultant auditing client repos that have no config of their own:

```bash
hydrometer scan https://github.com/failte/web.git --config failte.json
```

The file is read and checked before anything is scanned. If it can't be used, the scan stops with exit code 1.

**Without `--config`,** the repo uses the `ds-scanner.config.json` at its root. A repo without one fails:

```text
bare: failed. bare has no ds-scanner.config.json. Pass --config <file>, or run init in the repo.
```

**Paths in the config are relative to the root of the repo being scanned,** wherever the config file is. This applies to `paths` and `manifest`. With `--config`, write them for the repos, not for the folder the config is in.

### What is checked

Before a repo is scanned, its config is checked for what a scan needs. All problems are reported at once, each with its line and column. To check a config without scanning, and to fix misspelled keys, use [`hydrometer config`](config.md).

| Check | Message |
| --- | --- |
| The file exists and can be read. | `<file>: not found.` |
| It is valid JSON and a JSON object. | `<file>:<line>:<column>: is not valid JSON. ...` |
| It has a `platforms` object with at least one entry. | `<file>: has no "platforms". Run init to write one.` |
| Each entry name uses lowercase letters, digits, hyphens and dots, and starts with a letter. | `"React_Legacy" isn't a valid entry name. ...` |
| An entry that isn't named after a platform has an `adapter`, and `adapter` is a platform. See [Entries and adapters](#entries-and-adapters). | `platforms.legacy needs an "adapter", because legacy is not a platform. ...` |
| An entry named after a platform doesn't name a different `adapter`. | `platforms.react uses the vue adapter, but react is a platform name. ...` |
| Each entry has `packages` (a non-empty list) or `manifest`. Web component entries can have a `manifest` alone. | `platforms.vue needs "packages" or "manifest".` |
| `packages`, `paths`, `globalComponents` and `scan.ignore` are lists of strings, `manifest` is a path or a list of paths, and `tagPrefix` is a string. | `platforms.vue.paths must be a list of strings.` |
| Every key is one the [config schema](config.md#every-config-key) knows. An unknown key is a warning, or a problem with `--strict`. | `platforms.react has an unknown key "pahts", which is ignored. Did you mean "paths"?` |

For example:

```text
bare: failed. bare/ds-scanner.config.json has 4 problems:
  - bare/ds-scanner.config.json:3:5: platforms.reactt needs an "adapter", because reactt is not a platform. Did you mean "react"? Otherwise, set "adapter" to one of: react, react-native, vue, angular, web-components.
  - bare/ds-scanner.config.json:3:5: platforms.reactt needs "packages" or "manifest".
  - bare/ds-scanner.config.json:4:23: platforms.vue.paths must be a list of strings.
  - bare/ds-scanner.config.json:4:5: platforms.vue needs "packages" or "manifest".
  To use the suggestion, run: hydrometer config bare/ds-scanner.config.json --fix
```

Most terminals and editors open `file:line:column` as a link. For a git URL, the file is shown as `ds-scanner.config.json`, and the repo's name at the start of the line says which repo it's in.

Keys the schema doesn't know are reported with a suggestion. By default they're warnings, printed under the repo and recorded in `diagnostics.jsonl`, and the scan goes on without them. When a local config has suggestions, the last line under the repo gives the command that applies them. See [Unknown keys: warn, fail or fix](config.md#unknown-keys-warn-fail-or-fix).

### Entries and adapters

Each entry under `platforms` is scanned by an adapter: `react`, `react-native`, `vue`, `angular` or `web-components`. The entry's name is what the results and the catalog use to refer to it.

**An entry named after a platform uses that platform's adapter.** This is what `init` writes, and covers most repos:

```json
"react": { "packages": ["@failte/ds-react"], "paths": ["apps/web-react/**"] }
```

**Any other name needs an `adapter`.** Use this to scan one platform more than once, such as two major versions of the React package, or two React apps you want counted apart:

```json
"platforms": {
  "react": { "packages": ["@failte/ds-react"], "paths": ["apps/web/**"] },
  "react-v2.3.4": {
    "adapter": "react",
    "packages": ["@failte/ds-react-legacy"],
    "paths": ["apps/admin/**"]
  }
}
```

The rules for entries:

- Names use lowercase letters, digits, hyphens and dots, start with a letter, and end with a letter or digit. `react-v2.3.4`, `web-legacy` and `vue2` are fine. `React_Legacy`, `2-web` and `web..legacy` aren't, and the message suggests a name that is.
- An entry named after a platform can leave out `adapter`, or set it to the same platform. It can't use another platform's adapter: `"react": { "adapter": "vue" }` is refused, because the results would say React where they mean Vue.
- `adapter` must be a platform. Misspellings such as `"reac"` are refused.
- `init` only writes entries named after platforms. Add other entries by hand.

Messages show an entry whose name has a dot in bracket form, as in `platforms["react-v2.3.4"].adapter`, so it isn't mistaken for a nested key.

**Two entries with the same adapter can cover the same file,** such as two design system packages used in one React app. Each instance is still counted once: a design system instance goes to the entry whose `packages` it comes from, and any other instance goes to the first of those entries in config order.

## Which files each platform covers

A scan lists every file in the repo and gives each one to the config entries that cover it:

- **An entry with `paths`** covers the files that match at least one of its patterns.
- **An entry without `paths`** covers every file in the repo.
- **A file can belong to several entries.** Each one scans it with its own adapter: a React app that uses web components is covered by both `react` and `web-components`. A tag that another framework counts as its own component, such as a Vue `FailteButton` written `<failte-button>`, isn't also counted as a web component; see [Tags in other frameworks](web-components.md#tags-in-other-frameworks).
- **A file no entry covers** is left out of the results.

Some files are never read:

- anything in a `node_modules` or `.git` folder, at any depth;
- the results folder, when it's inside the repo;
- symbolic links, which are not followed.

### Files left out

Tests, stories and build output don't ship to users, so they're left out of every scan by default. These patterns always apply:

| Pattern | Leaves out |
| --- | --- |
| `**/*.test.*` | Test files, such as `Button.test.tsx`, in any folder. |
| `**/*.spec.*` | Spec files, such as the `.spec.ts` file Angular CLI writes next to each component. |
| `**/*.stories.*` | Storybook stories, such as `Button.stories.tsx` or `Card.stories.mdx`. |
| `**/dist/` | Every `dist` folder, at any depth. |

`node_modules` is never read at all, as above.

**`scan.ignore` adds patterns** to the defaults. It can't turn a default off. Write the patterns as you would for `paths` (see [Patterns](#patterns)):

```json
{
  "platforms": { "react": { "packages": ["@failte/ui"] } },
  "scan": { "ignore": ["**/__tests__/", "**/*.e2e.*", "generated/"] }
}
```

How ignoring works:

- **It comes before `paths`.** An ignored file isn't given to any entry, even one whose `paths` match it.
- **A pattern ending in `/` or `/**` is a folder pattern.** The scan doesn't go into a matching folder at all, so a big `dist` or `generated` folder costs nothing. Other patterns are checked against each file.
- **Ignored files are recorded.** The number is on the repo's line in the terminal, and the paths are in `ignoredFiles` in [`snapshot.json`](#snapshotjson). A folder that wasn't walked is listed once, ending in `/`. Ignored files anywhere in the repo are listed, including ones no entry would have covered.

Tests are recognized by name only: `.test.` and `.spec.` files. Test folders such as `__tests__`, `e2e` or `cypress` are scanned unless you add them to `scan.ignore`.

### Patterns

Patterns are matched against a file's whole path from the repo root, with forward slashes, such as `apps/web-react/src/App.tsx`.

| Pattern | Matches |
| --- | --- |
| `apps/web-react/**` | Everything under `apps/web-react/`, at any depth. Not `apps/web-react-old/`. |
| `apps/*/src/*.tsx` | `.tsx` files directly in the `src` folder of any app. `*` stays within one folder. |
| `**/*.vue` | Every `.vue` file, at the root or in any folder. |
| `apps/{web,admin}/**` | Everything under `apps/web/` or `apps/admin/`. |
| `src/[ab].ts`, `src/[!ab].ts` | `src/a.ts` or `src/b.ts`; any one-letter name except those. |
| `src/?.ts` | `.ts` files in `src` with one-character names. |
| `src/` | Everything under `src/`, the same as `src/**`. |

A pattern without a folder, such as `*.tsx`, matches files at the repo root only. Use `**/*.tsx` for every folder.

## Scanning git URLs

Each git URL is cloned into a new temporary folder (`ds-scan-...` in your system's temporary folder) and scanned from there. The folder is deleted as soon as that repo is done, whether it succeeded or failed. If the scan is interrupted with Ctrl-C or stopped with `SIGTERM`, running clones are stopped and their folders are deleted before the process exits.

The clone is as small and as safe as git allows:

- **Shallow:** only the latest commit of the default branch, with no tags and no submodules. Scanning another branch or commit isn't supported yet.
- **Only https and ssh:** git is told to refuse every other transport, including `file://` and `ext::`, which can run commands.
- **No code from the repo runs:** git never clones a repo's hooks, submodules aren't fetched, and git's filesystem monitor is off.
- **No prompts:** git and ssh never stop to ask for a password, a passphrase or a new host key. If sign-in is needed and your SSH keys or credential helper don't provide it, the clone fails with git's message, and the other repos carry on.

To scan a private repo, make sure `git clone <url>` works for you without a prompt first. For example, add your SSH key to an agent with `ssh-add`, or sign in with your git host's command line tool. If you set `GIT_SSH_COMMAND`, `scan` uses yours as it is.

User names and passwords in URLs, such as `https://user:token@github.com/...`, are removed before the URL is printed or written to the results.

## Working offline

A scan of local folders makes no network calls, so client code and results never leave your machine. Hydrometer, like `init` and `config`, has no network code at all and no runtime dependencies that could add some:

- **Cloning is the only network use.** A git URL you pass in is cloned from that URL alone, over https or ssh, with no submodules or tags. Scan local folders, such as a clone you made yourself, to stay fully offline.
- **git runs only to read the local repo** otherwise: the commit (`git rev-parse`), the origin remote (`git config --get remote.origin.url`) and uncommitted changes (`git status`). None of them reach the network.
- **No registry lookups.** Installed versions come from lockfiles and `package.json`, never from a registry. See [Versions](#versions).
- **No telemetry.** Nothing about a scan is sent anywhere.
- **Adapters run in process.** The core can run an adapter in a separate process, over [the out-of-process protocol](contract.md#the-out-of-process-protocol), but a scan runs only the built-in adapters, in process, until a config can name an adapter's command. See [List and check adapters](adapters.md).

A test keeps it that way: it fails if the CLI or its vendored parsers import a network module, call `fetch`, start a process other than git or an adapter, or run a git command that isn't local, and if anything but the protocol's own code starts an adapter's process. It also runs `init`, `config` and `scan` on the samples with every network call made to fail.


## The results folder

The repo gets a folder under `--out`, named after the folder you passed or the repo name in the URL: `samples`, or `storefront` for `https://github.com/failte/storefront.git`. Characters other than letters, digits, `.`, `_` and `-` become `-`, and leading dots and hyphens are dropped.

Each scan **replaces** a repo's earlier results. To protect other files, `scan` only replaces a folder that holds a `snapshot.json`, a `repo.json` from an older version of the scanner, or nothing. A `reports` folder is never a repo's: it holds the reports of [`hydrometer report`](report.md), so a repo that would be named `reports` gets `reports-2`. Any other folder in the way is left alone, and that repo fails:

```text
web: failed. /work/out/web already exists and doesn't hold scan results, so it was left alone. Choose another --out.
```

The repo's folder holds five files, even when the repo failed. The one exception is a repo whose folder was left alone, as above: its failure is only printed.

Beside the repo's folder, [`summary.json`](#summaryjson) sums up the scan. Each scan replaces it, so it only ever covers the last scan's repo, even when the folder still holds other repos' results from earlier scans.

### `snapshot.json`

What one scan found in one repo. Each scan writes a new one, so keep the snapshots of several scans, such as a nightly one, to see a repo change over time. From the quick start, shortened:

```json
{
  "schemaVersion": "1.6",
  "scannedAt": "2026-12-24T23:38:52.721Z",
  "scannerVersion": "0.4.0",
  "name": "samples",
  "input": "samples",
  "source": "folder",
  "config": "samples/ds-scanner.config.json",
  "commit": "aabb7d0d110780a937c07e1e81979cabf68c3582",
  "remoteUrl": "https://github.com/failte/web.git",
  "pathInRepo": "samples/",
  "status": "ok",
  "files": 63,
  "entries": {
    "react": 25,
    "react-native": 6,
    "vue": 18,
    "angular": 8,
    "web-components": 63
  },
  "instances": {
    "react": { "ds": 21, "unresolved": 1 },
    "react-native": { "ds": 11 },
    "vue": { "ds": 13, "unresolved": 1 },
    "angular": { "ds": 16 },
    "web-components": { "ds": 12 }
  },
  "components": {
    "react": { "Button": 7, "Card": 5, "Alert": 3, ... },
    "react-native": { "Button": 5, "Card": 3, "Heading": 3 },
    ...
  },
  "byCase": {
    "vue": { "pascal": 12, "kebab": 2 }
  },
  "notCounted": {
    "react": { "syntaxErrorFiles": 1, "markupProblemFiles": 0, "recoveredInstances": 1, "guessedInstances": 0, "unreadableFiles": 0 },
    "react-native": { "syntaxErrorFiles": 0, "markupProblemFiles": 0, "recoveredInstances": 0, "guessedInstances": 0, "unreadableFiles": 0 },
    ...
  },
  "versions": [
    { "package": "@failte/ds-native", "app": "apps/mobile-rn", "installed": "3.0.0", "from": "apps/mobile-rn/package-lock.json" },
    { "package": "@failte/ds-angular", "app": "apps/web-angular", "installed": "2.0.3", "from": "apps/web-angular/package-lock.json" },
    ...
  ],
  "tokenCoverage": { ... },
  "ignoredFiles": ["apps/web-react/src/components/Button.test.tsx"]
}
```

| Field | What it is |
| --- | --- |
| `schemaVersion` | The format's version, `1.6`. A new field raises the minor: `1.1` added `pathInRepo`, `1.2` `tokenCoverage`, `1.3` `suggestion.import` in `values.jsonl`, `1.4` `guessedInstances`, and `1.5` `package` and `builtOn` in `instances.jsonl`. Before the public launch, `1.6` was changed in place, as [the contract](contract.md#breaking-changes-before-the-launch) records. A change that can break a reader raises the major. See [The schemas](#the-schemas). |
| `scannedAt` | When the scan started, as an ISO time in UTC. The scan's `summary.json` has the same. |
| `scannerVersion` | The version of the scanner that wrote it. |
| `name` | The results folder's name. |
| `input` | The folder or URL as you passed it, without any password. |
| `source` | `folder` or `git`. |
| `config` | The config used: the `--config` path as you typed it, the repo's own config file, or `null` if none was found. |
| `commit` | The commit that was scanned, or `null` when the folder isn't in a git repo or git isn't installed. For a folder inside a bigger repo, such as `samples`, it's that repo's current commit. |
| `remoteUrl` | The repo's `origin` remote, without any password, or `null`. [Reports](report.md#links-to-files) use it to link to files. |
| `pathInRepo` | The scanned folder's path in its git repo, ending in `/`, such as `samples/` for the samples in this repo, `""` at the repo's root, or `null` outside a git repo. Reports put it before each file's path in their links. Added in `1.1`. |
| `status` | `ok` or `failed`. |
| `error` | Why the repo failed. Only there when `status` is `failed`. |
| `files` | The number of files covered by at least one entry. |
| `entries` | The number of files each config entry covers, keyed by entry name, in config order. |
| `instances` | Each counting entry's design system instances, `ds`, and its `unresolved` ones, whose component can't be known without running the code, keyed by entry name, in config order. See [where each component comes from](react.md#where-each-component-comes-from). A source with none is left out. Entries whose platform isn't counted yet aren't listed. Empty when the repo failed. |
| `components` | The uses of each design system component, by its name on the entry's platform, for each counting entry, keyed by entry name, in config order, most used first. They add up to the entry's `ds` instances. An entry with none is left out. Empty when the repo failed. |
| `byCase` | For each entry with template tags, how many are written in PascalCase (`<FailteModal>`) and how many in kebab-case (`<failte-modal>`), keyed by entry name. Only Vue has them today. See [PascalCase and kebab-case tags](vue.md#pascalcase-and-kebab-case-tags). Empty when the repo failed. |
| `notCounted` | What each counting entry read with less certainty or couldn't read, keyed by entry name, in config order, zeros included. `syntaxErrorFiles`: files with [syntax errors](parsing.md#files-with-syntax-errors) the framework itself rejects, which were still read. `markupProblemFiles`: files with markup the framework accepts but that is likely not what was meant, such as an element without its end tag, which were still read; see [Real errors, and newer syntax](parsing.md#real-errors-and-newer-syntax). `recoveredInstances`: the entry's design system and unresolved instances from both kinds of file, marked `"recovered": true`. `guessedInstances`: the entry's design system instances matched only by a naming convention, marked `"guessed": true`, added in `1.4`; see [The naming convention is a guess](angular.md#the-naming-convention-is-a-guess). `unreadableFiles`: files that [couldn't be read](parsing.md#files-that-cant-be-read), and were skipped. A file read by two entries counts for both: in the samples, `web-components` covers every app and reads the React, Vue and Angular files with errors for tags. Its unresolved instances are in `instances`. Empty when the repo failed. |
| `versions` | Each app's installed version of each design system package. See [Versions](#versions). Empty when the repo failed. |
| `tokenCoverage` | How much of the repo's styling uses the design system's tokens: `measured`, the `files` whose styles were read, and the counts of token uses, hardcoded and unresolved values for each category in `repo` and each entry in `entries`. When the config has no `tokens` key, or its files can't be read, `measured` is `false` with the `reason`. Not there when the repo failed. Added in `1.2`. See [Measure token coverage](tokens.md#the-results). |
| `ignoredFiles` | The files left out by the default patterns and `scan.ignore`, sorted. A folder that wasn't walked ends in `/`. Empty when the repo failed. See [Files left out](#files-left-out). |

`snapshot.json` replaced `repo.json`, which older versions of the scanner wrote.

### Versions

`versions` in `snapshot.json` gives each app's installed version of each design system package. An app is a `package.json`, covered by an entry, that lists a design system package in `dependencies` or `devDependencies`. A design system package is one in any entry's `packages`, or the package a web component entry's manifest belongs to. An entry can cover several apps on different versions: in `samples/`, the `web-components` entry covers four apps, with `@failte/ds-wc` 1.3.0, 1.1.0 and 1.0.0.

| Field | What it is |
| --- | --- |
| `package` | The design system package. |
| `app` | The app's folder, relative to the repo root, or `.` for the root. |
| `installed` | The version installed, or allowed by the `package.json` range, or the range as written when it isn't a version, such as a git URL. |
| `from` | Where `installed` comes from: the lockfile's path, `package.json`, or `workspace` for a package from the same repo. |

**Where the installed version comes from.** The nearest lockfile at or above the app's `package.json`, up to the repo root, is read for the app's own resolution, so an app in a workspace gets its own version, not the root's:

| Lockfile | Versions read |
| --- | --- |
| `package-lock.json`, `npm-shrinkwrap.json` | v1 to v3. An app's own copy, `apps/web/node_modules/<package>`, then the one hoisted to the root. |
| `pnpm-lock.yaml` | v5 to v9. The app's importer, or the project for a lockfile without importers. |
| `yarn.lock` | Classic (v1) and Berry. The entry for the range the app asks for. |

Bun's lockfiles, `bun.lock` and `bun.lockb`, aren't read: they get a warning and the version comes from the range. A package linked from the same repo, such as `workspace:*` or `link:`, takes its version from its own `package.json`, and `from` is `workspace`.

**Without a lockfile entry,** the version is the lowest the `package.json` range allows, such as 4.2.0 for `^4.2.0`, and `from` is `package.json`. The installed version may be newer, so the app gets a warning.

### `summary.json`

What the scan found, as a whole: how many repos were scanned and failed, and the token coverage. It starts with the same `schemaVersion`, `scannedAt` and `scannerVersion` as [`snapshot.json`](#snapshotjson). From the quick start, shortened:

```json
{
  "schemaVersion": "1.6",
  "scannedAt": "2026-12-24T23:38:52.721Z",
  "scannerVersion": "0.4.0",
  "repos": { "scanned": 1, "failed": 0 },
  "tokenCoverage": {
    "measured": 1,
    "notMeasured": 0,
    "coverage": {
      "color": { "tokens": 18, "hardcoded": 18, "unresolved": 3, "coverage": 0.5 },
      ...
      "all": { "tokens": 40, "hardcoded": 67, "unresolved": 10, "coverage": 0.374 }
    }
  }
}
```

| Field | What it is |
| --- | --- |
| `schemaVersion`, `scannedAt`, `scannerVersion` | As in [`snapshot.json`](#snapshotjson). |
| `repos.scanned` | `1` when the repo was scanned, `0` when it failed. |
| `repos.failed` | `1` when the repo failed, `0` otherwise. |
| `tokenCoverage` | Token coverage: whether it was `measured` or `notMeasured`, and in `coverage` the counts of each category, with their coverage. See [Measure token coverage](tokens.md#the-results). Added in `1.2`. |

### The schemas

`snapshot.json`, `summary.json`, `instances.jsonl`, `diagnostics.jsonl` and `values.jsonl` each have a JSON Schema in [`packages/contract/schema/v1`](../packages/contract/schema/v1), with what `--json` prints in `scan-output.json`. Validate the files against them before building on them, and check `schemaVersion` first: a reader written for `1.0` can read any `1.x`, ignoring fields it doesn't know. See [the adapter contract](contract.md#result-files).

### `--json`

`--json` prints one JSON document to stdout, for scripts: `summary`, the contents of `summary.json`, and `repos`, each repo's `snapshot.json` in the order passed, failed repos included. Instances and diagnostics aren't printed: read them from the results folder. A repo whose folder was left alone, because it didn't hold scan results, is printed as failed although nothing was written for it.

Everything a person reads, the progress, the repo lines and the warnings, goes to stderr instead, and the exit codes don't change. The results folder is written as usual.

```bash
hydrometer scan samples --json 2>scan.log | jq '.repos[] | {name, instances: .instances.react}'
```

```json
{
  "name": "samples",
  "instances": { "ds": 21, "unresolved": 1 }
}
```

`scan.log` holds what the terminal would show, starting `Scanning 1 repo into scan-results.`

### `files.jsonl`

One line per covered file, sorted by path, with the entries that cover it:

```json
{"file":"apps/web-react/src/components/PrimaryButton.tsx","entries":["react","web-components"]}
```

### `instances.jsonl`

One line per design system or unresolved instance, sorted by file, line and column. Each line is an [instance](contract.md#instance), with the `repo` and `commit` added, so lines from several scans can be combined into one file:

```json
{"component":"Card","entry":"react","adapter":"react","platform":"react","source":"ds","file":"apps/web-react/src/pages/Settings.tsx","line":7,"column":7,"syntax":"jsx","props":{"title":"Notifications"},"alias":"FailteCard","via":["apps/web-react/src/ui/index.ts"],"repo":"samples","commit":"aabb7d0d110780a937c07e1e81979cabf68c3582"}
```

Empty when the repo failed, or when no entry's platform is counted yet. See [Count React components](react.md) for what each field means for React.

**Angular classes bound to inputs.** An Angular design system can take a component class as an input, as in `<ftng-button [leadingIcon]="closeIcon">` with `closeIcon = FtngCloseIconComponent` in the component's class. Each such binding is one instance of the class's component, at the binding, with `"syntax": "input"` and `passedTo`, the element and the input: `{ "component": "ftng-button", "input": "leadingIcon" }`. So the icon counts once on every platform, as React's `leadingIcon={<CloseIcon />}` does. Only a property set directly to the class is followed. These aren't followed yet, so their classes aren't counted:

- a signal, such as `icon = signal(CloseIcon)` bound as `[icon]="icon()"`
- an object, such as `icons = { close: CloseIcon }` bound as `[icon]="icons.close"`
- a property set in the constructor or in a method
- a property the component inherits from a base class

See [Classes bound to inputs](angular.md#classes-bound-to-inputs) for how the class is matched.

### `diagnostics.jsonl`

One line per thing worth knowing about the scan, each with a `level` (`error` or `warning`) and a `message`. Lines about a file also have `file`, and those about a place in it `line` and `column`; lines from an adapter have its `entry` and `adapter`. Each line matches the contract's [diagnostic schema](contract.md#diagnostic). Empty when there's nothing to report:

```json
{"level":"warning","message":"Has uncommitted changes, so the results may not match commit 0660ebe35dd7."}
```

| Message | Level | Meaning |
| --- | --- | --- |
| `Not in a git repo, so the commit is unknown.` | warning | The folder isn't tracked by git, so `commit` is `null`. |
| `git is not installed, so the commit is unknown.` | warning | A local folder was scanned without git on the PATH. |
| `Has uncommitted changes, so the results may not match commit <commit>.` | warning | Files in the scanned folder differ from the commit. Only changes inside that folder count. |
| `<file>:<line>:<column>: <object> has an unknown key "<key>", which is ignored. ...` | warning | The config has a key the schema doesn't know, often a typo. See [the config guide](config.md#unknown-keys-warn-fail-or-fix). |
| `<file>:<line>:<column>: <parser message> (<n> syntax errors). Instances in this file are counted but may be incomplete.` | warning | The file has syntax errors. It was still read, and its instances have `"recovered": true`. See [Files with syntax errors](parsing.md#files-with-syntax-errors). |
| `<file>:<line>:<column>: <message> (<n> markup problems). This isn't a syntax error, but instances in this file may be misread.` | warning | The file has markup the framework accepts but that is likely not what was meant, such as an element without its end tag. It was still read, and its instances have `"recovered": true`. See [Real errors, and newer syntax](parsing.md#real-errors-and-newer-syntax). |
| `<file>: <reason>, so it was skipped.` | warning | The file couldn't be read. See [Files that can't be read](parsing.md#files-that-cant-be-read). |
| `<file>:<line>:<column>: <<Tag>> isn't imported or registered, so its <n> uses are counted as unresolved. ...` | warning | A Vue component tag matches no import or registration. One per tag and entry, at its first use. See [Tags that aren't imported or registered](vue.md#tags-that-arent-imported-or-registered). |
| `<file>:<line>:<column>: <<tag>> doesn't match a component, so its <n> uses are counted as unresolved. ...` | warning | An Angular element tag matches no repo component, catalog entry or import. One per tag and entry, at its first use. See [Tags that match nothing](angular.md#tags-that-match-nothing). |
| `<file>:<line>:<column>: <<tag>> starts with the design system's tag prefix but isn't in its manifest, so its <n> uses are counted as unresolved. ...` | warning | A web component tag starts with `tagPrefix` but isn't in the manifest or the catalog. One per tag and entry, at its first use. See [Tags that start with the prefix](web-components.md#tags-that-start-with-the-prefix-but-arent-in-the-manifest). |
| `<manifest>: <reason>, so the Custom Elements Manifest isn't used.`, `<manifest> isn't valid JSON (<reason>) ...` or `<manifest> defines no custom element tags.` | warning | A web component entry's `manifest` can't be used. See [The manifest](web-components.md#the-manifest). |
| `platforms.<entry> has no Custom Elements Manifest and no catalog names, so no tag is counted as the design system's. ...` | warning | A web component entry has nothing to match design system tags against. See [The manifest](web-components.md#the-manifest). |
| `<file>:<line>:<column>: the template of <selector> isn't a plain string, so its tags aren't counted.` | warning | An Angular `template` or `templateUrl` is built in code. See [Templates that aren't read](angular-parsing.md#templates-that-arent-read). |
| `ds-components.json isn't valid JSON (<reason>), so it isn't used.` or `... has no "components" list ...` | warning | The catalog beside the config can't be used, so Angular tags are matched without it. See [How a tag finds its component](angular.md#how-a-tag-finds-its-component). |
| `<package.json>: no lockfile gives the installed version of <package>, so the lowest version "<range>" allows, <version>, is used. ...` | warning | No lockfile, or the lockfile has no entry for the app. See [Versions](#versions). |
| `<lockfile> isn't read, so versions are taken from package.json ranges. ...` or `<lockfile> can't be read (<reason>) ...` | warning | A Bun lockfile, or a lockfile that can't be parsed. |
| `<file>: the template is written in <lang>, so its tags aren't counted.` or `... is loaded from <src> ...` | warning | A Vue template isn't read. See [Templates that aren't read](vue-parsing.md#templates-that-arent-read). |
| `<file>: the script is written in <lang>, so its imports aren't read.` | warning | A Vue script block isn't read. See [Scripts that aren't read](vue-parsing.md#scripts-that-arent-read). |
| `Token coverage: <file> doesn't exist.`, `... isn't JSON: <reason>.` or `... has no design tokens: a DTCG file gives each token a "$value".` | warning | A file in `tokens.files` can't be used. When none can, coverage isn't measured. See [Measure token coverage](tokens.md#troubleshooting). |
| `<file>:<line>:<column>: <message> (<n> problems). Styles in this file are counted but may be incomplete.` | warning | A stylesheet, `<style>` block or `style` attribute has a syntax error, such as a block never closed. Its values before the error are counted. |
| `<file>:<line>:<column>: a <style> block is written in <lang>, so its values aren't counted.` | warning | A `<style>` block in a language that isn't read, such as Stylus. |
| The repo's `error` | error | Why the repo failed. |

### `values.jsonl`

One line per hardcoded or unresolved style value, in a stylesheet or in code, for [token coverage](tokens.md): where it is, its property, value and category, and for a hardcoded value the token suggested in its place. Each line matches the contract's `values-line.json` schema. Empty when coverage wasn't measured, or when every value uses a token:

```json
{"file":"apps/web-react/src/styles/app.css","line":35,"column":10,"entries":["react","web-components"],"property":"color","value":"#5b2bd7","category":"color","kind":"hardcoded","suggestion":{"token":"color.brand.primary","code":"var(--failte-color-brand-primary)","value":"#5b2bd6","match":"nearest","difference":0.1,"measure":"deltaE2000"},"repo":"samples","commit":"29602b739df2dbff66635db539748f0cff29761a"}
```

Its fields are in [The results](tokens.md#the-results).

### The terminal

The repo's line gives its files and the files each entry covers, as in `samples: 63 files, 1 ignored (react 25, ...)`. Under it:

- **Each counting entry's design system and unresolved instances,** as in `react: 22 instances (21 ds, 1 unresolved, 1 recovered; 1 file with syntax errors)`. The same numbers are in `instances` in `snapshot.json`. When the entry has recovered instances, guessed instances, files with syntax errors or files with markup problems, they're added after the sources, as in `1 recovered, 1 guessed; 1 file with syntax errors`; see `notCounted` in [`snapshot.json`](#snapshotjson).
- **A line for an entry whose tags are written both ways,** as in `vue: tags are written both ways (12 PascalCase, 2 kebab-case).` The same numbers are in `byCase` in `snapshot.json`.
- **One line for Vue component tags that aren't imported or registered,** naming them: `3 Vue component tags aren't imported or registered (RouterLink, RouterView, FailteTooltip); see diagnostics.jsonl.`
- **One line for Angular tags that don't match a component,** naming them: `2 Angular tags don't match a component (x-chart, sl-dialog); see diagnostics.jsonl.`
- **One line for web component tags that start with the design system's prefix but aren't in its manifest,** naming them: `1 web component tag starts with the design system's prefix but isn't in its manifest (failte-buton); see diagnostics.jsonl.`
- **One line for all the files with syntax errors,** however many there are, each counted once even when several entries read it: `3 files have syntax errors; see diagnostics.jsonl.` When a quarter or more of the files read have errors, a second line adds `The repo may use syntax the parser doesn't support, such as Flow.`
- **One line for all the files with markup problems:** `1 file has markup problems that may be misread; see diagnostics.jsonl.`
- **One line for files that couldn't be read:** `2 files couldn't be read; see diagnostics.jsonl.`
- **One line for token coverage,** with the repo's coverage, each category's, and its hardcoded and unresolved values: `Token coverage 37.4% (color 50.0%, spacing 29.4%, type 26.1%, radius 60.0%, shadow 0.0%); 67 hardcoded values, 10 unresolved; see values.jsonl.` When it wasn't measured and the repo has stylesheets, it says why: `Token coverage wasn't measured: The config has no "tokens" key naming the design tokens files. See the tokens guide.` See [Measure token coverage](tokens.md).
- **Every other warning,** one per line. Warnings about a `--config` file are printed before the repo's line.

Warnings about one file are only in `diagnostics.jsonl`, so a repo with many of them doesn't flood the terminal. None of them change the exit code.

## Review the results

1. **Check the exit code and the failed lines.** Each failed repo has a line on stderr saying why, and the same text in its `snapshot.json`. Fix it and scan that repo again: its results are replaced.
2. **Check the counts per platform.** A platform with `0` files usually means its `paths` don't match anything. Patterns are relative to the repo root, not to the config file.
3. **Check `files.jsonl` for files that shouldn't be there,** such as a docs site or a playground. Narrow the entry's `paths`. For tests or generated code that the defaults miss, such as a `__tests__` folder, add a pattern to `scan.ignore`.
4. **Check `ignoredFiles` in `snapshot.json` for files that should be there.** A broad `scan.ignore` pattern can leave out real code: `**/dist/` also catches a source folder that happens to be called `dist`.
5. **Read the warnings.** Results from a folder with uncommitted changes can't be traced back to a commit.
6. **Check the instance counts.** A platform with `0` instances, or far fewer than expected, usually means its `paths` or `packages` are off: a design system package missing from `packages` isn't counted as the design system's. See [Troubleshooting in Count React components](react.md#troubleshooting).
7. **Check the files with syntax errors.** Their instances are counted but less certain. See [Files with syntax errors](parsing.md#files-with-syntax-errors).

## Examples

**Audit a client repo with your own config, writing to a folder per client:**

```bash
hydrometer scan https://github.com/failte/web.git \
  --config ~/audits/failte/ds-scanner.config.json --out ~/audits/failte/web
```

**Scan the repo you're in:**

```bash
hydrometer scan .
```

**Scan two apps of a monorepo separately, each with its own config and results:**

```bash
hydrometer scan apps/web --out results/web
hydrometer scan apps/admin --out results/admin
```
Each folder needs its own `ds-scanner.config.json`, with paths relative to that folder.

**Leave out end-to-end tests and generated code as well as the defaults:**

```json
{
  "platforms": { "angular": { "packages": ["@failte/ds-angular"], "paths": ["apps/admin/**"] } },
  "scan": { "ignore": ["apps/admin/e2e/", "apps/admin/src/generated/"] }
}
```

**Use the exit code in a script:**

```bash
hydrometer scan ./web --out results
case $? in
  0) echo "Scanned" ;;
  2) echo "The repo failed; see results/web/snapshot.json" ;;
  *) echo "Scan did not run" ;;
esac
```

## Troubleshooting

**`<argument> is not a folder or a git URL.`**
The path doesn't exist, or the URL isn't one `scan` accepts. Check the spelling. Use `https://` rather than `http://`, and for scp-style URLs include the user, as in `git@github.com:failte/web.git`.

**`<argument> is a file, not a folder.`**
Pass the repo's folder, not a file in it.

**`Name at least one folder or git URL to scan.`**
Add the repos to scan after `scan`.

**`hydrometer scans one repo at a time, and was given <n>. Scan each on its own.`**
Scan one folder or git URL per run. See [What you can scan](#what-you-can-scan).

**`Unknown option for scan: <option>`, `--config needs a value.`, `--out needs a value.`**
Check the option's spelling, and give a value right after `--config` and `--out`.

**`<file>: not found.` or `<file>: could not be read (...)`, with exit code 1**
The `--config` file doesn't exist or can't be read. The path is relative to the current folder.

**`<repo> has no ds-scanner.config.json. Pass --config <file>, or run init in the repo.`**
The repo has no config at its root. Write one with `hydrometer init --dir <repo>`, or pass one with `--config`.

**`<file>:<line>:<column>: is not valid JSON. ...`**
The config has a syntax error, such as a trailing comma. The position points at it, and the message says what to change. See [the config guide](config.md#troubleshooting) for each message.

**`<file>:<line>:<column>: ... has an unknown key "<key>" ...`**
A warning, or with `--strict` a problem: the key is misspelled or doesn't belong there. Run `hydrometer config <file> --fix` to apply the suggestions, or fix it by hand. See [Unknown keys: warn, fail or fix](config.md#unknown-keys-warn-fail-or-fix).

**`<file>: has no "platforms". Run init to write one.`, `"platforms" must be an object.`, `"platforms" has no entries.`**
The config doesn't say what to scan. Add at least one entry under `platforms`, or start from `hydrometer init`.

**`"<name>" isn't a valid entry name. Use lowercase letters, digits, hyphens and dots, starting with a letter, such as "<suggestion>".`**
Rename the entry. The suggestion lowercases the name, replaces other characters with hyphens, and trims anything before the first letter or after the last letter or digit. See [Entries and adapters](#entries-and-adapters).

**`platforms.<name> needs an "adapter", because <name> is not a platform. Use one of: ...`, or `... Did you mean "<platform>"? Otherwise, set "adapter" to one of: ...`**
Either the name is a misspelled platform, such as `reactt`, or it's a second entry for a platform. Fix the spelling, which `hydrometer config --fix` does when there's a suggestion, or add `"adapter": "react"` (or the platform it scans). A platform that already has an entry is never suggested.

**`platforms.<name> uses the <adapter> adapter, but <name> is a platform name. Give the entry another name, such as "<name>-<adapter>", or remove "adapter".`**
An entry named after one platform can't be scanned as another. Rename it, or remove `adapter` if the name is right.

**`platforms.<name>.adapter must be one of: ...`, sometimes with `Did you mean "<platform>"?`**
`adapter` is misspelled or isn't a platform.

**`platforms.<name> needs "packages" or "manifest".`**
Name the design system packages for the entry, or for web components, the Custom Elements Manifest.

**`platforms.<name>.<key> must be a list of strings.`, `... must be a path or a list of paths.`, `... must be a string.`, `scan.ignore must be a list of strings.`, `platforms.<name> must be an object.`, `<file>: must be a JSON object.`**
A value has the wrong type. For example, write `"paths": ["src/**"]`, not `"paths": "src/**"`.

**`Could not clone <url>: remote: Repository not found.`**
The URL is wrong, or you don't have access. Private repos on some hosts say "not found" rather than "access denied". Check that `git clone <url>` works for you.

**`Could not clone <url>: fatal: could not read Username for '...': terminal prompts disabled`**
The repo needs a sign-in and git would have asked for a password, which `scan` doesn't allow. Set up a credential helper or use an SSH URL with your key loaded.

**`Could not clone <url>: ... Permission denied (publickey).` or `Host key verification failed.`**
SSH sign-in failed. Load your key with `ssh-add`, or connect once with `ssh -T git@<host>` to accept the host's key, then scan again.

**`git is not installed or not on the PATH. Install git to scan git URLs.`**
Install git, or clone the repo another way and scan the folder.

**`<folder> already exists and doesn't hold scan results, so it was left alone. Choose another --out.`**
A folder with that repo's name is already in the results folder, and it isn't from an earlier scan. Pass another `--out`, or move the folder.

**A platform covers 0 files.**
Its `paths` match nothing. Patterns are relative to the root of the repo being scanned, and are matched against the whole path. See [Patterns](#patterns).

**Test files are still in `files.jsonl`.**
Only `*.test.*` and `*.spec.*` files are left out by default. Add the repo's test folders, such as `**/__tests__/` or `**/e2e/`, to `scan.ignore`. See [Files left out](#files-left-out).

**A file is missing from `files.jsonl`.**
Look for it in `ignoredFiles` in `snapshot.json`, or for a folder above it ending in `/`. If a default pattern caught it, such as a source folder named `dist`, move or rename the folder: `scan.ignore` adds patterns but can't remove the defaults. Otherwise the entry's `paths` don't match it. See [Patterns](#patterns).

**`package.json` and other non-code files are in `files.jsonl`.**
Expected for now: every file under an entry's `paths` is listed. The adapters will only read the file types they understand.

**Temporary clones are left behind.**
They're removed after each repo, and on Ctrl-C, `SIGTERM` and `SIGHUP`. A process that's killed outright (`kill -9`) can't clean up: delete the `ds-scan-*` folders in your system's temporary folder.
