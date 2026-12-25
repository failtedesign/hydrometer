# How Hydrometer reads JavaScript and TypeScript

Hydrometer reads a repo's JavaScript and TypeScript with one parser, the TypeScript 6.0.3 parser bundled inside the CLI. Every built-in adapter and the component catalog read code with it, so a file is read the same way whichever platform it belongs to. Nothing is installed alongside it: the CLI has no runtime dependencies.

This page is for consultants reading scan results and for engineers wondering why a file was read the way it was. It covers:

- [Before you start](#before-you-start)
- [Which files are read](#which-files-are-read)
- [Files with syntax errors](#files-with-syntax-errors)
- [Files that can't be read](#files-that-cant-be-read)
- [Examples](#examples)
- [Troubleshooting](#troubleshooting)

## Before you start

- **Code is read, never run.** The parser builds a tree of each file's text. It doesn't type-check, run the code, or need the repo to compile. It doesn't need the repo's own TypeScript version either, though syntax newer than the bundled parser is reported as an error; see [Real errors, and newer syntax](#real-errors-and-newer-syntax).
- **Nothing to configure.** There are no parser options. Which folders are read is set by each entry's `paths` and by `scan.ignore`; see [Files left out](scan.md#files-left-out).
- **Vue files** are read with Vue's own template parser and this parser together; see [How Hydrometer reads Vue files](vue-parsing.md).
- **Angular templates** are read with the HTML parser from Angular's compiler; see [How Hydrometer reads Angular templates](angular-parsing.md).
- **HTML files and Lit `html` templates** are read with the same HTML parser, as plain HTML; see [How Hydrometer reads HTML files and Lit templates](web-components-parsing.md).
- **Adapters written in other languages** bring their own parser and follow the same rules for syntax errors and unreadable files.

> **Status:** [`hydrometer init`](catalog.md) reads design system packages with the parser, and [`hydrometer scan`](scan.md) counts components on every platform with it; see [Count React components](react.md), [Count React Native components](react-native.md), [Count Vue components](vue.md), [Count Angular components](angular.md) and [Count web components](web-components.md).

## Which files are read

| Extension | Read as | JSX |
| --- | --- | --- |
| `.js`, `.mjs`, `.cjs` | JavaScript | Yes |
| `.jsx` | JavaScript | Yes |
| `.ts`, `.mts`, `.cts` | TypeScript | No |
| `.tsx` | TypeScript | Yes |
| `.d.ts`, `.d.mts`, `.d.cts` | TypeScript declarations | No |

JSX is read in every JavaScript file, as bundlers such as Vite and webpack do, so older React apps with JSX in `.js` files are read in full.

In a `.ts` file, `<Button />` is a syntax error, because TypeScript reads `<` there as the start of a cast such as `<any>value`. TypeScript itself rejects JSX in `.ts` files, so this only happens in a file that wouldn't build.

Which extensions an adapter reads is up to the adapter. The React adapter, for example, reads all of these except declarations, because declarations describe components and never use them. The catalog reads declarations to find what a design system package exports.

## Files with syntax errors

**A syntax error never drops a file.** The parser recovers from the error and keeps reading, and the components after the error are almost always still found. A file with errors is read and its instances are counted.

In committed code, a syntax error usually means one of these, not broken code. The team's own build would fail on broken code.

- **Syntax the parser doesn't know:** Flow types such as `{| a: string |}`, or a Babel plugin such as the pipeline operator `x |> f`.
- **A file that isn't really JavaScript:** a template with placeholders such as `{{ CONFIG }}`.
- **Work in progress:** a local folder scanned with unsaved or half-finished changes, or leftover git merge markers (`<<<<<<<`).

Hydrometer's tests check that every component after each of those errors is still found. The same goes for a missing `}`, a stray character, an unclosed string, and a tag left open, such as `<Card>` with no `</Card>`.

**What can be off.** Near the error, the parser can only guess what was meant. After a tag left open, such as `<Card>` with no `</Card>`, the rest of the file can be read as that tag's children: components there are still found with the right file, line, props and source, but a `createElement` call or a local component declared there can be missed. A prop next to a stray character may be missing. In a merge conflict, only the first side, above `=======`, is read. So:

- Every instance from a file with syntax errors has `"recovered": true` in `instances.jsonl`. They're counted in every total; the flag says they're less certain.
- The file gets one warning in `diagnostics.jsonl`, at its earliest error:

  ```json
  {"level":"warning","message":"apps/web/src/legacy.js:3:19: Expression expected. (2 syntax errors). Instances in this file are counted but may be incomplete.","file":"apps/web/src/legacy.js","line":3,"column":19}
  ```

- Each entry's line in the terminal adds its recovered instances and files with syntax errors, as in `react: 36 instances (21 ds, 10 local, 4 third-party, 1 unresolved, 1 recovered; 1 file with syntax errors)`, and `snapshot.json` gives them in `notCounted`; see [`snapshot.json`](scan.md#snapshotjson). Then the terminal prints one line for the repo, not one per file: `3 files have syntax errors; see diagnostics.jsonl.`, and one for markup problems: `1 file has markup problems that may be misread; see diagnostics.jsonl.` When a quarter or more of the files read have errors, it adds `The repo may use syntax the parser doesn't support, such as Flow.`
- None of this changes the exit code.

Lines and columns count from 1, as editors do. A byte order mark at the start of a file isn't counted.

### Real errors, and newer syntax

A syntax error Hydrometer reports is one TypeScript's own parser reports: the parser is TypeScript's, not a copy. Type errors aren't syntax errors and are never reported. The same goes for Vue's and Angular's templates, read with their own parsers.

Markup the framework accepts but that is likely not what was meant, such as an Angular element without its end tag or any broken HTML, which browsers accept, isn't a syntax error. It gets its own warning, ending `This isn't a syntax error, but instances in this file may be misread.`, and is counted under `markupProblemFiles`, not `syntaxErrorFiles`. See [Markup problems](vue-parsing.md#markup-problems) for Vue, [Files with syntax errors](angular-parsing.md#files-with-syntax-errors) for Angular and [Files with syntax errors](web-components-parsing.md#files-with-syntax-errors) for HTML and Lit.

The parser is TypeScript 6.0.3. Syntax added to TypeScript or JavaScript after it is reported as an error, even though the repo's own TypeScript builds it. If the first warnings point at syntax that's new, that's the cause: the instances are still counted, marked `recovered`.

The samples' syntax errors are there on purpose, to check recovery, and each is also a real error. A test parses every sample app file with TypeScript, Vue's and Angular's own parsers, separately from Hydrometer, and checks that the files they reject are exactly the files marked `recovered=true` and the files Hydrometer reports.

## Files that can't be read

Only a file that can't be read at all is skipped. The reasons are:

| Reason | What it means |
| --- | --- |
| `permission denied` | The account running the scan can't read the file. |
| `not UTF-8 text` | The file isn't UTF-8, for example a UTF-16 file saved by some Windows editors, or a binary file with a `.js` name. |
| `the file does not exist` | The file was removed while the scan ran. |
| `it is a folder` | A folder's name ends in one of the extensions above, such as `vendor.js/`. |

Each skipped file gets a warning in `diagnostics.jsonl` with its `file` and the reason, and the scan goes on:

```json
{"level":"warning","message":"apps/web/src/legacy.js: not UTF-8 text, so it was skipped.","file":"apps/web/src/legacy.js","entry":"react","adapter":"react"}
```

The terminal sums them up in one line per repo, such as `2 files couldn't be read; see diagnostics.jsonl.` The exit code doesn't change.

## Examples

**A Flow codebase.** Most files in a repo start with `// @flow` and use exact object types. Every file with Flow-only syntax has errors, but its components are still counted, marked `"recovered": true`. Because a quarter or more of the files have errors, the terminal adds the hint about unsupported syntax, which tells you the counts are complete but less certain than usual.

**A merge left half done.** One file still has `<<<<<<<`, `=======` and `>>>>>>>` lines. The components above `=======` are counted, the ones between `=======` and `>>>>>>>` aren't, and the rest of the file is read as usual. The file's warning points at the `<<<<<<<` line. Fix the merge and scan again for exact counts.

**JSX in a `.ts` file.** `export const A = () => <Button />;` in `a.ts` has syntax errors, and `Button` isn't found. Rename the file to `.tsx`, which the project would need anyway for TypeScript to build it.

## Troubleshooting

**A file's components are missing.** Check that its extension is in [Which files are read](#which-files-are-read) and that the adapter reads it. Then check that it isn't left out by `scan.ignore`; see [Files left out](scan.md#files-left-out).

**Many files have syntax errors.** Look at the first few warnings in `diagnostics.jsonl`. If they point at type annotations or unusual operators, the repo uses Flow or a Babel plugin. The counts include those files, so treat recovered instances as close but not exact.

**`not UTF-8 text`.** Re-save the file as UTF-8 in your editor. If it's a generated or binary file, add it to `scan.ignore`.

**`permission denied`.** Run the scan as an account that can read the repo, or check the file's permissions with `ls -l`.
