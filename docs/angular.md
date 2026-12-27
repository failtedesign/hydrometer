# Count Angular components

When a config has an entry with the `angular` adapter, [`hydrometer scan`](scan.md) counts every Angular component instance in the templates of the files that entry covers: external templates (`templateUrl`) and inline templates (`template`). It records each instance's file, line, column, props and source: design system, local, third-party, or unresolved. The results go to `instances.jsonl`, with totals in `snapshot.json` and in the terminal.

This page is for consultants and design system leads reading Angular results, and for anyone checking why a tag was counted the way it was. It covers:

- [Before you start](#before-you-start)
- [Quick start](#quick-start)
- [What is counted](#what-is-counted)
- [How a tag finds its component](#how-a-tag-finds-its-component)
- [Attribute components and directives](#attribute-components-and-directives)
- [Angular Material](#angular-material)
- [The naming convention is a guess](#the-naming-convention-is-a-guess)
- [Tags that match nothing](#tags-that-match-nothing)
- [Props](#props)
- [Files with problems](#files-with-problems)
- [Examples](#examples)
- [Troubleshooting](#troubleshooting)

## Before you start

- **A config with an Angular entry.** [`hydrometer init`](init.md) writes one, such as `"angular": { "packages": ["@failte/ds-angular"], "paths": ["apps/web-angular/**"] }`. An entry with another name needs `"adapter": "angular"`; see [Entries and adapters](scan.md#entries-and-adapters).
- **The design system packages in `packages`.** They decide what counts as `ds`.
- **The catalog, `ds-components.json`, beside the config.** `init` drafts it, with each Angular component's whole selector, such as `ftng-card` or `ftng-badge, ftng-label`, read from the design system package. It's the most reliable way the scan has to recognize design system tags. Without it, the scan falls back on a guess, marks those instances `guessed`, and warns; see [How a tag finds its component](#how-a-tag-finds-its-component). See [Draft the component catalog](catalog.md).
- **No install needed.** The scan never reads `node_modules`, so it gives the same results whether or not the repo's dependencies are installed.

How templates are parsed, including their known limits, is in [How Hydrometer reads Angular templates](angular-parsing.md).

Components with attribute selectors, such as `<a ftngLink>`, and the directives the catalog lists are counted too; see [Attribute components and directives](#attribute-components-and-directives). Web component tags in Angular templates are counted by the Web Components adapter; see [Count web components](web-components.md).

## Quick start

1. Scan the samples:

   ```bash
   hydrometer scan samples
   ```

   ```text
   samples: 63 files, 1 ignored (react 25, react-native 6, vue 18, angular 8, web-components 63)
     ...
     angular: 16 instances (16 ds, 1 recovered; 1 file with syntax errors)
     3 files have syntax errors; see diagnostics.jsonl.
     Token coverage 37.4% (color 50.0%, spacing 29.4%, type 26.1%, radius 60.0%, shadow 0.0%); 67 hardcoded values, 10 unresolved; see values.jsonl.
   ```

2. Open `scan-results/samples/instances.jsonl` and look for `"platform":"angular"`. This is `<ftng-alert>` in the inline template of `apps/web-angular/src/app/summary/summary.component.ts`, at its line in the `.ts` file:

   ```json
   {"component":"ftng-alert","entry":"angular","adapter":"angular","platform":"angular","source":"ds","file":"apps/web-angular/src/app/summary/summary.component.ts","line":11,"column":7,"syntax":"template","props":{"kind":"warning"},"repo":"samples","commit":"fdfb29851de3e5b6c85eaa17f978b37e65a6e49c"}
   ```

3. Check the counts in `snapshot.json`:

   ```json
   "instances": {
     "angular": { "ds": 16 }
   }
   ```

Every field of an instance is described in [the adapter contract](contract.md#instance).

## What is counted

**Files.** The entry's `.ts` files, for components and their inline templates, and the `.html` files a component's `templateUrl` leads to. Other `.html` files, such as `src/index.html` with its `<app-root>`, aren't templates and aren't read. Declaration files (`.d.ts`) are left out, and so are test, story and build files, by [the ignore rules](scan.md#files-left-out).

**Instances.** Each element of a component in a template. `syntax` is `template`. `line` and `column` count from 1, at the `<`. Each case links to a line in the samples that shows it.

| Where the element is | Sample |
| --- | --- |
| A template in an `.html` file that a component's `templateUrl` leads to | [`app.component.html:2`](../samples/apps/web-angular/src/app/app.component.html#L2) |
| An inline template; `line` and `column` are in the `.ts` file | [`summary.component.ts:11`](../samples/apps/web-angular/src/app/summary/summary.component.ts#L11) |
| Inside an `@if` block | [`app.component.html:5`](../samples/apps/web-angular/src/app/app.component.html#L5) |
| Inside an `@for` block | [`app.component.html:6`](../samples/apps/web-angular/src/app/app.component.html#L6) |
| Inside an `@switch` block | [`app.component.html:3`](../samples/apps/web-angular/src/app/app.component.html#L3) |
| Inside an `@defer` block | [`app.component.html:10`](../samples/apps/web-angular/src/app/app.component.html#L10) |
| On an element with `*ngIf` | [`app.component.html:8`](../samples/apps/web-angular/src/app/app.component.html#L8) |
| On an element with `*ngFor` | [`app.component.html:4`](../samples/apps/web-angular/src/app/app.component.html#L4) |
| Inside `<ng-container>` | [`summary.component.ts:11`](../samples/apps/web-angular/src/app/summary/summary.component.ts#L11) |
| Inside `<ng-template>` | [`summary.component.ts:12`](../samples/apps/web-angular/src/app/summary/summary.component.ts#L12) |

**Classes bound to inputs** are counted too, with `syntax` `input`. See [Classes bound to inputs](#classes-bound-to-inputs).

**Names.** An Angular instance is named by its tag, such as `ftng-card`, not by its class, such as `FtngCardComponent`. Angular instances have no `alias`, `parent` or `case`.

**Not counted:**

- HTML elements, such as `<div>` and `<input>`, unless a component in the repo has that selector. Sample: [`app.component.html:1`](../samples/apps/web-angular/src/app/app.component.html#L1).
- Angular's own `<ng-container>`, `<ng-template>` and `<ng-content>`. Sample: [`notice.component.ts:10`](../samples/apps/web-angular/src/app/notice/notice.component.ts#L10).
- Directives the catalog doesn't list, and the ones it lists under `"ignored"`, such as `[ftngTrack]`. Sample: [`app.component.html:19`](../samples/apps/web-angular/src/app/app.component.html#L19).

## Classes bound to inputs

An Angular design system can take a component class as an input and render it inside, as a button does with an icon:

```ts
import { FtngCloseIconComponent } from '@failte/ds-angular/icons';

@Component({ selector: 'app-root', templateUrl: './app.component.html' })
export class AppComponent {
  protected readonly closeIcon = FtngCloseIconComponent;
}
```

```html
<ftng-button [icon]="closeIcon">Close</ftng-button>
```

The template has one tag, `ftng-button`, but it uses two design system components. So a binding to a property set directly to a design system class is an instance of that class's component, where it's bound:

```json
{"component":"ftng-close-icon","source":"ds","line":22,"column":14,"syntax":"input","props":{},"passedTo":{"component":"ftng-button","input":"icon"}}
```

- **Any input counts,** a design system component's, as here, or the app's own, as in `<app-notice [icon]="closeIcon">`. `passedTo.component` is the element's component name, or its tag when it matched none, such as `ng-container`.
- **`*ngComponentOutlet` and `[ngComponentOutlet]`** count too, with `ngComponentOutlet` as the input.
- **A ternary** counts one use of each class it names: `[icon]="open ? closeIcon : openIcon"` is two.
- **The class is matched** through the catalog's [`classes`](catalog.md#the-catalog-file), which `init` writes for each Angular component. When the catalog has no classes for the entry, as one drafted before they were added, the class is matched by naming, and the instance is marked `guessed`: first the tag Angular's naming convention gives it (`FtngCloseIconComponent` gives `ftng-close-icon`), then a canonical name the same as the class's (`CloseIcon`). Without a catalog, it goes by the convention's tag, also marked `guessed`.
- **Not counted:** a class from another package, such as `NgxSpinnerComponent`, and a design system class the catalog's `classes` don't list. Bindings through a signal, an object, the constructor or a base class aren't followed yet; see [Angular classes bound to inputs](scan.md#instancesjsonl).

Samples: [`app.component.html:22`](../samples/apps/web-angular/src/app/app.component.html#L22) to [`24`](../samples/apps/web-angular/src/app/app.component.html#L24), with the properties in [`app.component.ts`](../samples/apps/web-angular/src/app/app.component.ts).

## How a tag finds its component

A template names a component by its selector, such as `<ftng-card>`, while the app's code imports its class, such as `FtngCardComponent`. Only the component's own package says which selector a class has, and the scan never reads `node_modules`. So a tag is matched in this order, and the first match wins:

| Order | Rule | `source` | Example |
| --- | --- | --- | --- |
| 1 | The catalog lists the tag for this entry, on its own or as one element name in a selector list. | `ds` | `<ftng-card>`, from `"angular": "ftng-card"` in `ds-components.json` |
| 2 | A `@Component` in the entry's files has the tag as its selector, or as one of a list, such as `'app-a, app-b'`. | `local` | `<app-summary>`, from `selector: 'app-summary'` in `summary.component.ts` |
| 3 | The entry imports from `@angular/material`, and the tag is a Material component's. | `third-party`, or `ds` when Material is one of the entry's `packages` | `<mat-icon>`; see [Angular Material](#angular-material) |
| 4 | A class imported anywhere in the entry's files matches the tag by Angular's naming convention. Its package decides the source, and the instance is marked `"guessed": true`. | `ds` or `third-party` | `<ngx-spinner>`, from `NgxSpinnerComponent` in `ngx-spinner` |
| 5 | Nothing matches, but the tag is a design system tag of a web component entry. | Not counted by Angular | `<failte-badge>`, counted by the Web Components adapter; see [Tags in other frameworks](web-components.md#tags-in-other-frameworks) |
| 6 | Nothing matches a tag with a hyphen. | `unresolved` | `<x-chart>`; see [Tags that match nothing](#tags-that-match-nothing) |

An element's attributes are matched too, in the same order, so one element can be several instances; see [Attribute components and directives](#attribute-components-and-directives).

**The catalog comes first,** so the tags of a design system that lives in the same repo as the apps are `ds`, even though a `@Component` in the repo declares them.

**One name per component.** A component whose selector lists several element names is counted under the first, in the catalog and in the repo alike. With `"angular": "ftng-badge, ftng-label"`, `<ftng-label>` is an instance of `ftng-badge`. Sample: [`app.component.html:16`](../samples/apps/web-angular/src/app/app.component.html#L16).

**A class name that breaks the convention** is matched by the catalog's selector all the same. The sample design system's `Chip` class has the selector `ftng-chip`; the convention would give `<chip>`, but the catalog lists `ftng-chip`. Sample: [`app.component.html:15`](../samples/apps/web-angular/src/app/app.component.html#L15).

**The naming convention.** Angular's style guide names a class after its selector. A class name without `Component`, `Directive` or `Module`, in kebab case, gives a tag:

| Class | Tag | Matches |
| --- | --- | --- |
| `FtngCardComponent` | `ftng-card` | `<ftng-card>` |
| `NgxSpinnerComponent` | `ngx-spinner` | `<ngx-spinner>` |
| `FtngModule` | `ftng` | `<ftng-tooltip>`, `<ftng-badge>` and any other tag starting with `ftng-` |
| `CdkTableModule` | `cdk-table` | `<cdk-table>`, and `<cdk-header-row>` through its first part, `cdk`, when every imported `cdk` class comes from the same package |

The longest match wins, so `FtngCardComponent` beats `FtngModule` for `<ftng-card>`. The class's import is followed as in React: through barrel files and path aliases, with `via`, and a workspace package in the repo is `local`. Imports from `@angular/core` are never matched, because names such as `Input` aren't components.

The imports can be anywhere in the entry, not only in the component that uses the tag. Angular won't build a template with an element it doesn't know, so a tag in a template is imported somewhere: in the component's standalone `imports`, or in an NgModule.

**When the catalog and an import both match,** the catalog decides that the tag is `ds`, and the import gives its `via`.

## Attribute components and directives

Angular matches a component by its whole selector, not only by its tag. A component with the selector `a[ftngLink], button[ftngLink]` is written as `<a ftngLink>` or `<button ftngLink>`, so the element stays a link or a button. The scan matches selectors the same way:

| Selector | Matches | Doesn't match |
| --- | --- | --- |
| `a[ftngLink]` | `<a ftngLink>`, `<a [ftngLink]="url">`, `<a [(ftngLink)]="url">` | `<span ftngLink>`, `<a [attr.ftngLink]="x">` |
| `[ftngTooltip]` | Any element with `ftngTooltip`, static or bound | |
| `input[type=text]` | `<input type="text">` | `<input [type]="kind">`: a bound value isn't known |
| `span.ftng-chip` | `<span class="big ftng-chip">` | `<span [class]="c">` |
| `button[ftngButton]:not([disabled])` | `<button ftngButton>` | `<button ftngButton disabled>` |

**Where the selector comes from** decides the source, as for tags: the catalog's selectors are `ds`, a `@Component` in the entry is `local`, and Material's are `third-party`. A component found only by the naming convention is matched by an attribute named like its class in kebab case, such as `ngx-tooltip` for `NgxTooltipDirective`, and is marked `guessed`.

**One name per component.** An attribute component is named by the first part of its selector, so `<button ftngLink>` is an instance of `a[ftngLink]`, as `<ftng-label>` is of `ftng-badge`. Sample: [`app.component.html:17`](../samples/apps/web-angular/src/app/app.component.html#L17):

```json
{"component":"a[ftngLink]","entry":"angular","adapter":"angular","platform":"angular","source":"ds","file":"apps/web-angular/src/app/app.component.html","line":17,"column":1,"syntax":"template","props":{"tone":"muted","href":"/help"},"repo":"samples","commit":"fdfb29851de3e5b6c85eaa17f978b37e65a6e49c"}
```

**The matched attribute isn't a prop** when it has no value, as `ftngLink` here. With a value, as in `[ftngTooltip]="hint"`, it's the directive's input, and stays.

**Directives are counted only when the catalog lists them.** A directive, such as `[ftngTooltip]`, adds behavior to an element rather than drawing its own, so whether it counts is the team's choice. [`init`](init.md#choose-the-directives-to-count) lists the design system's directives with how many times the repo uses each, and asks which to count; the others go under `"ignored"` in the catalog, and aren't counted. See [Directives](catalog.md#directives).

**One element can be several instances.** `<ftng-button [ftngTooltip]="saveHint">` is an instance of `ftng-button` and one of `[ftngTooltip]`, at the same line and column, each with the element's props. Both are counted. Sample: [`app.component.html:18`](../samples/apps/web-angular/src/app/app.component.html#L18):

```json
{"component":"[ftngTooltip]","entry":"angular","adapter":"angular","platform":"angular","source":"ds","file":"apps/web-angular/src/app/app.component.html","line":18,"column":1,"syntax":"template","props":{"ftngTooltip":{"expression":true},"tooltipPosition":"bottom"},"repo":"samples","commit":"fdfb29851de3e5b6c85eaa17f978b37e65a6e49c"}
```

## Angular Material

Material's selectors ship with Hydrometer, read from Material's source, so its components are matched by their selectors rather than guessed: `<mat-icon>` is `mat-icon`, and `<button mat-flat-button>` is `button[matButton]`, the first part of `MatButton`'s selector. They're another package's components, so the results don't list them, and they're only matched in an entry that imports from `@angular/material`. When Material is the design system, with `@angular/material` in the entry's `packages`, they're `ds`, even before the catalog is drafted, and listed. Sample: [`app.component.html:11`](../samples/apps/web-angular/src/app/app.component.html#L11) uses `<button mat-flat-button>`, which isn't listed, since the samples' design system isn't Material.

The list covers Material's components, not its directives, such as `matTooltip`. It was read from Material 22; a component Material added later is matched by the naming convention instead, and marked `guessed`. Telling Material's versions apart, and other public design systems, is planned.

## The naming convention is a guess

The catalog is read from the design system's own declarations, so it's accurate. The naming convention isn't: it works for Angular's style guide and for most libraries, but it can be wrong. So every instance it matches has `"guessed": true`. In the samples, `<ngx-spinner>` at [`app.component.html:20`](../samples/apps/web-angular/src/app/app.component.html#L20) is matched to `NgxSpinnerComponent` this way. It's from `ngx-spinner`, not the design system, so the results don't list it.

The scan counts the guessed design system instances on the entry's line, with `1 guessed` after the sources, and in `guessedInstances` in `snapshot.json`. The report says how many there are in its key findings, and marks each in its list of instances. A guessed instance from another package, such as `<ngx-spinner>`, isn't listed.

An entry with design system packages and no Angular names in the catalog gets one warning, because every design system tag in it is a guess:

```text
ds-components.json has no Angular names for platforms.angular, so its design system tags are matched by Angular's naming convention and marked guessed. Draft the catalog with init --catalog-only, or add each component's selector under "angular".
```

When there's no `ds-components.json` at all, the warning says so instead. That happens when `init` ran before the design system packages were installed, since it drafts the catalog from them:

```text
There's no ds-components.json, so the design system tags in platforms.angular are matched by Angular's naming convention and marked guessed. Install the design system packages and draft it with init --catalog-only, or write one with each component's selector under "angular".
```

The convention can be wrong in these ways:

- **A class that doesn't follow the convention.** `export class Button` with `selector: 'ds-btn'` gives the tag `button`, which matches nothing. `<ds-btn>` is `unresolved`.
- **A module named differently from its components.** `DesignSystemModule` exporting `<ftng-card>` gives `design-system`, which matches nothing.
- **Two packages with the same prefix.** If a team imports `FtngChartModule` from another package, `<ftng-chart>` matches it, even if the design system also has a chart.

So: **keep the catalog up to date.** A tag listed there is `ds` whatever its class is named, and isn't a guess. The first two cases show up as tags that match nothing, with a warning that says to add them to the catalog. Third-party tags other than Material's are matched by the convention, so they stay `guessed`.

## Tags that match nothing

A tag with a hyphen that matches nothing is counted as `unresolved`, with `component: null`. It's often a third-party web component used with `CUSTOM_ELEMENTS_SCHEMA`, or a design system component whose class doesn't follow the naming convention. The web component design system's own tags aren't among them: the Web Components adapter counts those. The scan says which tags they are:

- **One warning per tag and entry** in `diagnostics.jsonl`, at its first use, with how many times it's used:

  ```json
  {"level":"warning","message":"apps/web/src/app/report.component.html:4:5: <x-chart> doesn't match a component, so its 3 uses are counted as unresolved. If it's a design system component, add it to ds-components.json for this entry.","file":"apps/web/src/app/report.component.html","line":4,"column":5,"entry":"angular","adapter":"angular"}
  ```

- **One line per repo** in the terminal:

  ```text
  2 Angular tags don't match a component (x-chart, sl-dialog); see diagnostics.jsonl.
  ```

For a design system component, add it to the catalog under the entry, such as `"angular": "x-chart"`, and scan again. For a tag of the web component design system, check that it's in the web component entry's manifest.

## Props

```html
<ftng-card title="Plan" disabled [size]="3" [(open)]="isOpen" (close)="done()" *ngIf="show" #card />
```

| Written as | In `props` |
| --- | --- |
| `title="Plan"` | `"title": "Plan"`: static values are strings |
| `disabled`, with no value | `"disabled": true` |
| `[size]="3"`, `bind-size="3"`, `[tone]="'calm'"`, `[on]="true"` | The literal: `3`, `"calm"`, `true` |
| `[user]="user"`, or any other expression | `{"expression": true}`. The source text is never stored. |
| `[(open)]="isOpen"`, `bindon-open="isOpen"` | `"open": {"expression": true}` |
| `(close)="done()"`, `on-close="done()"` | `"(close)": {"expression": true}`. Outputs keep their brackets, so they never clash with an input of the same name. |
| `*ngIf`, `#card`, `let-item`, `@fade`, `[attr.x]`, `[class.x]`, `[style.x]` | Not props |
| The attribute an attribute component or directive was matched by, with no value, such as `ftngLink` in `<a ftngLink>` | Not a prop of that instance |

Children and projected content are never props.

## Files with problems

A template with syntax errors is still read. Every instance in it has `"recovered": true`, and the file gets one warning at its first error. The sample template `apps/web-angular/src/app/promo/promo.component.html` has a `<div` missing its `>`:

```json
{"level":"warning","message":"apps/web-angular/src/app/promo/promo.component.html:2:3: Opening tag \"div\" not terminated. (1 syntax error). Instances in this file are counted but may be incomplete.","file":"apps/web-angular/src/app/promo/promo.component.html","line":2,"column":3,"entry":"angular","adapter":"angular"}
```

For an inline template, the warning is for the `.ts` file, and counts its TypeScript errors too.

- A file that can't be read is skipped with a warning. A `templateUrl` that leads to a missing file gives `<file>: the file does not exist, so it was skipped.`
- A `template` or `templateUrl` built in code, such as `header + body`, isn't read, and the file gets a warning; see [Templates that aren't read](angular-parsing.md#templates-that-arent-read).
- A catalog that isn't valid JSON gives a warning, and the scan goes on without it.

None of these change the exit code.

## Examples

**The `web-angular` sample.** `app.component.ts` imports components and directives from the design system, `MatButtonModule` and `MatIconModule` from Material, `NgxSpinnerComponent` from `ngx-spinner` and `SummaryComponent` from the repo. In its template, `<ftng-card>`, `<ftng-button>`, `<a ftngLink>` and `[ftngTooltip]` are `ds` because the catalog lists them, `[ftngTrack]` isn't counted because the catalog ignores it, `<mat-icon>` and `<button mat-button>` are `third-party` by Material's selectors, `<ngx-spinner>` is `third-party` and `guessed`, and `<app-summary>` is `local` from `SummaryComponent`'s selector.

**An NgModule app without a catalog.** `app.module.ts` imports `FtngModule` from `@failte/ds-angular`, and templates use `<ftng-card>`, `<ftng-tooltip>` and `<ftng-badge>`. All three match `FtngModule` by its tag, `ftng`, and are `ds`.

**A design system imported through a barrel.** `src/ui/index.ts` has `export { FtngCardComponent } from '@failte/ds-angular'`, and components import from `./ui`. `<ftng-card>` is `ds` with `via: ["src/ui/index.ts"]`.

**A class that breaks the convention.** The design system exports `Button` with `selector: 'ds-btn'`, and there's no catalog. `<ds-btn>` is `unresolved`, and the warning says to add it to the catalog. After adding `"angular": "ds-btn"`, it's `ds`, and not guessed.

**A design system in the same repo.** `libs/ds/` declares `ftng-card`, and `apps/web/` uses `<ftng-card>`. With the catalog listing `ftng-card`, it's `ds`. Without the catalog it would be `local`, because a repo component declares it.

## Troubleshooting

**Many instances are `guessed`.** The catalog has no Angular names for the entry, or is missing tags. Run `init --catalog-only` to draft it, or add each component's selector under the entry's name. Third-party tags other than Material's stay guessed.

**A directive isn't counted.** The catalog doesn't list it, or lists it under `"ignored"`. Run `init --catalog-only` in a terminal to choose the directives it hasn't decided, or move its selector from `"ignored"` to a component under the entry's name.

**`<button mat-button>` is `unresolved` or missing.** The entry doesn't import from `@angular/material`, so Material's selectors aren't used. Check that the entry's `paths` cover the file that imports `MatButtonModule`.

**Design system tags are missing, counted as `local`.** The design system lives in the repo and the catalog doesn't list its tags. Add them to the catalog, which is checked first.

**Design system tags are `unresolved`.** Their classes don't follow the naming convention, or the catalog is missing. Run `init --catalog-only` to draft the catalog, or add the tags to it by hand under the entry's name.

**Design system tags are missing, counted as `third-party`.** The class they matched comes from a package that isn't in the entry's `packages`. Add the design system package. If another package's class matched by mistake, add the tag to the catalog, which is checked first.

**A local component is `unresolved`.** Its `@Component` isn't in the entry's `paths`, or its selector isn't a plain string. Check the entry's `paths` in the config.

**An external template's components are missing.** Check that the `.html` file is in `files.jsonl` with the Angular entry, and that a component's `templateUrl` names it as written, beside the component file. A template that no component points to isn't read.

**Many `unresolved` tags are web components.** Templates with `CUSTOM_ELEMENTS_SCHEMA` use them freely. The design system's own web components are counted by the Web Components adapter once its entry has a manifest; other libraries' tags, such as Shoelace's, stay `unresolved` in Angular.
