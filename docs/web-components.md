# Count web components

When a config has an entry with the `web-components` adapter, [`hydrometer scan`](scan.md) counts the custom element tags in the files that entry covers. It reads HTML files and Lit templates, and it also reads the JSX, Vue templates and Angular templates of apps built with other frameworks, so a web component design system gets credit everywhere it's used. For each instance it records the file, line, column, props and source: design system, local, third-party or unresolved. The results go to `instances.jsonl`, with totals in `snapshot.json` and in the terminal.

This page is for consultants and design system leads reading web component results, and for anyone checking why a tag was counted the way it was. It covers:

- [Before you start](#before-you-start)
- [Quick start](#quick-start)
- [What is counted, and where](#what-is-counted-and-where)
- [How a tag gets its source](#how-a-tag-gets-its-source)
- [Tags in other frameworks](#tags-in-other-frameworks)
- [The manifest](#the-manifest)
- [Tags that start with the prefix but aren't in the manifest](#tags-that-start-with-the-prefix-but-arent-in-the-manifest)
- [Props](#props)
- [Files with problems](#files-with-problems)
- [Examples](#examples)
- [Troubleshooting](#troubleshooting)

## Before you start

- **A config with a web component entry.** [`hydrometer init`](init.md) writes one, such as:

  ```json
  "web-components": {
    "manifest": "packages/ds-wc/custom-elements.json",
    "tagPrefix": "failte-",
    "paths": ["apps/**"]
  }
  ```

  An entry with another name needs `"adapter": "web-components"`; see [Entries and adapters](scan.md#entries-and-adapters). Its `paths` usually cover every app, because web components are used in all of them.
- **The Custom Elements Manifest in `manifest`.** It lists the design system's tags, and it decides what counts as `ds`. See [The manifest](#the-manifest).
- **`tagPrefix`, if the design system's tags share one.** It catches tags that look like the design system's but aren't in the manifest. `init` sets it from the manifest.
- **The catalog, `ds-components.json`, beside the config, if you have one.** Tags listed there for the entry count as `ds` too. See [Draft the component catalog](catalog.md).
- **No install needed.** The scan never reads `node_modules`, so it gives the same results whether or not the repo's dependencies are installed.

How HTML files and Lit templates are parsed, including their known limits, is in [How Hydrometer reads HTML files and Lit templates](web-components-parsing.md).

## Quick start

1. Scan the samples:

   ```bash
   hydrometer scan samples
   ```

   ```text
   samples: 63 files, 1 ignored (react 25, react-native 6, vue 18, angular 8, web-components 63)
     ...
     web-components: 12 instances (12 ds; 3 files with syntax errors)
     ...
     3 files have syntax errors; see diagnostics.jsonl.
     Token coverage 37.4% (color 50.0%, spacing 29.4%, type 26.1%, radius 60.0%, shadow 0.0%); 67 hardcoded values, 10 unresolved; see values.jsonl.
   ```

2. Open `scan-results/samples/instances.jsonl` and look for `"platform":"web-components"`. This is `<failte-badge>` in the React app's `App.tsx`, counted under the Web Components entry:

   ```json
   {"component":"failte-badge","entry":"web-components","adapter":"web-components","platform":"web-components","source":"ds","file":"apps/web-react/src/App.tsx","line":22,"column":7,"syntax":"jsx","props":{"tone":"success"},"repo":"samples","commit":"…"}
   ```

3. Check the counts in `snapshot.json`:

   ```json
   "instances": {
     "web-components": { "ds": 12 }
   }
   ```

Every field of an instance is described in [the adapter contract](contract.md#instance).

## What is counted, and where

**Files.** The entry's `.html` files, its JavaScript and TypeScript files, and its `.vue` files. Declaration files (`.d.ts`) are left out, and so are test, story and build files, by [the ignore rules](scan.md#files-left-out).

**Instances.** Each custom element tag, which always has a hyphen, such as `failte-card`. Tags are named in lowercase. HTML elements such as `<div>` have no hyphen and aren't counted.

Where a tag is depends on what it's in. Each case links to a line in the samples that shows it:

| Where | `syntax` | Tags reported | Sample |
| --- | --- | --- | --- |
| An `.html` file, such as `index.html` | `html` | Every custom element tag | [`index.html:9`](../samples/apps/web-components/index.html#L9) |
| A Lit `html` template, in any JavaScript or TypeScript file | `html` | Every custom element tag | [`promo-banner.ts:9`](../samples/apps/web-components/src/promo-banner.ts#L9) |
| JSX, in a React app or a Vue render function | `jsx` | Design system tags only | [`App.tsx:23`](../samples/apps/web-react/src/App.tsx#L23) |
| A Vue template | `template` | Design system tags only | [`App.vue:22`](../samples/apps/web-vue/src/App.vue#L22) |
| An Angular template, inline or in a `templateUrl` file | `template` | Design system tags only | [`app.component.html:9`](../samples/apps/web-angular/src/app/app.component.html#L9) |

**Why only design system tags in other frameworks.** In JSX, Vue and Angular templates, a hyphenated tag is usually that framework's own component, such as `<router-link>` in Vue or `<ftng-card>` in Angular, and that framework's adapter counts it. See [Tags in other frameworks](#tags-in-other-frameworks).

**Each file is read with its framework's parser.** Vue files are read with Vue's parser, Angular templates with Angular's, and an `.html` file is read as an Angular template only when a component's `templateUrl` points to it. So a syntax error gives the same warning from both adapters, and the scan keeps it once.

**Not counted:**

- The few hyphenated names the HTML spec reserves: `annotation-xml`, `color-profile`, `font-face` and its variants, and `missing-glyph`. Sample: [`index.html:16`](../samples/apps/web-components/index.html#L16).
- Tags created in code, such as `document.createElement('failte-card')`, `h('failte-card')` or `createElement('failte-card')`. Sample: [`main.ts:6`](../samples/apps/web-components/src/main.ts#L6).
- Tags in HTML comments. Sample: [`index.html:17`](../samples/apps/web-components/index.html#L17).
- Text inside `<script>` and `<style>`. Sample: [`index.html:18`](../samples/apps/web-components/index.html#L18).

## How a tag gets its source

A custom element works only once something defines it, and every page or app in a repo shares one list of definitions. So a tag isn't matched through imports, as React and Vue components are. It's matched in this order, and the first match wins:

| Order | Rule | `source` | Example |
| --- | --- | --- | --- |
| 1 | The manifest, or the catalog for this entry, lists the tag. | `ds` | `<failte-card>` |
| 2 | A file in the entry defines the tag, with `customElements.define('x', …)` (also on `window`, `globalThis` or `self`) or Lit's `@customElement('x')`. | `local` | `<promo-banner>`, from `@customElement('promo-banner')` in `promo-banner.ts` |
| 3 | The tag starts with `tagPrefix`. | `unresolved`, with a warning | `<failte-buton>`; see [below](#tags-that-start-with-the-prefix-but-arent-in-the-manifest) |
| 4 | Any other tag. | `third-party`, with no `package`, since a tag doesn't say which package defines it | `<sl-button>` from Shoelace |

A tag built from an expression, such as `<${tag}>` in a Lit static template, can't be known without running the code. It's `unresolved`, with `component: null` and no warning.

**Why any other tag is third-party.** A custom element must be defined by somebody. If it isn't the design system and isn't the repo, it comes from a dependency. The scan can't say which package without the package's installed files, and a cloned repo has none, so the instance has no package. A typo in a tag from a library, such as `<sl-buton>`, is also counted as `third-party`.

`@customElement` from other libraries, such as FAST or Stencil's `@Component({ tag })`, isn't read. A tag they define is counted as `third-party`.

## Tags in other frameworks

**React.** React never counts a lowercase or hyphenated tag as a component, so the Web Components adapter counts design system tags in JSX, under the Web Components platform. In the sample, `<failte-badge>` in `apps/web-react/src/App.tsx` is a web component instance, and its `<Card>` is a React one.

**Vue and Angular.** Their adapters count a hyphenated tag they can't match as `unresolved`, with a warning. A web component design system tag is the exception: when Vue or Angular can't match it to a component of their own, they leave it to the Web Components adapter, with no warning. This is what Vue's `isCustomElement` option and Angular's `CUSTOM_ELEMENTS_SCHEMA` tell the frameworks themselves to do.

**When a framework component has the same tag.** Two design systems can share a prefix. In the sample, `<failte-button>` in `UserBadge.vue` is the Vue design system's `FailteButton`, registered through the `components` option, and `failte-button` is also a web component. The framework's own component always wins, as it does in the browser: the tag is counted once, as Vue's `FailteButton`. Likewise, in Angular a repo `@Component` with the selector `failte-card` keeps `<failte-card>`.

The Vue and Angular adapters learn the design system's tags from the core, which reads every web component entry's manifests and catalog names, so this works whichever entries cover a file.

## The manifest

`manifest` is the path to the design system's Custom Elements Manifest, usually `custom-elements.json`, or a list of paths for a design system with several packages. Paths are relative to the root of the repo being scanned, like `paths`, even when `--config` points to a config in another folder.

A tag comes from each declaration's `tagName`, and from each export of kind `custom-element-definition`.

When a manifest can't be used, the scan gives a warning and goes on with the other manifests and the catalog:

| Warning | Fix |
| --- | --- |
| `packages/ds-wc/custom-elements.json: the file does not exist, so the Custom Elements Manifest isn't used.` | Check the path. It's relative to the repo being scanned, not to the config. |
| `packages/ds-wc/custom-elements.json isn't valid JSON (…), so the Custom Elements Manifest isn't used.` | Regenerate the manifest, for example with `@custom-elements-manifest/analyzer`. |
| `packages/ds-wc/custom-elements.json defines no custom element tags.` | Check that the analyzer found the components. |
| `platforms.web-components has no Custom Elements Manifest and no catalog names, so no tag is counted as the design system's. Add "manifest" to the entry.` | Add `manifest`, or list the tags in the catalog. |

## Tags that start with the prefix but aren't in the manifest

A tag that starts with `tagPrefix` but isn't in the manifest or the catalog is usually a typo or a component missing from the manifest. It's counted as `unresolved`, with `component: null`, and the scan says which tags they are:

- **One warning per tag and entry** in `diagnostics.jsonl`, at its first use, with how many times it's used:

  ```json
  {"level":"warning","message":"apps/site/index.html:12:5: <failte-buton> starts with the design system's tag prefix but isn't in its manifest, so its 2 uses are counted as unresolved. If it's a design system component, add it to the manifest or to ds-components.json for this entry.","file":"apps/site/index.html","line":12,"column":5,"entry":"web-components","adapter":"web-components"}
  ```

- **One line per repo** in the terminal:

  ```text
  1 web component tag starts with the design system's prefix but isn't in its manifest (failte-buton); see diagnostics.jsonl.
  ```

A tag defined in the repo is `local` even when it starts with the prefix. Without `tagPrefix`, these tags are `third-party`.

## Props

In HTML files and Lit templates, each attribute is a prop, by its name as written:

```ts
html`<failte-button label="Save" disabled title=${t} .items=${list} ?open=${on} @click=${go}>`
```

| Written as | In `props` |
| --- | --- |
| `label="Save"` | `"label": "Save"`: static values are strings |
| `disabled`, with no value | `"disabled": true` |
| `title=${t}`, `title="Hi ${name}"` | `"title": {"expression": true}`. The source text is never stored. |
| `.items=${list}` | `".items": {"expression": true}` |
| `?open=${on}` | `"?open": {"expression": true}` |
| `@click=${go}` | `"@click": {"expression": true}` |
| `${ref(el)}`, a directive on the element | Not a prop |

Lit's `.`, `?` and `@` prefixes are kept, so a property such as `.items` never clashes with an attribute named `items`. In an HTML file, an attribute such as `@click="go()"` is a plain attribute, `"@click": "go()"`.

In JSX, Vue and Angular templates, props follow that framework's rules: see [React props](react.md#props), [Vue props](vue.md#props) and [Angular props](angular.md#props).

Children are never props.

## Files with problems

A file with syntax errors is still read. Every instance in it has `"recovered": true`, and the file gets one warning at its first error. When another adapter also reads the file, such as a `.tsx` file in a React app, both give the same warning, and the scan keeps it once. See [Files with syntax errors](parsing.md#files-with-syntax-errors).

- A file that can't be read is skipped with a warning.
- A manifest that can't be used gives a warning; see [The manifest](#the-manifest).

None of these change the exit code.

## Examples

**The `web-components` sample.** `index.html` has 7 tags. Its `failte-card` and `failte-button` tags are `ds`, from `packages/ds-wc/custom-elements.json`. `promo-banner` is `local`, from `@customElement('promo-banner')` in `src/promo-banner.ts`. `sl-button` is `third-party`. The Lit template in `promo-banner.ts` adds `failte-card`, `failte-badge` and `failte-button`, at their lines in the `.ts` file.

**Web components in other apps.** `<failte-badge>` is used in the React app's `App.tsx`, the Vue app's `App.vue` and the Angular app's `app.component.html`. Each is counted once, under Web Components. Vue and Angular give no warning for it, and Angular's component declares `schemas: [CUSTOM_ELEMENTS_SCHEMA]`, as a real app would.

**A tag two design systems share.** `<failte-button>` in the Vue app's `UserBadge.vue` is the Vue design system's `FailteButton`, so it's a Vue instance, not a web component.

**A typo.** `<failte-buton>` in an HTML page is `unresolved`, with a warning naming it. Fixing the tag makes it `ds`.

## Troubleshooting

**Design system tags are missing, counted as `third-party`.** The manifest isn't read, or doesn't list them. Check `diagnostics.jsonl` for a manifest warning, and check that `manifest` is relative to the repo being scanned.

**Design system tags are `unresolved`, with a prefix warning.** They aren't in the manifest. Regenerate the manifest, or add the tags to the catalog under the entry's name.

**A tag in a React, Vue or Angular app is missing.** In those frameworks only design system tags are counted. A third-party tag such as `<sl-button>` in JSX isn't counted.

**A design system tag in a Vue or Angular app is counted under Vue or Angular.** That framework matched it to one of its own components, which wins. Check the file's imports and registrations.
