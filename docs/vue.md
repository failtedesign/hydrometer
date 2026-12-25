# Count Vue components

When a config has an entry with the `vue` adapter, [`hydrometer scan`](scan.md) counts every Vue component instance in the files that entry covers. It finds them in templates, in `h()` render functions and in JSX, however the component is registered: imported in `<script setup>`, listed in the Options API `components` option, or registered globally for the whole app. It records each instance's file, line, column, props, source and how its tag is written. The results go to `instances.jsonl`, with totals in `snapshot.json` and in the terminal.

This page is for consultants and design system leads reading Vue results, and for anyone checking why a component was counted the way it was. It covers:

- [Before you start](#before-you-start)
- [Quick start](#quick-start)
- [What is counted](#what-is-counted)
- [How a tag finds its component](#how-a-tag-finds-its-component)
- [Global components](#global-components)
- [Tags that aren't imported or registered](#tags-that-arent-imported-or-registered)
- [How components are named](#how-components-are-named)
- [PascalCase and kebab-case tags](#pascalcase-and-kebab-case-tags)
- [Props](#props)
- [Files with problems](#files-with-problems)
- [Examples](#examples)
- [Troubleshooting](#troubleshooting)

## Before you start

- **A config with a Vue entry.** [`hydrometer init`](init.md) writes one, such as `"vue": { "packages": ["@failte/ds-vue"], "paths": ["apps/web-vue/**"] }`. An entry with another name needs `"adapter": "vue"`; see [Entries and adapters](scan.md#entries-and-adapters).
- **The design system packages in `packages`.** They decide what counts as `ds`, as for React; see [Where each component comes from](react.md#where-each-component-comes-from).
- **Plugins that register components.** If the app installs the design system with a plugin, such as `app.use(FailteDS)`, list the components it registers in `globalComponents`. See [Global components](#global-components).
- **No install needed.** The scan never reads `node_modules`, so it gives the same results whether or not the repo's dependencies are installed.

Vue 2 and Vue 3 apps are both read. How `.vue` files are split and parsed is in [How Hydrometer reads Vue files](vue-parsing.md).

Web component tags in Vue files are counted by the Web Components adapter; see [Count web components](web-components.md).

## Quick start

1. Scan the samples:

   ```bash
   hydrometer scan samples
   ```

   ```text
   samples: 63 files, 1 ignored (react 25, react-native 6, vue 18, angular 8, web-components 63)
     react: 22 instances (21 ds, 1 unresolved, 1 recovered; 1 file with syntax errors)
     react-native: 11 instances (11 ds)
     vue: 14 instances (13 ds, 1 unresolved, 1 recovered; 1 file with syntax errors)
     vue: tags are written both ways (12 PascalCase, 2 kebab-case).
     ...
     3 files have syntax errors; see diagnostics.jsonl.
     Token coverage 37.4% (color 50.0%, spacing 29.4%, type 26.1%, radius 60.0%, shadow 0.0%); 67 hardcoded values, 10 unresolved; see values.jsonl.
   ```

2. Open `scan-results/samples/instances.jsonl`. Each line is one instance. This is `<failte-button>` in `apps/web-vue/src/components/UserBadge.vue`, which the file registers in its `components` option:

   ```json
   {"component":"FailteButton","entry":"vue","adapter":"vue","platform":"vue","source":"ds","file":"apps/web-vue/src/components/UserBadge.vue","line":16,"column":5,"syntax":"template","props":{"variant":"secondary"},"registered":"components-option","case":"kebab","repo":"samples","commit":"629bd4e0171c9092b9d857c2dfc52afb8f42f818"}
   ```

3. Check the counts in `snapshot.json`:

   ```json
   "instances": {
     "vue": { "ds": 13, "unresolved": 1 }
   },
   "byCase": {
     "vue": { "pascal": 10, "kebab": 2 }
   }
   ```

Every field of an instance is described in [the adapter contract](contract.md#instance).

## What is counted

**Files.** The entry's `.vue` files, and its `.js`, `.jsx`, `.mjs`, `.cjs`, `.ts`, `.tsx`, `.mts` and `.cts` files for render functions, JSX and global registrations. Declaration files (`.d.ts`) are left out. Test, story and build files are left out by [the ignore rules](scan.md#files-left-out).

**Instances.** `line` and `column` count from 1, at the `<` of the tag or the start of the call. Each case links to a line in the samples that shows it.

| Written as | `syntax` | Example | Sample |
| --- | --- | --- | --- |
| A component tag in a `<template>` | `template` | `<FailteCard title="Accounts">` | [`App.vue:13`](../samples/apps/web-vue/src/App.vue#L13) |
| An `h()` call, with `h` imported from `vue` | `h` | `h(FailteCard, { title: 'Promo' })` | [`banner.ts:5`](../samples/apps/web-vue/src/render/banner.ts#L5) |
| A JSX tag, in a `.jsx` or `.tsx` file or a `<script lang="tsx">` block | `jsx` | `<FailteButton variant="primary" />` | [`Hero.tsx:4`](../samples/apps/web-vue/src/render/Hero.tsx#L4) |

Tags are found wherever they are in a template:

- Inside `v-if`, as on the tag itself. Sample: [`App.vue:21`](../samples/apps/web-vue/src/App.vue#L21).
- Inside `v-for`. Sample: [`App.vue:14`](../samples/apps/web-vue/src/App.vue#L14).
- Inside another component's slot. Sample: [`App.vue:14`](../samples/apps/web-vue/src/App.vue#L14).
- Inside nested `<template>` tags. Sample: [`App.vue:20`](../samples/apps/web-vue/src/App.vue#L20).

**Not counted:**

- Tags in HTML comments. Sample: [`App.vue:25`](../samples/apps/web-vue/src/App.vue#L25).
- HTML and SVG elements, such as `<div>` and `<circle>`. Sample: [`UserBadge.vue:14`](../samples/apps/web-vue/src/components/UserBadge.vue#L14).
- Vue's own components: `Transition`, `TransitionGroup`, `KeepAlive`, `Teleport` and `Suspense`, in either spelling, and any component imported from `vue`. Sample: [`App.vue:24`](../samples/apps/web-vue/src/App.vue#L24).
- `<slot>`, `<template>`, and `<component>` with no `is`. Sample: [`SaveButton.vue:7`](../samples/apps/web-vue/src/components/SaveButton.vue#L7).
- `h()` with a string, such as `h('div')`, and `h()` imported from another package. Sample: [`banner.ts:8`](../samples/apps/web-vue/src/render/banner.ts#L8).

**Entries that cover the same file.** When two entries with the `vue` adapter cover a file, each instance is still counted once. See [Entries and adapters](scan.md#entries-and-adapters).

## How a tag finds its component

A template tag is looked up in this order, as Vue looks it up. The first match wins.

| Order | Where | `registered` | Example |
| --- | --- | --- | --- |
| 1 | An import or top-level declaration in `<script setup>`. When a file has `<script setup>`, its plain `<script>` block's imports count too. | none | `import { FailteCard } from '@failte/ds-vue'` |
| 2 | The Options API `components` option, in `export default { components }`, `defineComponent({ components })` or Vue 2's `Vue.extend({ components })`, or in a class component's decorator, `@Component({ components })` or `@Options({ components })` | `components-option` | `components: { FailteButton }` |
| 3 | A global registration found in the code: `app.component('Name', X)` or Vue 2's `Vue.component('Name', X)`, in any file of the entry | `global` | `createApp(App).component('FailteButton', FailteButton)` |
| 4 | The entry's `globalComponents` in the config, always `ds` | `global` | `"globalComponents": ["FailteTooltip"]` |

A file with only a plain `<script>`, as in the Options API, can't use its imports in the template without the `components` option, so its imports alone don't count. The same goes for a component returned from `setup()` in the Options API: Vue doesn't render it as a tag, only through `<component :is>`, so a tag for it is `unresolved`.

**Vue 2 class components.** Apps written with `vue-class-component` or `vue-property-decorator` register components in the class's decorator:

```ts
@Component({ components: { FailteButton } })
export default class UserBadge extends Vue {}
```

`<failte-button>` in that file's template is `ds` with `registered: "components-option"`, as with `export default { components }`.

Once a tag is matched, its import is followed as in React: aliases, namespace imports, re-exports, barrel files, path aliases and workspace packages give `source`, `component` and `via`. See [Where each component comes from](react.md#where-each-component-comes-from).

**`.vue` files.** `import UserBadge from './components/UserBadge.vue'` is `local`, and the component is named after the file, `UserBadge`, as Vue names it. In a Vue entry, an import with no extension, such as `./components/UserBadge`, also finds `UserBadge.vue`.

**`<component :is>`.** The component it renders is counted when it's known from the code:

| Written as | Counted as |
| --- | --- |
| `<component is="FailteCard">` or `:is="'failte-card'"` | The tag `FailteCard`, looked up as above |
| `:is="FailteCard"`, with `FailteCard` imported in `<script setup>` | That import |
| `:is="current"`, `:is="flag ? A : B"`, or any other value | `unresolved`, with `component: null` |

`is` isn't a prop, and a `<component>` tag has no `case`.

## Global components

Components registered for the whole app can be used in any template without an import. The scan finds them in two ways:

- **In the code.** Every `app.component('FailteButton', FailteButton)` or `Vue.component('FailteButton', FailteButton)` call in the entry's files, usually in `main.ts`. The second argument is followed like an import, so a local component registered globally is `local`.
- **From the config.** A plugin, such as `app.use(FailteDS)`, registers its components inside the package, which the scan doesn't read. List them in the entry's `globalComponents`, in either spelling:

  ```json
  "vue": {
    "packages": ["@failte/ds-vue"],
    "paths": ["apps/web-vue/**"],
    "globalComponents": ["FailteTooltip", "failte-badge"]
  }
  ```

  Names in `globalComponents` are always `ds`, named in PascalCase. Only list design system components there.

## Tags that aren't imported or registered

A component tag that matches nothing is counted as `unresolved`, with `component: null`. It usually means a plugin registered it. Leaving it out would hide the gap, so it's counted, and the scan says which tags they are:

- **One warning per tag and entry** in `diagnostics.jsonl`, at its first use, with how many times it's used:

  ```json
  {"level":"warning","message":"apps/web/src/App.vue:12:5: <RouterLink> isn't imported or registered, so its 40 uses are counted as unresolved. If it's a design system component registered by a plugin, add it to globalComponents.","file":"apps/web/src/App.vue","line":12,"column":5,"entry":"vue","adapter":"vue"}
  ```

- **One line per repo** in the terminal:

  ```text
  3 Vue component tags aren't imported or registered (RouterLink, RouterView, FailteTooltip); see diagnostics.jsonl.
  ```

For a design system component, such as `FailteTooltip`, add it to `globalComponents` and scan again. A third-party plugin's tags, such as `RouterLink` from Vue Router, stay `unresolved`, and their warning stays. That's expected: unresolved instances are counted apart from the design system's.

`<component :is>` with a value chosen at runtime is `unresolved` too, but gets no warning, because no config change can resolve it.

**Web component tags aren't Vue's.** A kebab-case tag that matches nothing, but is a design system tag of a web component entry, such as `<failte-badge>` from the Custom Elements Manifest, isn't counted by Vue and gets no warning. The Web Components adapter counts it, as Vue's `isCustomElement` option would treat it. A tag that is a Vue component, imported or registered, stays Vue's. See [Tags in other frameworks](web-components.md#tags-in-other-frameworks).

## How components are named

| Field | What it is | Example |
| --- | --- | --- |
| `component` | The name the component is exported under where it's declared, or the `.vue` file's name. | `FailteModal`, for `<failte-modal>` |
| `alias` | The name the template, `h()` call or JSX uses, in PascalCase, when it differs. A kebab-case spelling of the same name isn't an alias. | `Box`, for `<Box>` with `components: { Box: FailteCard }`; `DS.Modal` for a namespace import |
| `via` | The repo files the import passed through, in order. | `["apps/web/src/ui/index.ts"]` |
| `parent` | For a subcomponent, the component it belongs to. | `Modal` for `<DS.Modal.Header>` |
| `registered` | How the component was registered, when it isn't imported in the file: `components-option` or `global`. | `global` for `FailteButton` in the sample's `App.vue` |
| `case` | How a template tag is written: `pascal` or `kebab`. | `kebab` for `<failte-modal>` |

## PascalCase and kebab-case tags

Vue lets a team write a component either way: `<FailteModal>` or `<failte-modal>`. Both are the same component and are counted together under `FailteModal`.

Every template tag records which way it's written in `case`. A tag with neither, such as a lowercase one-word tag, has no `case`, and neither do `h()` calls, JSX and `<component>`. `snapshot.json` gives each Vue entry its count of each in `byCase`.

When an entry uses both, the repo's lines in the terminal add one:

```text
vue: tags are written both ways (12 PascalCase, 2 kebab-case).
```

Mixed spelling isn't an error, but it's worth pointing out to a team: a codebase that sticks to one is easier to search. A repo that uses only kebab-case gets no line, because it's consistent.

## Props

Template attributes are recorded as Vue passes them to the component, so a template, an `h()` call and JSX give the same names for the same props.

| Written as | In `props` |
| --- | --- |
| `title="Accounts"` | `"title": "Accounts"`: static values are always strings |
| `disabled`, with no value | `"disabled": true` |
| `:count="3"`, `:label="'x'"`, `:on="true"`, `:icon="null"` | The literal: `3`, `"x"`, `true`, `null` |
| `:user="user"`, or any other expression, including Vue 2 filters | `{"expression": true}`. The source text is never stored. |
| `v-bind="attrs"`, `:[key]="value"` or `v-on="handlers"` | `"...": true` |
| `max-length="3"` | `"maxLength": "3"`: names are camelCased, as Vue does |
| `@click="go"`, `v-on:click="go"` | `"onClick": {"expression": true}` |
| `@close.once`, with no handler | `"onClose": true` |
| `v-model="name"` | `"modelValue": {"expression": true}` |
| `v-model:title="t"` | `"title": {"expression": true}` |
| `v-if`, `v-for`, `v-show`, `v-slot` and other directives | Not props |

`class`, `style`, `key` and `ref` are kept like any other attribute. Children and slots are never props. In `h()` calls and JSX, props follow the [React rules](react.md#props); a second argument to `h()` that is children, such as a string, an array or a slot function, gives no props.

## Files with problems

A file with syntax errors, in its template or any script, is still read. Every instance in it has `"recovered": true`, and the file gets one warning at its first error. The sample file `apps/web-vue/src/components/PromoCard.vue` has a `<p>` with no end tag:

```json
{"level":"warning","message":"apps/web-vue/src/components/PromoCard.vue:7:5: Element is missing end tag. (1 syntax error). Instances in this file are counted but may be incomplete.","file":"apps/web-vue/src/components/PromoCard.vue","line":7,"column":5,"entry":"vue","adapter":"vue"}
```

A file that can't be read is skipped with a warning. A template written in pug or loaded with `src`, and a script in a language such as CoffeeScript, aren't read, and the file gets a warning saying so. See [Templates that aren't read](vue-parsing.md#templates-that-arent-read) and [Scripts that aren't read](vue-parsing.md#scripts-that-arent-read). None of these change the exit code.

## Examples

**Three registration styles in one app.** In the sample, `App.vue` imports `FailteCard` and `FailteModal` in `<script setup>`, `UserBadge.vue` lists `FailteButton` in its `components` option, and `main.ts` registers `FailteButton` for the whole app with `app.component()`. The tags in `App.vue` are `ds` with no `registered`, except `FailteButton`, which is `registered: "global"`. In `UserBadge.vue`, `<failte-button>` is `registered: "components-option"` with `case: "kebab"`.

**A design system installed as a plugin.** `main.ts` has `app.use(FailteDS)`, and templates use `<FailteTooltip>` with no import. The first scan counts them as `unresolved`, and the terminal lists `FailteTooltip` among the tags that aren't registered. Adding `"globalComponents": ["FailteTooltip"]` to the entry makes them `ds` with `registered: "global"`.

**A component chosen at runtime.** In `components/DynamicPanel.vue`, `<component :is="current" />` renders whatever `current` holds. It's one `unresolved` instance with `component: null`, and no warning.

**A render function and JSX.** `render/banner.ts` calls `h(FailteCard, { title: 'Promo' }, ...)`, which is `ds` with `syntax: "h"` and `props: {"title": "Promo"}`. `render/Hero.tsx` has `<FailteButton variant="primary">`, which is `ds` with `syntax: "jsx"`.

## Troubleshooting

**Many tags are `unresolved`, with warnings saying they aren't registered.** Read the tag names in the terminal line. Design system components come from a plugin: add them to `globalComponents`. Router, i18n and other plugin tags stay unresolved, which is expected.

**A component in `globalComponents` is still `unresolved`.** Check the entry the file belongs to in `files.jsonl`: `globalComponents` is per entry. Names match in either spelling, so `FailteTooltip` covers `<failte-tooltip>`.

**Components in an Options API file are `unresolved`.** The file imports them in a plain `<script>` but doesn't list them in `components`, so Vue itself couldn't render them, unless they're registered globally by a plugin. Check the `components` option, or add the names to `globalComponents`.

**Counts differ from a search for `<FailteButton`.** The scan also counts `<failte-button>`, `h(FailteButton)` and JSX, leaves out test and story files, and counts `<FailteButton>` once rather than per closing tag.
