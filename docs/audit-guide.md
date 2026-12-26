# Run a design system audit

This guide takes you from installing Hydrometer to handing a client an audit of how their design system is used. It's the path through the feature guides: what to run, in what order, what the output means, and what to tell the client. Each step links to the feature guide that covers it in depth.

You'll end with HTML reports for each of the client's repos, and the results files behind them.

Every command and output on this page comes from a real run. The client here has five repos, one per app, using a design system called `@failte`: `web-react`, `mobile-rn`, `web-vue`, `web-angular` and `web-components`. They're Hydrometer's [sample repos](../samples/README.md#one-repo-per-app), and a test reruns this page's commands against them and checks the output still matches.

This page covers:

- [Before you start](#before-you-start)
- [1. Install Hydrometer](#1-install-hydrometer)
- [2. Set up a repo with `init`](#2-set-up-a-repo-with-init)
- [3. Review the catalog](#3-review-the-catalog)
- [4. Scan one repo](#4-scan-one-repo)
- [5. Scan the other repos](#5-scan-the-other-repos)
- [6. Read the results folder](#6-read-the-results-folder)
- [7. Write the reports](#7-write-the-reports)
- [What to tell the client](#what-to-tell-the-client)
- [Glossary](#glossary)
- [Troubleshooting](#troubleshooting)

## Before you start

- **Node 22 or later.** See [Install Hydrometer](install.md#before-you-start).
- **A clone of each of the client's repos,** side by side in one folder. This page runs every command from that folder. Hydrometer reads the files on your machine and never runs their code or sends them anywhere; see [Working offline](scan.md#working-offline).
- **Each repo's dependencies installed,** with `npm install` or the repo's own package manager. `init` reads the design system's packages in `node_modules` to list its components.

## 1. Install Hydrometer

```bash
npm install -g hydrometer
```

This installs two commands that do the same thing: `hydrometer` and the short form `hydro`. See [Install Hydrometer](install.md) for `npx`, checking what you installed, and checking its provenance.

## 2. Set up a repo with `init`

Each repo needs a config, `ds-scanner.config.json`, that says which packages are the design system's. `init` writes it. Run it on one repo first, without naming the design system, and it lists the packages that could be:

<!-- audit-guide: run -->
```console
$ hydrometer init --dir web-react
Candidate design system packages:
  * 1. @failte/ds-react  used by (root)
  * 2. @failte/ds-wc     used by (root)
    3. framer-motion     used by (root)
    4. react-select      used by (root)
  * looks like a design system package

Name yours with --ds <package...>, for example:
  hydrometer init --ds @failte/ds-react @failte/ds-wc
```

The packages marked `*` look like a design system's. Name the client's with `--ds`:

<!-- audit-guide: run -->
```console
$ hydrometer init --dir web-react --ds @failte/ds-react @failte/ds-wc

Detected 2 platforms:
  React           @failte/ds-react  in (root)
  Web Components  @failte/ds-wc     in (root)

Found 34 design tokens in node_modules/@failte/tokens/tokens.json, to measure token coverage. Code that imports them from @failte/tokens uses them too.

Drafted ds-components.json with 10 components.

Wrote ds-scanner.config.json and ds-components.json. Review both, then run: hydrometer scan web-react
```

`init` found two platforms in the repo: React, from `@failte/ds-react`, and web components, from `@failte/ds-wc`, used in the same app. It wrote two files into the repo:

| File | What it holds | In depth |
| --- | --- | --- |
| `ds-scanner.config.json` | The design system's packages on each platform, where to look, and the design tokens. | [Set up a repo with `hydrometer init`](init.md#the-config-file-it-writes) |
| `ds-components.json` | The catalog: each component of the design system, and its name on each platform. | [Review the component catalog](catalog.md) |

## 3. Review the catalog

The catalog lets the results count one component across platforms: a React `Button` and a `failte-button` web component are both the design system's Button. `init` drafted it from the packages:

<!-- audit-guide: run -->
```console
$ cat web-react/ds-components.json
{
  "description": "Component catalog: one canonical component, and its name on each platform. Drafted by init from the design system packages; review it before scanning.",
  "components": [
    {
      "canonical": "Button",
      "platforms": {
        "react": "Button",
        "web-components": "failte-button"
      }
    },
    {
      "canonical": "Card",
      "platforms": {
        "react": "Card",
        "web-components": "failte-card"
      }
    },
    {
      "canonical": "DatePicker",
      "platforms": {
        "react": "DatePicker"
      }
    },
    {
      "canonical": "Modal",
      "subcomponents": ["Modal.Header", "Modal.Body"],
      "platforms": {
        "react": "Modal"
      }
    },
    {
      "canonical": "TextField",
      "platforms": {
        "react": "TextField"
      }
    },
    {
      "canonical": "Alert",
      "platforms": {
        "react": "Alert"
      }
    },
    {
      "canonical": "Tabs",
      "platforms": {
        "react": "Tabs"
      }
    },
    {
      "canonical": "CloseIcon",
      "platforms": {
        "react": "CloseIcon"
      }
    },
    {
      "canonical": "Badge",
      "platforms": {
        "web-components": "failte-badge"
      }
    },
    {
      "canonical": "Tooltip",
      "platforms": {
        "web-components": "failte-tooltip"
      }
    }
  ]
}
```

Check that:

- **Each component is one design system component,** with its `canonical` name the one the design system team uses.
- **Names on different platforms that are the same component share one entry.** `init` matches names such as `Button` and `failte-button`; it can't match names that differ more, such as `TextField` and `failte-input`. Merge those entries by hand.
- **Nothing is missing.** A component imported from a design system package is counted even when the catalog doesn't list it. Angular and web component tags are matched by the catalog's names, so a tag it's missing may be counted as unresolved.

See [Review the draft](catalog.md#review-the-draft) and [How names are matched across platforms](catalog.md#how-names-are-matched-across-platforms).

## 4. Scan one repo

Scan the repo you set up, into a results folder of its own:

<!-- audit-guide: run -->
```console
$ hydrometer scan web-react --out results/web-react
Scanning 1 repo into results/web-react.

web-react: 23 files, 1 ignored (react 23, web-components 23)
  react: 21 instances (20 ds, 1 unresolved, 1 recovered; 1 file with syntax errors)
  web-components: 2 instances (2 ds; 1 file with syntax errors)
  1 file has syntax errors; see diagnostics.jsonl.
  Token coverage 21.4% (color 46.2%, spacing 7.1%, type 0.0%, radius 50.0%, shadow 0.0%); 33 hardcoded values, 4 unresolved; see values.jsonl.
  Warning: Has uncommitted changes, so the results may not match commit 15fd3d16e73d.

Scanned 1 repo. Results are in results/web-react.
```

Read it from the top:

- **`web-react: 23 files, 1 ignored ...`** The files read, and those left out, such as tests. Each platform's count is in brackets. A platform with `0` files usually means its `paths` match nothing.
- **`react: 21 instances (20 ds, 1 unresolved, 1 recovered; ...)`** The design system's components used on the React platform, and the unresolved ones, whose component can't be known without running the code. These are the numbers the report is built on.
- **`1 file has syntax errors`** Hydrometer still read that file and counted its components, marked `recovered`. See [What to tell the client](#what-to-tell-the-client).
- **`Token coverage 21.4% ...`** How much of the repo's styling uses the design system's tokens rather than hardcoded values. See [Measure token coverage](tokens.md).
- **`Has uncommitted changes`** `init`'s two files aren't committed, so the results can't be traced to the commit exactly. Commit them, or tell the client the results are of their code plus the config.

The terminal line by line is in [The terminal](scan.md#the-terminal).

Then set up each of the other repos the same way, with `init` and a review of its catalog. Here, they're already set up.

## 5. Scan the other repos

Hydrometer scans one repo at a time, so scan each of the others into its own results folder. A shell loop does them all:

<!-- audit-guide: run -->
```console
$ for repo in mobile-rn web-vue web-angular web-components; do hydrometer scan $repo --out results/$repo; done
Scanning 1 repo into results/mobile-rn.

mobile-rn: 8 files (react-native 8)
  react-native: 11 instances (11 ds)
  Token coverage 10.0% (color 0.0%, spacing 50.0%, type 0.0%, radius 0.0%); 9 hardcoded values; see values.jsonl.

Scanned 1 repo. Results are in results/mobile-rn.
Scanning 1 repo into results/web-vue.

web-vue: 14 files (vue 14, web-components 14)
  vue: 12 instances (11 ds, 1 unresolved, 1 recovered; 1 file with syntax errors)
  vue: tags are written both ways (10 PascalCase, 2 kebab-case).
  web-components: 1 instance (1 ds; 1 file with syntax errors)
  1 file has syntax errors; see diagnostics.jsonl.
  Token coverage 41.7% (color 75.0%, spacing 0.0%, type 100.0%, radius 50.0%, shadow 0.0%); 7 hardcoded values, 2 unresolved; see values.jsonl.

Scanned 1 repo. Results are in results/web-vue.
Scanning 1 repo into results/web-angular.

web-angular: 10 files (angular 10, web-components 10)
  angular: 16 instances (16 ds, 1 recovered; 1 file with syntax errors)
  web-components: 1 instance (1 ds; 1 file with syntax errors)
  1 file has syntax errors; see diagnostics.jsonl.
  Token coverage 33.3% (color 33.3%, spacing 50.0%, type 0.0%); 4 hardcoded values, 1 unresolved; see values.jsonl.

Scanned 1 repo. Results are in results/web-angular.
Scanning 1 repo into results/web-components.

web-components: 8 files (web-components 8)
  web-components: 8 instances (8 ds)
  Token coverage 40.0% (color 50.0%, spacing 0.0%, type 100.0%); 3 hardcoded values, 1 unresolved; see values.jsonl.

Scanned 1 repo. Results are in results/web-components.
```

Each repo gets the same lines as in [step 4](#4-scan-one-repo). A repo that fails, such as one with a broken config, says why on its own; the loop goes on to the next. See [Review the results](scan.md#review-the-results).

## 6. Read the results folder

Each repo's results folder holds a folder named after the repo, and `summary.json`:

<!-- audit-guide: run -->
```console
$ ls results results/web-react results/web-react/web-react
results:
mobile-rn
web-angular
web-components
web-react
web-vue

results/web-react:
summary.json
web-react

results/web-react/web-react:
diagnostics.jsonl
files.jsonl
instances.jsonl
snapshot.json
values.jsonl
```

| File | What it holds | In depth |
| --- | --- | --- |
| `summary.json` | The scan as a whole: whether the repo was scanned or failed, and its token coverage. | [`summary.json`](scan.md#summaryjson) |
| `<repo>/snapshot.json` | The repo's totals: instances by entry, the uses of each component, versions installed and token coverage. | [`snapshot.json`](scan.md#snapshotjson) |
| `<repo>/instances.jsonl` | Every design system and unresolved instance: file, line, component and props. | [`instances.jsonl`](scan.md#instancesjsonl) |
| `<repo>/files.jsonl` | Every file read, and the entries it was read for. | [`files.jsonl`](scan.md#filesjsonl) |
| `<repo>/diagnostics.jsonl` | Warnings, such as files with syntax errors and files that couldn't be read. | [`diagnostics.jsonl`](scan.md#diagnosticsjsonl) |
| `<repo>/values.jsonl` | Every hardcoded and unresolved style value, with the token suggested in its place. | [`values.jsonl`](scan.md#valuesjsonl) |

The reports in the next step are built from these files. Keep them with the reports: they're the evidence behind each number.

## 7. Write the reports

Write the reports of each repo's scan:

<!-- audit-guide: run -->
```console
$ for repo in web-react mobile-rn web-vue web-angular web-components; do hydrometer report results/$repo; done
Wrote 2 reports of the scan of 24 Dec 2026, 23:46 UTC:
  results/web-react/reports/2026-12-24T234653Z.html (215 KB)
  results/web-react/reports/2026-12-24T234653Z-web-react.html (209 KB)
Wrote 2 reports of the scan of 24 Dec 2026, 23:46 UTC:
  results/mobile-rn/reports/2026-12-24T234653Z.html (201 KB)
  results/mobile-rn/reports/2026-12-24T234653Z-mobile-rn.html (198 KB)
Wrote 2 reports of the scan of 24 Dec 2026, 23:46 UTC:
  results/web-vue/reports/2026-12-24T234654Z.html (204 KB)
  results/web-vue/reports/2026-12-24T234654Z-web-vue.html (202 KB)
Wrote 2 reports of the scan of 24 Dec 2026, 23:46 UTC:
  results/web-angular/reports/2026-12-24T234654Z.html (203 KB)
  results/web-angular/reports/2026-12-24T234654Z-web-angular.html (201 KB)
Wrote 2 reports of the scan of 24 Dec 2026, 23:46 UTC:
  results/web-components/reports/2026-12-24T234654Z.html (200 KB)
  results/web-components/reports/2026-12-24T234654Z-web-components.html (197 KB)
```

Each repo gets two reports: one of the scan, and one of the repo alone. Open the first in a browser. Each report is one HTML file that works offline, so you can send it to the client as it is. Reports are never overwritten: a later scan into the same folder gets its own, beside the old ones, so the client can see change over time. See [Write reports with `hydrometer report`](report.md).

## What to tell the client

Most numbers are exact counts. These need a sentence of context:

| What you see | What it means | What to tell the client |
| --- | --- | --- |
| **Unresolved instances** (`1 unresolved`) | A component chosen while the code runs, such as `const Comp = flag ? Card : Alert`. Hydrometer reads code without running it, so it can't know which. | They're counted apart, as unresolved, not as the design system's. A few are normal; many mean the design system's numbers are less certain. |
| **Files with syntax errors and their recovered instances** (`1 recovered; 1 file with syntax errors`) | Hydrometer couldn't fully parse a file, usually syntax its parser doesn't know, such as Flow. It still counted the components it found, marked `recovered`. | The counts include them. Where the share of recovered instances is large, the numbers for those files may be incomplete. See [Files with syntax errors](parsing.md#files-with-syntax-errors). |
| **Files that couldn't be read** (`2 files couldn't be read`) | Files that aren't UTF-8 text, or that the account running the scan can't read. They're skipped. | Their components aren't counted. Name the files, from `diagnostics.jsonl`. See [Files that can't be read](parsing.md#files-that-cant-be-read). |
| **Tags that match no component** (`2 Angular tags don't match a component`) | Angular or web component tags that nothing names: not the repo's own components, the catalog, the manifest or the imports. | They're counted as unresolved. If they're the design system's, add them to the catalog and scan again. See [Review the component catalog](catalog.md). |

The report shows a note wherever a number is missing, and says why. See [When numbers are missing](report.md#when-numbers-are-missing).

## Glossary

| Term | Meaning |
| --- | --- |
| **Instance** | One use of a component in the code, such as one `<Button>` tag. |
| **Source** | Where an instance's component comes from: `ds`, the design system, or `unresolved`, not known without running the code. See [Count React components](react.md). |
| **Entry** | One item under `platforms` in the config, such as `react`. The terminal and the results count each entry apart. |
| **Catalog** | `ds-components.json`: the design system's components, each with one canonical name and its name on each platform. |
| **Catalog entry** | One component in the catalog, such as Button, with `react: Button` and `web-components: failte-button`. |
| **Recovered** | An instance from a file with syntax errors. It's counted, but less certain. |
| **Token coverage** | The part of the style values that use the design system's tokens rather than a hardcoded value. See [Measure token coverage](tokens.md). |

## Troubleshooting

**`init` lists candidate packages and stops.** It needs to know which packages are the design system's. Run it again with `--ds` and the packages it marked `*`. See [Choose the design system packages](init.md#choose-the-design-system-packages) and [Troubleshooting in `init`](init.md#troubleshooting).

**`init` says a package is not installed, and doesn't write `ds-components.json`.** The repo's dependencies aren't installed, so the design system's components can't be read. Run `npm install` in the repo, then `init` again with `--force`. See [Troubleshooting in `init`](init.md#troubleshooting).

**A platform has `0` files, or far fewer instances than expected.** Its `paths` match nothing, or the design system's package name is missing from `packages`, so its components aren't counted as the design system's. See [Troubleshooting in `scan`](scan.md#troubleshooting).

**Many files have syntax errors.** The repo probably uses syntax the parser doesn't support, such as Flow. The instances are still counted, marked `recovered`. See [Files with syntax errors](parsing.md#files-with-syntax-errors) and [Troubleshooting in how Hydrometer reads JavaScript and TypeScript](parsing.md#troubleshooting).

**`Has uncommitted changes`.** The repo has changes that aren't committed, such as `init`'s files. The results still count what's on disk. Commit, or say so in the audit. See [Review the results](scan.md#review-the-results) and [Troubleshooting in `scan`](scan.md#troubleshooting).

**`hydrometer scans one repo at a time, and was given <n>.`** The scan was given several repos. Scan each into its own results folder, as in [step 5](#5-scan-the-other-repos). See [Troubleshooting in `scan`](scan.md#troubleshooting).

**The report already exists, and nothing was written.** Each scan gets one set of reports. Scan again for new numbers, or pass `--force` to write new reports of the same scan. See [Troubleshooting in `report`](report.md#troubleshooting).
