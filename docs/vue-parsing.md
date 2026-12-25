# How Hydrometer reads Vue files

Hydrometer reads Vue single-file components (`.vue` files) with two parsers, both bundled inside the CLI:

- **The `<template>`** is read with Vue's own template parser, `@vue/compiler-dom` 3.5.47. It's the parser Vue's build tools use, so a template is split into tags the same way Vue splits it.
- **The `<script>` and `<script setup>` blocks** are read with the TypeScript parser that reads every other JavaScript and TypeScript file. See [How Hydrometer reads JavaScript and TypeScript](parsing.md).

Nothing is installed alongside them: the CLI still has no runtime dependencies. Vue's license ships next to the parser in `vendor/vue-compiler-dom-LICENSE.txt`.

This page is for consultants reading scan results from Vue repos and for engineers wondering why a `.vue` file was read the way it was. It covers:

- [Before you start](#before-you-start)
- [What is read from a .vue file](#what-is-read-from-a-vue-file)
- [Attributes](#attributes)
- [Positions](#positions)
- [Vue 2 syntax](#vue-2-syntax)
- [Templates that aren't read](#templates-that-arent-read)
- [Scripts that aren't read](#scripts-that-arent-read)
- [Files with syntax errors](#files-with-syntax-errors)
- [Files that can't be read](#files-that-cant-be-read)
- [Examples](#examples)
- [Troubleshooting](#troubleshooting)

> **Status:** this is the parser the Vue adapter uses. For what a scan counts in Vue files, see [Count Vue components](vue.md).

## Before you start

- **Code is read, never run.** Templates aren't compiled and scripts aren't type-checked. The repo doesn't need to build, and its own Vue version doesn't matter, except that template syntax newer than the bundled parser is reported as an error; see [Files with syntax errors](#files-with-syntax-errors).
- **Nothing to configure.** There are no parser options. Which files are read is set by each entry's `paths` and by `scan.ignore`; see [Files left out](scan.md#files-left-out).
- **Vue 2 and Vue 3 are read the same way.** See [Vue 2 syntax](#vue-2-syntax).

## What is read from a .vue file

| Block | Read? | How |
| --- | --- | --- |
| `<template>` | Yes, the first one | Vue's template parser. Every tag is found, however deeply nested. |
| `<template lang="html">` | Yes | The same as no `lang`. |
| `<template lang="pug">` or any other language | No | See [Templates that aren't read](#templates-that-arent-read). |
| `<template src="./card.html">` | No | See [Templates that aren't read](#templates-that-arent-read). |
| `<script>`, `<script setup>` | Yes, each one | As JavaScript with JSX, like a `.js` file. |
| `<script lang="ts">` | Yes | As TypeScript. |
| `<script lang="tsx">`, `<script lang="jsx">` | Yes | As TypeScript or JavaScript with JSX. |
| `<script lang="coffee">` or any other language | No | See [Scripts that aren't read](#scripts-that-arent-read). |
| `<script src="./x.js">` | No | The file it loads is read on its own, if an entry covers it. |
| `<style>`, custom blocks such as `<i18n>` | No | They never hold components. |

**Tags are found wherever they are in the template:** inside `v-if`, `v-else` and `v-for`, inside slots (`<template #row>` and `<slot>` fallbacks) and inside nested `<template>` tags. Tags in HTML comments, `<!-- <Card /> -->`, aren't found.

**Each tag is one of four kinds**, as Vue sees it:

| Kind | Examples |
| --- | --- |
| Component | `<FailteCard>`, `<failte-modal>`, `<component :is="current">` |
| Element | `<div>`, `<span>`, `<svg>` |
| Template | `<template #row>`, `<template v-if="...">` |
| Slot | `<slot name="footer">` |

Both spellings of a component are found: `<FailteModal>` and `<failte-modal>`. Which design system component a tag is, and whether it's registered, is the Vue adapter's job.

## Attributes

Each tag keeps its attributes as written, in order. Values are kept as text: expressions aren't evaluated, and entities such as `&amp;` aren't decoded.

| Written | Kind | What's kept |
| --- | --- | --- |
| `title="Accounts"` | Static | The name and the value. |
| `disabled` | Static | The name, with no value. |
| `:open="isOpen"`, `v-bind:open="isOpen"` | Bound | The name `open`, the expression `isOpen` and any modifiers, such as `.camel`. |
| `:[key]="value"` | Bound | No name, because it's only known when the app runs. |
| `v-bind="rest"` | Spread | The expression: every property of `rest` becomes a prop. |
| `@click.stop="go"`, `v-on:click="go"` | Event | The name `click`, the expression and the modifiers. |
| `v-on="handlers"` | Event | No name. |
| `:is="current"` on `<component>` | Bound | The name `is` and the expression. |
| `v-model`, `v-if`, `v-for`, `v-slot:item`, any other `v-` | Directive | The name without `v-`, its argument, expression and modifiers. |

## Positions

Every tag, attribute and script node is at its line and column in the `.vue` file, not in its block. So `instances.jsonl` and `diagnostics.jsonl` point at the line you see in your editor. Lines and columns count from 1. Windows line ends (CRLF) are counted as one line break, and a byte order mark at the start of the file isn't counted.

## Vue 2 syntax

Vue 2 templates are read in full. These are valid in Vue 2 but not in Vue 3, and none of them stop a tag being found:

- **Filters:** `:amount="total | currency"`. The expression is kept as written.
- **`slot-scope`:** `<template slot="row" slot-scope="{ item }">`. It's kept as two static attributes.
- **`.sync`:** `:visible.sync="shown"`. It's a bound attribute with the modifier `sync`.

## Templates that aren't read

A template written in another language, such as `<template lang="pug">`, or loaded from another file with `src`, isn't read: its tags aren't counted. The scripts in the file are still read.

The file gets one warning in `diagnostics.jsonl`:

```json
{"level":"warning","message":"apps/web/src/Card.vue: the template is written in pug, so its tags aren't counted.","file":"apps/web/src/Card.vue"}
{"level":"warning","message":"apps/web/src/Card.vue: the template is loaded from ./card.html, so its tags aren't counted.","file":"apps/web/src/Card.vue"}
```

The warning doesn't change the exit code.

## Scripts that aren't read

A script block in a language other than JavaScript or TypeScript, such as `<script lang="coffee">`, isn't read. A block with no `lang` is JavaScript, as in Vue's own tools. The template and the other scripts in the file are still read, but the imports in that block aren't, so the components it imports can't be traced to the design system.

The file gets one warning in `diagnostics.jsonl`, covering every such block:

```json
{"level":"warning","message":"apps/web/src/Card.vue: the script is written in coffee, so its imports aren't read.","file":"apps/web/src/Card.vue"}
```

The warning doesn't change the exit code.

## Files with syntax errors

As with JavaScript, **a syntax error never drops a file.** Errors in the template and in every script are found, in file order, at their position in the `.vue` file. The file gets one warning at its earliest error, and its instances have `"recovered": true`; see [Files with syntax errors](parsing.md#files-with-syntax-errors) for the warning and the terminal summary.

The template parser recovers and keeps reading:

- **A tag left open**, such as `<Card>` with no `</Card>`, is reported at the open tag. The tags after it are still found, as its children.
- **An end tag with no start tag**, such as a stray `</div>`, is reported and skipped.

Every syntax error Hydrometer reports is one Vue's own parser, `@vue/compiler-dom` 3.5.47, reports. Template syntax added to Vue after it is reported as an error, though the repo's own Vue builds it; its instances are still counted, marked `recovered`. See [Real errors, and newer syntax](parsing.md#real-errors-and-newer-syntax).

### Markup problems

**A tag left without its `>`**, such as `<Card :x="a" <Button />`, makes Vue read the next tag as attribute names, so `Button` isn't found. Vue accepts this, so it isn't a syntax error, but the tags are likely not what was meant. Hydrometer reports it as a markup problem, at the attribute that starts with `<`, and the tags after it are found:

```text
src/App.vue:6:16: Unexpected "<" in an attribute name: a tag before it may be missing its ">". (1 markup problem). This isn't a syntax error, but instances in this file may be misread.
```

The file's instances have `"recovered": true`, and it's counted under `markupProblemFiles` in `snapshot.json`, not `syntaxErrorFiles`. A file with both gets both warnings. See [`snapshot.json`](scan.md#snapshotjson).

## Files that can't be read

The same reasons as for JavaScript files apply: `permission denied`, `not UTF-8 text`, `the file does not exist` and `it is a folder`. The file is skipped with one warning, such as `apps/web/src/Card.vue: not UTF-8 text, so it was skipped.` See [Files that can't be read](parsing.md#files-that-cant-be-read).

## Examples

**The `web-vue` sample.** In `samples/apps/web-vue/src/App.vue`, the template has `<FailteCard>` on line 12, `<failte-modal :open="open">` on line 16, and three components on line 20. All of them are found at those lines. The `<script setup lang="ts">` block is read as TypeScript, so its `import { FailteCard, FailteModal } from '@failte/ds-vue'` is at line 3, as in the editor. In `components/DynamicPanel.vue`, `<component :is="current" />` is found on line 10 with a bound `is` attribute.

**A Vue 2 app.** A table with `<template slot="row" slot-scope="{ item }"><Row :item="item" /></template>` and a price with `:amount="total | currency"` have no syntax errors, and `Row` and `Price` are found.

**A pug template.** `Card.vue` has `<template lang="pug">`. None of its tags are counted, and `diagnostics.jsonl` has `apps/web/src/Card.vue: the template is written in pug, so its tags aren't counted.` If many files use pug, their components are missing from the totals: say so in your report.

**A tag left without its `>`.** `<Card :x="a" <Button />` on line 3 gives the warning `...Card.vue:3:18: Unexpected "<" in an attribute name...`. `Card` is found and recovered; `Button` isn't.

## Troubleshooting

**A component in a template isn't found.** Check that it's in the first `<template>` block and not in a comment. Then check `diagnostics.jsonl` for a warning about the file: a pug or `src` template, a syntax error or an unreadable file.

**A component is on the wrong line.** It shouldn't be: positions are the file's. If you see this, the file may have mixed line ends; report it with the file.

**Many Vue files have warnings for pug.** Hydrometer can't read pug. Those files' components aren't in the totals; count them by hand or note the gap in the report.

**A file has a warning for its script language.** Hydrometer can't read CoffeeScript or other languages that compile to JavaScript. The file's template tags are still found, but the components imported in that script can't be traced to the design system; note the gap in the report.
