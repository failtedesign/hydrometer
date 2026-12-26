# Draft the component catalog

The component catalog, `ds-components.json`, lists the components in your design system, with the name each one goes by on each platform. Scans use it to recognize the design system's tags: an Angular selector such as `ftng-button`, or a web component tag that its manifest doesn't list. It's only useful if the list holds real components and not hooks or utilities.

`hydrometer init` drafts the catalog when it writes the config. It reads the components your design system packages export, leaves out everything else, and matches each component's names across platforms. You review the draft, fix what it couldn't settle, and keep it in the repo from then on. For a repo that already has a config, `hydrometer init --catalog-only` drafts the catalog from it.

This page covers:

- [Before you start](#before-you-start)
- [Quick start](#quick-start)
- [Options and exit codes](#options-and-exit-codes)
- [Draft the catalog for an existing config](#draft-the-catalog-for-an-existing-config)
- [Where components are read from](#where-components-are-read-from)
- [What counts as a component](#what-counts-as-a-component)
- [Directives](#directives)
- [How names are matched across platforms](#how-names-are-matched-across-platforms)
- [The catalog file](#the-catalog-file)
- [Review the draft](#review-the-draft)
- [Examples](#examples)
- [Troubleshooting](#troubleshooting)

## Before you start

- **Set up the repo with `init`.** The catalog is drafted by `init`, from the design system packages you choose there. Read [Set up a repo with `hydrometer init`](init.md) first.
- **Install dependencies.** Design system packages that come from npm are read from `node_modules`, so run `npm install` (or your package manager) first. Packages that live in the repo are read where they are. A package that isn't installed is left out of the draft, and `init` says so.
- **Type declarations, or a Custom Elements Manifest.** Components are read from each package's TypeScript declarations (built `.d.ts` files or TypeScript source), and web components from the package's Custom Elements Manifest. A package with neither can't be read, and its components have to be added by hand.

`init` reads files only. It never runs the design system's code and makes no network calls.

> **Install:** To install Hydrometer, see [Install Hydrometer](install.md). [`hydrometer scan`](scan.md) reads the catalog to recognize design system tags in Angular templates and web components; see [How a tag finds its component](angular.md#how-a-tag-finds-its-component) and [The manifest](web-components.md#the-manifest).

## Quick start

1. Install the repo's dependencies, then run `init` at the repo root as usual:

   ```bash
   npm install
   hydrometer init --ds @failte/ds-react @failte/ds-native @failte/ds-vue @failte/ds-angular @failte/ds-wc
   ```

2. After the config, `init` drafts the catalog. On `samples/`, with its hand-written catalog removed, it prints:

   ```text
   Detected 5 platforms:
     React           @failte/ds-react    in apps/web-react, apps/web-tailwind
     React Native    @failte/ds-native   in apps/mobile-rn
     Vue             @failte/ds-vue      in apps/web-tailwind3, apps/web-vue
     Angular         @failte/ds-angular  in apps/web-angular
     Web Components  @failte/ds-wc       in apps/web-angular, apps/web-components, apps/web-react, apps/web-vue

   Found 34 design tokens in packages/ds-tokens/tokens.json, to measure token coverage. Code that imports them from @failte/tokens uses them too.

   Drafted ds-components.json with 14 components.

   Check:
     - These directives are not counted: [ftngTooltip] (1 use), [ftngTrack] (1 use). Run init --catalog-only in a terminal to choose which to count, or add each to ds-components.json under "components" to count or "ignored" to leave out.

   Wrote ds-scanner.config.json and ds-components.json. Review both, then run: hydrometer scan .
   ```

3. Open `ds-components.json`. Each entry is one component and its name on each platform that has it:

   ```json
   {
     "canonical": "Button",
     "platforms": {
       "react": "Button",
       "react-native": "Button",
       "vue": "FailteButton",
       "angular": "ftng-button",
       "web-components": "failte-button"
     }
   }
   ```

4. Read any lines under **Check:** in the output and fix what they point out, then commit the file. See [Review the draft](#review-the-draft).

The draft for `samples/` matches the hand-written `samples/ds-components.json`, apart from the order of the entries and the `description`. The `useTheme` hook and the `ButtonProps` type that `@failte/ds-react` exports are not in it.

## Options and exit codes

The catalog has no command of its own. These `init` options affect it:

| Option | Effect on the catalog |
| --- | --- |
| `--ds <package...>` | The packages the catalog is drafted from: the same ones that go in the config. |
| `--dir <path>` | The catalog is written in this folder, next to the config. |
| `-f`, `--force` | Overwrites the config only. An existing `ds-components.json` is **never** overwritten, with or without `--force`. |
| `--no-catalog` | Don't draft the catalog. Only the config is written. |
| `--catalog-only` | Draft only the catalog, from the entries in the existing config. See [Draft the catalog for an existing config](#draft-the-catalog-for-an-existing-config). |

### Exit codes

Problems with the catalog never fail `init`. When a package can't be read, the draft leaves it out, a note under **Check:** says why, and `init` still writes the config and exits with `0`. The exit codes are the ones in [the init guide](init.md#exit-codes).

With `--catalog-only` the catalog is the only thing written, so `init` exits with `1` when it writes nothing, including when no components were found.

### An existing catalog is kept

Once you have reviewed the catalog, it holds your decisions, so `init` never replaces it:

```text
Kept the existing ds-components.json. To draft a new one, delete it and run init again with --force.
```

To start over, delete `ds-components.json` and run `init --force`, or `init --catalog-only` to keep the config as it is. Commit or copy the file first if you want to keep your edits.

## Draft the catalog for an existing config

`init --catalog-only` drafts `ds-components.json` from the entries already in `ds-scanner.config.json`, and doesn't touch the config. Use it when:

- you wrote the config by hand, or ran `init --no-catalog`;
- you added an entry to the config, such as a second React entry with an `adapter` (see [Entries and adapters](scan.md#entries-and-adapters));
- you deleted the catalog to start over and want to keep the config's edits.

On `samples/`, after removing `ds-components.json` from a copy:

```bash
cp -R samples /tmp/samples
rm /tmp/samples/ds-components.json
node packages/cli/dist/cli.js init --dir /tmp/samples --catalog-only
```

```text
Drafted ds-components.json with 14 components from the 5 entries in ds-scanner.config.json.

Check:
  - These directives are not counted: [ftngTooltip] (1 use), [ftngTrack] (1 use). Run init --catalog-only again in a terminal to choose which to count, or add each to ds-components.json under "components" to count or "ignored" to leave out.

Review ds-components.json, then run: hydrometer scan /tmp/samples
```

Run without a terminal, as here, `init` can't ask which directives to count, so it lists them; see [Directives](#directives).

The config is checked the way `scan` checks it, and must have no problems. Warnings, such as a reserved or unknown key, are printed to stderr and don't stop the draft. With `--strict`, unknown keys stop it. To fix misspelled keys first, run [`hydrometer config`](config.md).

**Each entry is drafted separately,** from its `packages` with its adapter, and the catalog names each component under the entry's name. With a second React entry, `react-v2.3.4`, that uses `@failte/ds-react` too:

```json
{
  "canonical": "Modal",
  "subcomponents": ["Modal.Header", "Modal.Body"],
  "platforms": {
    "react": "Modal",
    "vue": "FailteModal",
    "react-v2.3.4": "Modal"
  }
}
```

Platforms are listed in the order of the entries in the config.

**Packages are found** the way `init` finds them: in the repo for packages that live there, otherwise in `node_modules`, starting at an app that uses the package and moving up to the repo root. A web component entry with a `manifest` is drafted from that file, and its `packages` aren't read.

**An existing catalog is only added to.** With a catalog already there, `--catalog-only` doesn't redraft it, but asks about the directives it doesn't decide yet: those neither in `components` nor in `ignored`. The chosen ones are added to `components`, the rest to `ignored`, and the rest of the file is kept, though it's rewritten with two-space indents. See [Directives](#directives).

**`--catalog-only` never redrafts a catalog.** It stops with exit code `1` when:

| Situation | Message |
| --- | --- |
| There is no config. | `No ds-scanner.config.json in this folder. Run init to write a config and draft the catalog together.` |
| The config has problems. | The same messages as `scan`. See [What is checked](scan.md#what-is-checked). |
| A catalog already exists, and decides every directive in the packages. | `ds-components.json already exists, and init never overwrites it. Delete it to draft a new one.` |
| A catalog already exists, some directives aren't decided, and there's no terminal to ask in. | The directives, under **Check:**; see [Directives](#directives). |
| No components were found. | `Found no components in the design system packages, so ds-components.json was not written.` |
| `--ds`, `--force` or `--no-catalog` is passed. | See [Troubleshooting](#troubleshooting). |

## Where components are read from

### The packages

The catalog is drafted from the design system packages in the config, each under the config entry it belongs to and read with that entry's adapter. Each package is read from the same place `init` found it: from the repo for packages that live there, otherwise from `node_modules`, starting at the app that uses it and moving up to the repo root.

### Type declarations

For React, React Native, Vue and Angular packages, `init` reads type declarations. It starts at the first of these that exists and is a TypeScript file (`.d.ts`, `.d.mts`, `.d.cts`, `.ts` or `.tsx`):

1. The `types` condition of the `"."` entry in `exports`, at any depth. For example, `./dist/index.d.mts` in `{ ".": { "import": { "types": "./dist/index.d.mts" } } }`.
2. `types`.
3. `typings`.
4. `index.d.ts` in the package folder.
5. The `.d.ts` file next to `main`: `dist/index.d.ts` for `"main": "dist/index.js"`.

If none exists, as in a package in the repo whose declarations are a build output that isn't committed, `init` reads its TypeScript source from `source`, the field react-native-builder-bob writes: `src/index` reads `src/index.ts`, `src/index.tsx` or `src/index/index.ts`.

### Subpaths

Many design systems keep some components outside the main entry, such as their icons in `@failte/ds-react/icons`. So `init` also reads every other subpath in `exports` that names types, in the order `exports` lists them, and drafts the components there by the same rules:

```json
"exports": {
  ".": { "types": "./dist/index.d.ts", "default": "./dist/index.js" },
  "./icons": { "types": "./dist/icons/index.d.ts", "default": "./dist/icons/index.js" },
  "./brand/*": { "types": "./dist/brand/*.d.ts", "default": "./dist/brand/*.js" },
  "./brand/internal": null,
  "./styles.css": "./dist/styles.css"
}
```

- **`./icons`** is read from `./dist/icons/index.d.ts`, as the `"."` entry is. A subpath's types are found the same way: its `types` condition, at any depth, or a declaration file it names.
- **`./brand/*`**, a wildcard, is read from each file that matches its types: `./dist/brand/LogoIcon.d.ts` is the subpath `./brand/LogoIcon`.
- **`./brand/internal`** is `null`, which hides it from apps, so it isn't read, even though the wildcard matches it.
- **`./styles.css`** has no types, so it's skipped without a note.

When a subpath names a types file that doesn't exist, as in a package that hasn't been built, `init` reads the others and a note under **Check:** names the subpath. A component exported from two subpaths, such as one `./icons` also exports from `"."`, is listed once.

Only `exports` is read for subpaths. A package without `exports`, which declares its subpaths in `typesVersions` only, is read from its main entry alone: add the other components by hand.

The scan needs nothing more: an app's `import { CloseIcon } from '@failte/ds-react/icons'` is an import from `@failte/ds-react`.

### Following exports

From each entry it follows every export to the code that declares it:

- `export { Button } from './Button'`, `export * from './Card'` and `export { default as FailteButton } from './FailteButton.vue'`.
- Names imported from another file and exported again.
- Relative paths with or without an extension, including `./Button.js` or `./Button.ts` when the file is `Button.d.ts`, and folders with an `index` file.
- `.vue` files, or the `Component.vue.d.ts` files that `vue-tsc` writes for them, including the `__VLS_WithTemplateSlots<typeof __VLS_component, ...>` it writes for a component with slots.

Exports re-exported from another package, such as `export { Chart } from '@failte/charts'`, are not followed. They are listed under **Check:** instead.

The parser is TypeScript's own, bundled with the CLI, so any syntax TypeScript accepts can be read. Only the files are parsed: types are not checked, so the declarations need not compile.

### Custom Elements Manifest

Web component packages are read from their Custom Elements Manifest, the file named by `customElements` in their `package.json`. Every `tagName` in the manifest's declarations is a component, along with the tag of every `custom-element-definition` export. Their TypeScript source is not read.

## What counts as a component

Each export is put in one of three groups:

- **Component:** goes in the draft.
- **Not a component:** a hook, a type, a constant, a service. Left out without a note.
- **Unclear:** might be a component. Left out, and listed under **Check:** with the reason.

The rules are different for each platform.

### React and React Native

A React or React Native component's name is in PascalCase with at least one lowercase letter, or a heading name, a capital and digits, such as `H1`. `Button` and `H2` qualify; `useTheme`, `cn` and `THEME` don't. Type-only exports, such as interfaces, type aliases and `export type`, are never components.

| Export | Group |
| --- | --- |
| A function: `export function Button()`, or an arrow function | Component. If it declares a return type, as every function in a `.d.ts` file does, the return type must be `JSX.Element`, `ReactElement`, `ReactNode` or `ReactPortal`. Otherwise it is unclear. |
| `forwardRef(...)`, `memo(...)`, `lazy(...)`, `observer(...)`, `styled(...)`, `createComponent(...)`, a `with...(...)` higher-order component, or a `` styled.button`...` `` template | Component |
| A class that extends `Component`, `PureComponent` or another `...Component` | Component |
| A variable typed `FC`, `FunctionComponent`, `ComponentType`, `ComponentClass`, `ForwardRefExoticComponent`, `MemoExoticComponent`, `NamedExoticComponent`, `ExoticComponent`, `LazyExoticComponent` or `StyledComponent` | Component |
| A variable whose type can be called and returns `JSX.Element`, such as `{ (props: IconProps): JSX.Element; displayName: string }`, as bundlers write a component made by a factory | Component |
| A call to a factory in the package, such as `createIcon(close)` | What the factory makes: its declared return type, or else what it returns, such as the arrow function in `const Icon = (props) => <svg />; return Icon;`. A factory that returns an object, such as `createTheme()`, makes no component. |
| `createContext(...)`, or a variable typed `Context`, `Provider` or `Consumer` | Not a component |
| An object, array, string or number | Not a component |
| Any other call, any other type, or an export that can't be followed | Unclear |

These types count however they're written: `FC<Props>`, `React.FC<Props>`, or `import("react").FC<Props>`, as `tsc` writes a type the source never imported. A variable typed `typeof Button` or `typeof import("./Button").Button` is grouped as that export is.

**Subcomponents.** A component's PascalCase parts are its subcomponents, and are listed as `Modal.Header`:

- `Object.assign(ModalRoot, { Header: ModalHeader, Body: ModalBody })` in source.
- `typeof ModalRoot & { Header: typeof ModalHeader; Body: typeof ModalBody }` in declarations.
- `Card.Header = CardHeader` after the component is declared.
- `static Row = ...` in a class component.

### Vue

A Vue component's name is in PascalCase too.

| Export | Group |
| --- | --- |
| The default export of a `.vue` file, such as `export { default as FailteButton } from './FailteButton.vue'` | Component |
| A variable typed `DefineComponent`, `DefineSetupFnComponent`, `FunctionalComponent` or `ComponentOptions`, including the `.vue.d.ts` files `vue-tsc` writes | Component |
| `defineComponent(...)` or `defineAsyncComponent(...)` | Component |
| An options object with `template`, `render` or `setup` | Component |
| A custom directive: a variable typed `ObjectDirective`, `FunctionDirective` or `Directive` | Not a component |
| Functions, classes, other objects, types and constants | Not a component |
| Any other call or type, or an export that can't be followed | Unclear |

### Angular

Angular components are named by their selector, not their class name: `ftng-button`, not `FtngButtonComponent`.

| Export | Group |
| --- | --- |
| A class with `@Component({ selector: 'ftng-button' })` in source | Component |
| A class with `static ɵcmp: i0.ɵɵComponentDeclaration<..., "ftng-button", ...>` in built declarations | Component |
| A component whose selector has no element name, such as `a[ftngLink]` or `[ftngButton]` | Component, named by its selector's first part |
| A class with `@Directive({ selector: '[ftngTooltip]' })`, or `static ɵdir` in built declarations | Directive: `init` asks whether to count it. See [Directives](#directives). |
| A component or directive an exported NgModule lists in its `exports`, even if the package doesn't export it, followed into the modules it exports in turn | Component or directive, as above |
| Pipes, NgModules, services and other classes | Not a component |
| An export ending in `Component` that can't be followed | Unclear |

**NgModules are followed.** Many Angular design systems export a module, such as `FormControlModule`, rather than each component, and apps import the module to use `<bit-label>`. The draft reads the module's `exports` (the `exports: [...]` list in source, with spreads of arrays in the same file, or the exports in `static ɵmod` in built declarations), so those components are in the catalog. A module's export from another package, such as `CommonModule`, is left out. Sample: `FtngFieldModule` in [`field.module.ts`](../samples/packages/ds-angular/src/field.module.ts), which exports `ftng-field`.

**The catalog keeps the whole selector** when it lists more than one, such as `"angular": "ftng-badge, ftng-label"`. Scans match every element name in it, and count them all under one name: the first element name, `ftng-badge`. That name is the component's in the results and in the report. A catalog that gives a single element name, such as `"angular": "ftng-card"`, works as before. Attribute selectors in the list, such as `[ftngButton]` in `'ftng-button, [ftngButton]'`, are matched too; see [Attribute components and directives](angular.md#attribute-components-and-directives).

**A selector with no element name,** such as `a[ftngLink], button[ftngLink]`, is named by its first part, `a[ftngLink]`. Its canonical name comes from its first attribute, as if it were the tag `ftng-link`: `Link`.

The selector is what makes Angular counts exact. Without the catalog, a scan can only guess a tag's component from its class name, and marks those instances `guessed`; see [The naming convention is a guess](angular.md#the-naming-convention-is-a-guess).

### Web Components

Every tag in the Custom Elements Manifest is a component. See [Custom Elements Manifest](#custom-elements-manifest).

## Directives

An Angular directive, such as `[ftngTooltip]`, adds behavior to an element rather than drawing one. Some are part of the design system's UI, like a tooltip, and some aren't, like an analytics tracker, so `init` asks which to count. It lists the directives each design system package exports, most used first, with how many times the repo uses each:

```text
Directives in @failte/ds-angular:
  1. [ftngTooltip]  1 use  (FtngTooltipDirective)
  2. [ftngTrack]    1 use  (FtngTrackDirective)

Which directives should count as design system components? Numbers or names, separated by commas [none]: 1
```

Answer with numbers from the list, selectors such as `[ftngTooltip]`, or class names such as `FtngTooltipDirective`. Enter alone counts none. An answer with something not in the list is asked again.

**The ones you choose** go in `components`, like any component, with the whole selector under the entry's name. A directive whose canonical name is already a component's, and that component has no name for the entry yet, joins it: `[ftngTooltip]` joins the web component `Tooltip`. Otherwise it gets its own entry, such as `TooltipDirective`. Scans count them as instances; see [Attribute components and directives](angular.md#attribute-components-and-directives).

**The others** go in `ignored`, by entry, so `init` doesn't ask about them again:

```json
"ignored": { "angular": ["[ftngTrack]"] }
```

**Without a terminal,** as in CI, `init` counts and ignores none, and lists them under **Check:**:

```text
  - These directives are not counted: [ftngTooltip] (1 use), [ftngTrack] (1 use). Run init --catalog-only in a terminal to choose which to count, or add each to ds-components.json under "components" to count or "ignored" to leave out.
```

**To decide later,** or to decide the directives a new version of the design system adds, run `init --catalog-only` in a terminal. With a catalog already there, it asks about the undecided directives only, and adds them to the file. To change a decision, move the selector between `components` and `ignored` by hand.

## How names are matched across platforms

Each component gets a **canonical name**, which is the same on every platform. Components with the same canonical name become one entry. The canonical name is the component's name without its package's prefix, in PascalCase:

| Platform name | Package | Prefix | Canonical name |
| --- | --- | --- | --- |
| `Button` | `@failte/ds-react` | none | `Button` |
| `FailteButton` | `@failte/ds-vue` | `Failte` | `Button` |
| `ftng-button` | `@failte/ds-angular` | `ftng-` | `Button` |
| `failte-text-field` | `@failte/ds-wc` | `failte-` | `TextField` |

A prefix is removed only when it is clear. When it isn't, the whole name is kept, so the component gets its own entry, and a note says so.

**Tags and Angular selectors.** The prefix is the part before the first hyphen. It is removed when:

- two or more tags in the package share it, such as `ftng-` in `ftng-button` and `ftng-card`, or
- it is the npm scope, such as `failte-` in `@failte/ds-wc`. This works even for a package with one tag.

**PascalCase names (React, React Native, Vue).** The prefix is the first word, such as `Failte` in `FailteButton`. It is removed when:

- it is the npm scope, such as `Failte` in `@failte/ds-vue`, or
- three or more names in the package share it, and each has more words after it, such as `Cv` in `CvButton`, `CvCard` and `CvTextField`.

**Subpaths.** Each subpath's prefix is found on its own, since a package's icons often have none while its components do. When `DsButton`, `DsCard` and `DsLink` in a package's `"."` share `Ds`, their canonical names are `Button`, `Card` and `Link`, while `CloseIcon` and `AddIcon` in `./icons` keep theirs. When every name in a subpath starts with the main entry's prefix, it is removed there too, even from one name: `ftng-close-icon`, alone in `./icons`, becomes `CloseIcon`. See [Subpaths](#subpaths).

Names are never stripped down to nothing, so `Button`, `ButtonGroup` and `ButtonIcon` keep their names. Two names that share a first word, such as `CardHeader` and `CardBody`, keep it: that could be a prefix or a coincidence.

Entries are listed in platform order (React, React Native, Vue, Angular, Web Components), and in the order each package exports them. Each component's platform names are in that order too.

## The catalog file

Drafted from the built packages in [the first example](#examples):

```json
{
  "description": "Component catalog: one canonical component, and its name on each platform. Drafted by init from the design system packages; review it before scanning.",
  "components": [
    {
      "canonical": "Button",
      "platforms": {
        "react": "Button",
        "vue": "FtButton",
        "angular": "ft-button"
      },
      "classes": {
        "angular": "FtButtonComponent"
      }
    },
    {
      "canonical": "Modal",
      "subcomponents": ["Modal.Header", "Modal.Body"],
      "platforms": {
        "react": "Modal",
        "vue": "FtModal"
      }
    }
  ]
}
```

| Key | What it is | How init fills it in |
| --- | --- | --- |
| `description` | A note for people reading the file. Scans ignore it. | Always the same text. Edit it as you like. |
| `components` | One entry per component. | One entry per canonical name found. |
| `components[].canonical` | The name the component goes by on every platform. Must be unique. | The component's name without its package's prefix. See [How names are matched across platforms](#how-names-are-matched-across-platforms). |
| `components[].subcomponents` | Parts of the component used as `Modal.Header`, counted under their own name and linked to the component. | Only on components that have them. See [Subcomponents](#react-and-react-native). |
| `components[].platforms` | The component's name on each platform, keyed by the entry's name in the config, such as `react` or `react-v2.3.4`. Entries without the component are left out. | The exported name for React, React Native and Vue, the selector for Angular, and the tag for Web Components. |
| `components[].classes` | An Angular component's class, keyed by the entry's name, such as `{ "angular": "FtngCloseIconComponent" }`. A scan uses it to count a class bound to an input, such as `[leadingIcon]="closeIcon"`, as a use of the component; see [Classes bound to inputs](angular.md#classes-bound-to-inputs). Optional: without it, a scan matches such a class by naming and marks it guessed. | The class the package exports, for each Angular component. A catalog drafted before `init` wrote it has none: add it by hand, or delete the catalog and draft it again. |
| `ignored` | Angular directives not to count, as selectors by entry, such as `{ "angular": ["[ftngTrack]"] }`. Scans don't count them either way; it records the decision, so `init` doesn't ask again. Optional. | The directives not chosen when `init` asked. See [Directives](#directives). |

The file contains nothing that names the scanner, so it keeps working if the product is renamed.

## Review the draft

The draft is a best guess. Check it before your first scan:

1. **Read the Check: lines.** `init` lists what it couldn't settle. Each message is explained in [Troubleshooting](#troubleshooting).
2. **Remove what isn't a component.** A PascalCase function that renders, such as a provider or a layout helper, is drafted as a component. Remove anything you don't want in the catalog.
3. **Add what was left out.** Components listed as unclear under **Check:**, components from packages that couldn't be read, and anything exported in a way the rules above don't cover.
4. **Check the matches.** Components that are the same across platforms should share one entry. Merge entries whose names differ, such as React `Dialog` and Vue `FailteModal`, by moving the platform names into one entry and deleting the other.
5. **Choose the canonical names.** Rename any that read badly, such as `FtngButton` when its prefix couldn't be told.
6. **Commit the file.** `init` won't touch it again.

## Examples

**Built packages from npm.** A React, Vue and Angular design system installed in `node_modules`, with built `.d.ts` files:

```bash
npm install
hydrometer init --ds @failte/react @failte/vue @failte/angular
```

```text
Directives in @failte/angular:
  1. [ftTooltip]  0 uses  (FtTooltipDirective)

Which directives should count as design system components? Numbers or names, separated by commas [none]:

Detected 3 platforms:
  React    @failte/react    in (root)
  Vue      @failte/vue      in (root)
  Angular  @failte/angular  in (root)

Drafted ds-components.json with 4 components.

Check:
  - Not in ds-components.json; add any of these @failte/react exports that are components: Icons (its type is Record<string, string>), CreateTheme (it returns { mode: string }), Chart (could not follow it: it comes from @failte/charts).

Wrote ds-scanner.config.json and ds-components.json. Review both, then run: hydrometer scan .
```

Enter counts no directives, so `[ftTooltip]` goes in `ignored`. `FtLinkComponent`, used as `<a ftLink>`, is drafted as `Link`, with the selector `a[ftLink]`. `Icons` is an object and `CreateTheme` returns a theme, so neither belongs in the catalog. `Chart` is re-exported from another package: if it is a component, add it by hand.

**Keep a reviewed catalog and refresh the config:**

```bash
hydrometer init --force --ds @failte/react @failte/vue
```

The config is replaced and the catalog is kept.

**Start the catalog over:**

```bash
rm ds-components.json
hydrometer init --force --ds @failte/react @failte/vue
```

**Write the catalog yourself.** Pass `--no-catalog` to write only the config:

```bash
hydrometer init --no-catalog --ds @failte/react
```

**Try it on the sample repos.** `samples/` already has a config and a catalog, so remove both from a copy:

```bash
cp -R samples /tmp/samples
rm /tmp/samples/ds-scanner.config.json /tmp/samples/ds-components.json
node packages/cli/dist/cli.js init --dir /tmp/samples --ds @failte/ds-react @failte/ds-native @failte/ds-vue @failte/ds-angular @failte/ds-wc
```

## Troubleshooting

**`Kept the existing ds-components.json. To draft a new one, delete it and run init again with --force.`**
A catalog is already there, and `init` never overwrites it. Keep it, or delete it to draft a new one.

**`<package> is not installed, so its components are not in ds-components.json. Install dependencies and run init again with --force.`**
The package isn't in the repo or in `node_modules`. Run `npm install` and then `init --force`. When other packages' components were drafted, the message says to delete `ds-components.json` first, since `init` keeps an existing catalog. With `--catalog-only`, the message ends with `run init --catalog-only again` instead.

**`Found no components in the design system packages, so ds-components.json was not written.`**
No package could be read, or none exported anything that counts as a component. The lines above it under **Check:** say why for each package.

**`Found no components in <package>.`**
The package was read, but none of its exports counted as a component. Check that it is a design system package and that its types entry is the file that exports the components. Any unclear exports are listed in a separate note.

**`<package> has no type declarations (no "types", "typings" or "exports" types, and no index.d.ts), so its components are not in ds-components.json. Add them by hand.`**
`init` found no TypeScript file to start from. See [Type declarations](#type-declarations) for where it looks. Packages that ship JavaScript only can't be read: add their components by hand.

**`<package>/<subpath>: its types file, <path>, doesn't exist, so its components are not in ds-components.json. If the package isn't built, build it and run init again with --force.`**
A subpath in `exports` names types that aren't there, usually because the package is in the repo and its build output isn't committed. For a wildcard subpath, the note says no file matches its types. The other subpaths are still read. Build the package, delete `ds-components.json` if one was written, and run `init --force`, or add the subpath's components by hand. See [Subpaths](#subpaths).

**`<package> has no Custom Elements Manifest ("customElements" in its package.json), so its tags are not in ds-components.json. Add them by hand.`**
Web components are read from the manifest only. Ask the design system team to publish one, for example with the Custom Elements Manifest analyzer, or add the tags by hand.

**`Could not read the Custom Elements Manifest of <package>: <reason>`**
The file named by `customElements` is missing or isn't valid JSON. Check the path in the package's `package.json`.

**`These directives are not counted: <selector> (<n> uses), ... Run init --catalog-only in a terminal to choose which to count, ...`**
`init` had no terminal to ask in, so it decided no directives. Run `init --catalog-only` in a terminal to choose, or add each selector to `components` or `ignored` by hand. See [Directives](#directives).

**`Not in ds-components.json; add any of these <package> exports that are components: <name> (<reason>), ...`**
These exports might be components, but the rules couldn't tell. Add the ones that are. The reasons are:

| Reason | Meaning |
| --- | --- |
| `it returns <type>` | A PascalCase function whose return type isn't one that renders. |
| `its type is <type>` | A variable whose type isn't a known component type. |
| `it is the result of calling <function>()` | A variable set to a call that isn't a known component wrapper, and whose function couldn't be followed to tell what it makes, such as one from another package. |
| `could not follow it: it comes from <package>` | Re-exported from another package, which isn't read. |
| `could not follow it: <path> was not found` | A re-export points to a file that doesn't exist, often because the package was built incompletely. |
| `could not follow it: ...` (other) | The export goes through a namespace (`export * as ns`), or names something the file doesn't declare. |

**`<names> in <package> may share the prefix "<word>"; their canonical names keep it.`**
Two components share a first word, which may or may not be a prefix. If it is, remove it from their canonical names so they match the other platforms.

**`<package> has one component, <tag>, so its prefix can't be told; its canonical name keeps the whole tag.`**
With a single tag and a prefix that isn't the npm scope, `init` can't tell the prefix from the name. Rename the canonical name, or move the tag into the matching entry.

**`The tags in <package> don't share a prefix, so their canonical names keep the whole tag.`**
The package's tags start differently, such as `ab-button` and `cd-card`. Rename the canonical names, or merge the entries by hand.

**`<name> and <name> both have the canonical name <canonical> on <entry>, so <name> has its own entry, <other>. Merge or rename them.`**
Two packages in one config entry export components with the same canonical name, such as an old and a new design system that both have a `Button`. An entry can name one component per catalog entry, so the second got its own. Rename it to something that tells them apart, or give the second package its own config entry with an `adapter` and run `init --catalog-only` on a fresh catalog.

**`--catalog-only uses the packages in ds-scanner.config.json, so it doesn't take --ds. Edit the config to change them.`**
Change the packages in the config, then run `init --catalog-only` without `--ds`.

**`--catalog-only never overwrites ds-components.json, so it doesn't take --force. Delete the file to draft a new one.`**
Delete `ds-components.json` (commit or copy it first to keep your edits), then run `init --catalog-only`.

**`--catalog-only and --no-catalog can't be used together.`**
Drop one: `--catalog-only` writes only the catalog, `--no-catalog` only the config.

**`No ds-scanner.config.json in <folder>. Run init to write a config and draft the catalog together.`**
`--catalog-only` needs a config. Run `init` without it, or pass the repo with `--dir`.

**`ds-components.json already exists, and init never overwrites it. Delete it to draft a new one.`**
Keep the catalog and edit it by hand, or delete it and run `init --catalog-only` again.

**`Could not draft ds-components.json: <message>`**
Something unexpected went wrong while reading the packages. The config was still written. Run `init` again with `--no-catalog` to skip the catalog, and report the message.

**A component is missing from the draft, but there's no note about it.**
It was put in the "not a component" group: for example, a component exported in lowercase, or a Vue component written as a plain function. Add it by hand.

**A component on one platform didn't join its entry on another.**
Their canonical names differ, usually because a prefix wasn't removed. Merge the entries by hand. See [How names are matched across platforms](#how-names-are-matched-across-platforms).
