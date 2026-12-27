# Write HTML reports with `hydrometer report`

`hydrometer report` turns the results of a scan into HTML reports you can send to a client. Each report is one file that opens in any browser, offline, with nothing to install. Every run writes a report of the scan and one for its repo, and keeps the reports of earlier scans.

This page covers:

- [Before you start](#before-you-start)
- [Quick start](#quick-start)
- [Options and exit codes](#options-and-exit-codes)
- [The reports it writes](#the-reports-it-writes)
- [What each report shows](#what-each-report-shows)
- [Links to files](#links-to-files)
- [Large repos](#large-repos)
- [Review the report](#review-the-report)
- [Examples](#examples)
- [Troubleshooting](#troubleshooting)

## Before you start

- **Node 22 or later.**
- **A results folder from `hydrometer scan`.** `report` reads what [`scan`](scan.md) wrote: `summary.json`, and the repo's `snapshot.json`, `instances.jsonl`, `diagnostics.jsonl` and `values.jsonl`. It doesn't scan anything itself, and it doesn't need the repo.
- **Nothing else.** `report` works offline, like every command: it makes no network calls, and the reports it writes make none either. See [Working offline](scan.md#working-offline).

> **Install:** `npm install -g hydrometer`, or run it without installing with `npx hydrometer`. See [Install Hydrometer](install.md).

## Quick start

1. Scan a repo. This writes `scan-results/` in the current folder:

   ```bash
   hydrometer scan samples
   ```

2. Write the reports:

   ```bash
   hydrometer report scan-results
   ```

   ```text
   Wrote 2 reports of the scan of 15 Dec 2026, 21:59 UTC:
     scan-results/reports/2026-12-15T215952Z.html (233 KB)
     scan-results/reports/2026-12-15T215952Z-samples.html (227 KB)
   ```

3. Open `scan-results/reports/2026-12-15T215952Z.html` in a browser. To send it to a client, attach the file: it has everything in it.

## Options and exit codes

```text
hydrometer report <results-folder> [options]
```

| Option | Description |
| --- | --- |
| `--force` | Write new reports for a scan that already has them, beside the old ones. See [Never overwritten](#never-overwritten). |
| `-h`, `--help` | Show help for `report`. |

| Code | Meaning |
| --- | --- |
| `0` | The reports were written, or the scan already had them. |
| `1` | Nothing was written: the folder isn't a results folder, holds results this version can't read, or an option was wrong. The reason is printed to stderr. |

## The reports it writes

`report` reads the **last scan** in the folder: `summary.json`, and the repo whose `snapshot.json` has the same `scannedAt`. A results folder can still hold the folder of an older scan of another repo, because each scan replaces only its own repo's folder; that one is left out. To report on several repos, scan each into its own results folder and report on each; see [Examples](#examples).

Each run writes into `<results-folder>/reports/`:

| File | What it is |
| --- | --- |
| `2026-12-15T215952Z.html` | The **scan report**: the summary, then a section for the repo. Named after the time the scan started, in UTC. |
| `2026-12-15T215952Z-samples.html` | The **repo report**, named after the repo's results folder: the same sections, for the repo alone, without the summary. |

The two link to each other: the repo's name in the scan report opens the repo report, and the repo report links back.

A report is one HTML file with all its styles, fonts, logos and its script inside it. It loads nothing: no fonts, scripts, styles or images from anywhere else, and its content security policy stops it from trying. So it opens the same offline, attached to an email, or from a shared drive.

### How it looks

Reports use the Hydrometer design system, as its website does: its colors, its type (Bricolage Grotesque for headings, Inter for text, JetBrains Mono for code) and its logo. They have a Light and a Dark theme, and follow the reader's system: a reader whose computer is set to Dark sees the Dark theme. A printed report is always Light.

The fonts are embedded in each report, which adds about 150 KB, so a report reads the same on any computer, offline. Every color pair in both themes reaches WCAG AA contrast: 4.5:1 for text and 3:1 for chart bars and the focus ring.

### Never overwritten

Each scan replaces its results, so the reports are what keep a scan's numbers. `report` never overwrites one. When the scan already has reports, it writes nothing and says where they are:

```text
The scan of 15 Dec 2026, 21:59 UTC already has reports, so nothing was written:
  scan-results/reports/2026-12-15T215952Z.html
  scan-results/reports/2026-12-15T215952Z-samples.html
Pass --force to write new ones beside them.
```

With `--force`, the new reports get `-2`, then `-3`, after the time: `2026-12-15T215952Z-2.html` and `2026-12-15T215952Z-2-samples.html`. Use it after upgrading Hydrometer, to see the same scan in a newer report.

`scan` never touches `reports/`. A repo whose name would be `reports` gets the results folder `reports-2` instead.

## What each report shows

A report is written for the person the audit is for, as well as for whoever runs it. It opens with **key findings** in plain words, shows the main numbers as **charts**, starts each section with a sentence saying what it shows and how to read it, and keeps the long detail **collapsed** until it's opened.

The scan report has these sections, in this order. The repo report has the same ones for its repo, apart from the summary.

| Section | What it shows | From |
| --- | --- | --- |
| **Key findings** | What stands out, in sentences, each linking to the section it comes from. See [Key findings](#key-findings). | Every file below |
| **Summary** | Repos scanned and failed, and a line for the repo with its status, files, instances and commit. | `summary.json`, `snapshot.json` |
| **Most used components** | Each design system component's uses, by its name on each platform, most used first. | `components` in `snapshot.json` |
| **Token coverage** | A chart of the coverage of each category: color, spacing, type, radius and shadow. Then the coverage of the repo and of each entry, with its token uses, hardcoded and unresolved values. The scan report ends it with **Hardcoded values by suggested token**, collapsed: each token, its value and how many values could use it. A repo whose coverage wasn't measured has a note saying why. See [Measure token coverage](tokens.md). | `tokenCoverage` in `snapshot.json`, `values.jsonl` |
| **Repo** | What was scanned, its status, `Scanned` or `Failed` with its error, config, commit, remote, folder in the repo, files and instances. In the scan report, the repo's section is collapsed. | `snapshot.json` |
| **Unresolved instances** | Each instance whose component can't be known without running the code, with its file and line. | `instances.jsonl` |
| **Files with syntax errors or markup problems** | Each file, its first problem, and how many of its instances were recovered, by component. | `diagnostics.jsonl`, `instances.jsonl` |
| **Unreadable files** | Each file that couldn't be read, and why. | `diagnostics.jsonl` |
| **Hardcoded style values** | Every hardcoded value, grouped by the token suggested for it, with the way to write the token, such as `var(--failte-space-2)`. Open a token to list its values, each with its file, line, property, value and how close the match is: `exact`, `nearest, ΔE 0.2` or `nearest, +1px`. Values with no suggestion come last, by category. Only when token coverage was measured. | `values.jsonl` |
| **Unresolved style values** | Each variable whose value couldn't be found in the repo, with its file, line, property and category. Only when token coverage was measured. | `values.jsonl` |
| **Every instance by component** | Every instance, grouped by component and source. Open a group to list its instances, each with its file, line, platform, entry and notes, such as `as DSButton`, `wraps Button`, `guessed` or `recovered`. | `instances.jsonl` |

The last six sections are collapsed, with their counts in their headings, such as **Unresolved instances (2)**. Click a heading to open it. They open without JavaScript; a link to one, such as from the key findings, opens it too.

Every table sorts by any column: click its heading, and click again to reverse. Percentages have one decimal place in tables, such as `85.1%`, and are whole in the findings and charts, such as `85%`.

### Key findings

The key findings are worked out from the results, never written by hand, so they're the same every time for the same scan. Each is left out when it has nothing to say: a scan with no hardcoded values has no finding about them. For the samples they read:

```text
Button, FailteButton and ftng-button are the most used design system components, with 7 uses each.
37% of the style values counted use design tokens, across 1 repo. The lowest is shadow, at 0%; the highest is radius, at 60%.
The most-used hardcoded value is #5c5770, written 4 times in 1 repo; the token color.text.muted has the same value.
2 instances (in samples) are unresolved: their component can't be known without running the code.
3 files (in samples) have syntax errors or markup problems. They were still read, but some of their instances may be missing or misread.
```

| Finding | Given when |
| --- | --- |
| The most used design system components, with their uses | Any design system component was used. |
| The share of style values that use design tokens, and the categories with the lowest and highest | Token coverage was measured, and a style value was counted. See [Measure token coverage](tokens.md). |
| The hardcoded value written most often, and the token with its value or the nearest one | Any value is hardcoded. |
| A failed repo, unresolved instances, instances matched only by Angular's naming convention, and files with syntax errors or markup problems | Any of them happened: they make the numbers less certain. See [The naming convention is a guess](angular.md#the-naming-convention-is-a-guess). |

### Charts

The charts are drawn inside the report as SVG, so it stays one file that works offline and without JavaScript. Each has its numbers written beside its bars, a text alternative that screen readers read out with every number, and its table right below it, so the chart doesn't depend on telling colors apart.

For the samples, the token coverage chart reads:

```text
Color     50% (18 of 36)
Spacing   29% (10 of 34)
Type      26% (6 of 23)
Radius    60% (6 of 10)
Shadow    0% (0 of 4)
```

The files with syntax errors read:

```text
Where                                                     Kind           First problem                                  Recovered instances
apps/web-angular/src/app/promo/promo.component.html:2:3  Syntax errors  Opening tag "div" not terminated. (1 syntax error).  1: ftng-card
apps/web-react/src/pages/Promo.tsx:5:22                  Syntax errors  Expression expected. (1 syntax error).               1: Alert
apps/web-vue/src/components/PromoCard.vue:7:5            Syntax errors  Element is missing end tag. (1 syntax error).        1: FailteCard
```

### When numbers are missing

A report says why a number is missing, in a note where the number would be:

| Note | Why | What to do |
| --- | --- | --- |
| `Not in a git repo, so the commit is unknown and files aren't linked.` | The scanned folder isn't in a git repo. | Scan a git checkout, or a git URL. |
| `Files aren't linked: only GitHub, GitLab and Bitbucket remotes are ...` | The remote is on another host. | Nothing: file paths are still shown. |
| `<repo>: token coverage wasn't measured. <reason>` | The config has no `tokens` key, or its tokens files couldn't be read. | Add the `tokens` key. See [Measure token coverage](tokens.md). |
| `The repo had uncommitted changes when it was scanned, so linked files may not match what was counted.` | The scan warned about changes not committed. | Commit, then scan again. |

A failed repo shows its error in its section, and is left out of every number, as in `summary.json`.

## Links to files

When a repo's `origin` remote is on GitHub, GitLab or Bitbucket, every file and line in its sections links to that file on the host, **at the scanned commit**, so the link shows the code as it was counted even after the repo moves on. The commit links to the commit's page.

| Host | Recognized by | A file link |
| --- | --- | --- |
| GitHub | `github.com` | `https://github.com/failte/web/blob/<commit>/src/App.tsx#L12` |
| GitLab | a host name with a `gitlab` part, so self-hosted GitLab such as `gitlab.failte.dev` works | `https://gitlab.failte.dev/design/web/-/blob/<commit>/src/App.vue#L3` |
| Bitbucket | `bitbucket.org` | `https://bitbucket.org/failte/web/src/<commit>/src/App.tsx#lines-7` |

Remotes can be `https://`, `ssh://` or scp-style, such as `git@github.com:failte/web.git`. Other hosts get no links, with a note.

**A folder inside a bigger repo** is linked through its path in the repo. `samples/` is a folder in this repo, so its snapshot has `"pathInRepo": "samples/"`, and `apps/web-react/src/pages/Promo.tsx` links to `.../blob/<commit>/samples/apps/web-react/src/pages/Promo.tsx#L5`. Snapshots written before `schemaVersion` 1.1 don't have `pathInRepo`; their links assume the folder is the repo's root, with a note, so scan again if they're wrong.

Links open the host's page, so the reader needs access to the repo on that host. The report itself still makes no requests.

## Large repos

Every report starts at about 200 KB, most of it the embedded fonts. The report holds every instance, so its size grows with the repo. Each instance is kept as compact data rather than as table rows, and each file path is stored once, so an instance takes about 30 bytes: a repo with 20,000 instances in 50 files gives a report of about 600 KB. A component's instances are drawn only when you open it, so even a large report opens quickly. The terminal gives each file's size.

Printing draws and opens everything first, so a printed report of a large repo can run to many pages. Print the repo report rather than the scan report to keep it a little shorter.

## Review the report

1. **Read the key findings.** They're what the client reads first, so check each one is right and that its link lands on the section it comes from.
2. **Read the notes.** Each one is a number the report couldn't give, and what to do about it.
3. **Check the summary for a failed repo.** It's in no number. Fix it and scan again; the report of the new scan is a new file.
4. **Check unresolved and guessed instances, and files with syntax errors.** They're what the scan was least sure about. Many guessed Angular instances usually mean the catalog has no Angular names for the entry. A large share of files with errors usually means syntax the parser doesn't know; see [the parsing guide](parsing.md#files-with-syntax-errors).
5. **Open a few instance links.** They should land on the component on the scanned commit. If they land on the wrong file, the folder may have moved in the repo since the scan.
6. **Look at it in both themes.** Switch your system between Light and Dark: the report follows.
7. **Print to PDF to check how it reads on paper,** if the client will print it. Printing opens every collapsed section first, and always uses the Light theme.

## Examples

**Scan several repos, each into its own results folder, then write their reports:**

```bash
hydrometer scan ./web --out results/web && hydrometer report results/web
hydrometer scan ./mobile --out results/mobile && hydrometer report results/mobile
hydrometer scan https://github.com/failte/admin.git --out results/admin && hydrometer report results/admin
```

**Report each night:**

```bash
hydrometer scan ./web --out /audits/failte-web && hydrometer report /audits/failte-web
```

`/audits/failte-web/reports/` then holds a scan report and a repo report for each night: each scan replaces the results, never the reports.

**Write a newer report of an old scan after upgrading:**

```bash
hydrometer report results --force
```

## Troubleshooting

**`<folder> has no summary.json, so it doesn't hold a scan's results. Run scan with --out <folder> first.`**
The folder isn't a results folder, or the scan didn't finish. Pass the folder `scan` wrote, `scan-results` unless you gave `--out`.

**`<file> has schemaVersion "2.0", which this version of the scanner can't read.`**
A newer Hydrometer wrote the results. Upgrade, or scan again with this version.

**`<file> has no schemaVersion, so an older scanner wrote it.`**
The results are from before `snapshot.json` had a version, when each repo had a `repo.json`. Scan again.

**A repo is missing from the report.**
It wasn't in the last scan: `report` shows only the repo whose `snapshot.json` has the same `scannedAt` as `summary.json`. Scan each repo into its own results folder with `--out`, and report on each.

**The scan already has reports, but you changed something.**
Changing the config or the code needs a new scan, which gets its own reports. `--force` only writes the same scan again.
