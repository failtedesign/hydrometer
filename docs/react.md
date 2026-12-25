# Count React components

When a config has an entry with the `react` adapter, [`hydrometer scan`](scan.md) counts every React component instance in the files that entry covers. It works out where each one comes from: the design system, the repo itself, another package, or unresolved. The design system and unresolved instances go to `instances.jsonl`, with each one's file, line, column and props, and their totals to `snapshot.json` and the terminal.

This page is for consultants and design system leads reading React results, and for anyone checking why a component was counted the way it was. It covers:

- [Before you start](#before-you-start)
- [Quick start](#quick-start)
- [What is counted](#what-is-counted)
- [Where each component comes from](#where-each-component-comes-from)
- [How components are named](#how-components-are-named)
- [Props](#props)
- [Files with syntax errors and files that can't be read](#files-with-syntax-errors-and-files-that-cant-be-read)
- [Examples](#examples)
- [Troubleshooting](#troubleshooting)

## Before you start

- **A config with a React entry.** [`hydrometer init`](init.md) writes one, such as `"react": { "packages": ["@failte/ds-react"], "paths": ["apps/web-react/**"] }`. An entry with another name needs `"adapter": "react"`; see [Entries and adapters](scan.md#entries-and-adapters).
- **The design system packages in `packages`.** They decide what counts as `ds`. A subpath import such as `@failte/ds-react/button` counts for `@failte/ds-react`.
- **No install needed.** The scan never reads `node_modules`, so it gives the same results whether or not the repo's dependencies are installed.

Web component tags in JSX are counted by the Web Components adapter; see [Count web components](web-components.md).

## Quick start

1. Scan the samples:

   ```bash
   hydrometer scan samples
   ```

   ```text
   samples: 63 files, 1 ignored (react 25, react-native 6, vue 18, angular 8, web-components 63)
     react: 22 instances (21 ds, 1 unresolved, 1 recovered; 1 file with syntax errors)
     ...
     3 files have syntax errors; see diagnostics.jsonl.
     Token coverage 37.4% (color 50.0%, spacing 29.4%, type 26.1%, radius 60.0%, shadow 0.0%); 67 hardcoded values, 10 unresolved; see values.jsonl.
   ```

2. Open `scan-results/samples/instances.jsonl`. Each line is one instance. This is `<FailteCard>` in `apps/web-react/src/pages/Settings.tsx`, which comes from the design system through a barrel file:

   ```json
   {"component":"Card","entry":"react","adapter":"react","platform":"react","source":"ds","file":"apps/web-react/src/pages/Settings.tsx","line":7,"column":7,"syntax":"jsx","props":{"title":"Notifications"},"alias":"FailteCard","via":["apps/web-react/src/ui/index.ts"],"repo":"samples","commit":"0660ebe35dd718a5e241127931522335a19270c3"}
   ```

3. Check the counts in `snapshot.json`:

   ```json
   "instances": {
     "react": { "ds": 21, "unresolved": 1 }
   }
   ```

Every field of an instance is described in [the adapter contract](contract.md#instance).

## What is counted

**Files.** The entry's `.js`, `.jsx`, `.mjs`, `.cjs`, `.ts`, `.tsx`, `.mts` and `.cts` files. Test, story and build files are left out by [the ignore rules](scan.md#files-left-out).

**Instances.** `line` and `column` count from 1, at the `<` of the tag or the start of the call. Each case links to a line in the samples that shows it.

| Written as | `syntax` | Sample |
| --- | --- | --- |
| A JSX tag of a component, `<Button>` or `<Button />` | `jsx` | [`App.tsx:19`](../samples/apps/web-react/src/App.tsx#L19) |
| A `createElement(Button, …)` call, with `createElement` imported from `react` | `createElement` | [`Dynamic.tsx:7`](../samples/apps/web-react/src/pages/Dynamic.tsx#L7) |
| A `React.createElement(Button, …)` call | `createElement` | [`Dynamic.tsx:12`](../samples/apps/web-react/src/pages/Dynamic.tsx#L12) |
| A tag with a dot, even when it's lowercase, as React treats it: `<motion.div>` from framer-motion is the third-party component `motion.div` | `jsx` | [`Pay.tsx:18`](../samples/apps/web-react/src/pages/Pay.tsx#L18) |

**Not counted:**

- HTML elements: lowercase tags such as `<div>`. Sample: [`AccountSummary.tsx:6`](../samples/apps/web-react/src/components/AccountSummary.tsx#L6).
- Custom elements: hyphenated tags such as `<failte-badge>`. Design system web component tags are counted by the Web Components adapter; see [Tags in other frameworks](web-components.md#tags-in-other-frameworks). Sample: [`App.tsx:23`](../samples/apps/web-react/src/App.tsx#L23).
- Fragments, `<>…</>`. Sample: [`App.tsx:45`](../samples/apps/web-react/src/App.tsx#L45).
- React's own components: `Fragment`, `Suspense`, `StrictMode` and `Profiler`. Sample: [`App.tsx:44`](../samples/apps/web-react/src/App.tsx#L44).
- A component passed as a value, as in `<Dynamic fallback={FailteCard} />`: only `Dynamic` is an instance. Sample: [`Settings.tsx:11`](../samples/apps/web-react/src/pages/Settings.tsx#L11).
- Declaration files (`.d.ts`), because they describe components and never use them. Sample: [`custom-elements.d.ts:7`](../samples/apps/web-react/src/custom-elements.d.ts#L7).

**Entries that cover the same file.** When two entries with the `react` adapter cover a file, each instance is still counted once. See [Entries and adapters](scan.md#entries-and-adapters).

## Where each component comes from

`source` says where a component comes from. It's decided from the code and the repo's own files.

| Source | When | Example |
| --- | --- | --- |
| `ds` | Imported from a package in the entry's `packages`, or a subpath of one, directly or through repo files. This holds even when the package's source is in the repo. | `import { Button } from '@failte/ds-react'` |
| `local` | Declared in the repo: at the top of a file, in another repo file, or in a workspace package, one whose `package.json` is in the repo. | `import { AccountSummary } from './components/AccountSummary'` |
| `third-party` | Imported from any other package. | `import Select from 'react-select'` |
| `unresolved` | Can't be known without running the code: a name bound inside a function, such as a parameter or `const Comp = flag ? Card : Alert`. `component` is `null`. | `createElement(Comp, null)` |

Imports are followed to where the component is declared:

- **Re-exports in repo files,** at any depth: `export { Card } from …`, renamed (`export { Card as FailteCard }`), `export * from …` and `export { default as Hero } from …`.
- **Index files and extensions:** `./ui` finds `ui/index.ts`, and `./Button.js` finds `Button.ts`, as TypeScript does.
- **Path aliases** from `compilerOptions.paths` and `baseUrl` in the `tsconfig.json` or `jsconfig.json` nearest the file, including what it `extends` within the repo. An `@/ui` import that leads to a repo folder isn't a package.
- **Workspace packages,** from their `source`, `exports`, `module` or `main` field, or an `index` file.

An import cycle stops the search, and the component counts as `local`.

## How components are named

| Field | What it is | Example |
| --- | --- | --- |
| `component` | The name the component is exported under where it's declared. | `Card`, for `import { FailteCard } from '../ui'` where `ui/index.ts` has `export { Card as FailteCard } from '@failte/ds-react'` |
| `alias` | The name the file uses, when it differs. | `FailteCard`, `DSButton` for `Button as DSButton`, or `DS.Button` for a namespace import |
| `via` | The repo files the import passed through, in order. | `["apps/web-react/src/ui/index.ts"]` |
| `parent` | For a subcomponent, the component it belongs to. Subcomponents are counted under their own name, separately from the parent. | `Modal` for `<Modal.Header>`, which has `component: "Modal.Header"` |

**Default imports** are named by the declaration they lead to in the repo: `import Hero from './Hero'`, where `Hero.tsx` has `export default function HeroBanner()`, gives `HeroBanner` with `alias: "Hero"`. When the source isn't in the repo, as for a package, or the default export is anonymous, the name the file uses is the name: `import Tooltip from '@failte/ds-react/tooltip'` gives `Tooltip`.

## Props

Each prop as written, by name:

| Written as | In `props` |
| --- | --- |
| `label="Save"`, `size={2}`, `offset={-1}`, `on={true}`, `icon={null}` | The value: `"Save"`, `2`, `-1`, `true`, `null` |
| `disabled`, with no value, in JSX | `true` |
| `onClick={() => go()}`, or any other expression | `{"expression": true}`. The source text is never stored. |
| `{...props}` | `"...": true` |

In `createElement(Button, { label: 'Save', flag })`, props come from the object: `label` is `"Save"`, and `flag` is `{"expression": true}`, because in an object it's a variable, not `true`. A props argument that isn't an object, such as `createElement(Button, props)`, is `"...": true`. Children are never props.

## Files with syntax errors and files that can't be read

A file with syntax errors is still read. Every instance in it has `"recovered": true`, and the file gets one warning in `diagnostics.jsonl` at its first error. The sample file `apps/web-react/src/pages/Promo.tsx` has one:

```json
{"level":"warning","message":"apps/web-react/src/pages/Promo.tsx:5:22: Expression expected. (1 syntax error). Instances in this file are counted but may be incomplete.","file":"apps/web-react/src/pages/Promo.tsx","line":5,"column":22,"entry":"react","adapter":"react"}
```

A file that can't be read is skipped with a warning. The terminal sums both up in one line each per repo, and neither changes the exit code. See [Files with syntax errors](parsing.md#files-with-syntax-errors) and [Files that can't be read](parsing.md#files-that-cant-be-read).

## Examples

**A barrel file.** `pages/Settings.tsx` imports `FailteCard` and `Alert` from `../ui`, whose `index.ts` re-exports them from `@failte/ds-react`. Both are `ds`, with `via: ["apps/web-react/src/ui/index.ts"]`. The card is `component: "Card"` with `alias: "FailteCard"`.

**A component chosen at runtime.** In `pages/Dynamic.tsx`, `const Comp = flag ? Card : Alert` is passed to `createElement(Comp, null)`. It's one `unresolved` instance with `component: null`, not a `Card` and an `Alert`.

**A monorepo with an internal library.** `apps/web` imports `Banner` from `@failte/shared`, whose `package.json` is in `packages/shared`. `Banner` is `local`, with `via` listing the package's index file. `Button` from `@failte/ui`, which is in the entry's `packages`, stays `ds` even though its source is in `packages/ui` too.

**A path alias.** `apps/web/tsconfig.json` extends `../../tsconfig.base.json`, which maps `@/*` to `./apps/web/src/*`. `import { Card } from '@/ui'` leads to `apps/web/src/ui/index.ts`, and from there to the design system.

## Troubleshooting

**Design system components are missing.** Their package isn't in the entry's `packages`, so they count as another package's, and the results don't list them. Add it, such as `@failte/ds-react`; subpaths are covered by the package name. When the repo holds the package's source, it's treated as a workspace package until it's in `packages`.

**Components imported through a path alias are missing.** The alias isn't in the `tsconfig.json` or `jsconfig.json` nearest the importing file, or it's in a config extended from a package, such as `@tsconfig/…`, which isn't read. Put the `paths` in a config in the repo.

**Many instances are `unresolved`.** The components are picked at runtime, often from a map or a prop. The count is correct: it says how much of the UI can't be traced statically. Look at the lines in `instances.jsonl` with `"source":"unresolved"`.

**A file's components are missing.** Check that the file is in `files.jsonl` with the React entry. If it isn't, check the entry's `paths` and [Files left out](scan.md#files-left-out). If it is, check for JSX in a `.ts` file, which is a syntax error; see [Examples in the parsing guide](parsing.md#examples).

**Counts differ from a search for `<Button`.** The scan leaves out test and story files, counts `<Button>` and `<Button />` once each rather than per closing tag, and counts aliased imports such as `<DSButton>` as `Button`.
