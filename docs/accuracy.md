# Accuracy against a hand count

The sample apps check every case the scanner handles, but they were written for the scanner. This page records checks against real code: public open-source repos on every platform, pinned to a commit, where design system components were counted by hand and compared with a scan.

This page is for anyone deciding whether to trust the numbers, and for maintainers repeating the check. It covers:

- [Result](#result)
- [The repos and components](#the-repos-and-components)
- [How the hand count was done](#how-the-hand-count-was-done)
- [How the scan was run](#how-the-scan-was-run)
- [What this check doesn't cover](#what-this-check-doesnt-cover)
- [Repeat the check](#repeat-the-check)

## Result

Every one of the 38 components matched the hand count exactly, and so did every instance's file and line: 1,922 instances, with no differences to explain. React was checked on 16 December 2026, and Vue, Angular, React Native and web components on 21 December 2026.

The pass mark was each component within 2% of the hand count, or exact below 50 instances, with every difference explained.

**React**, 419 instances:

| Repo | Component | Hand count | Scan | Difference |
| --- | --- | --- | --- | --- |
| `tektoncd/dashboard` | `Button` | 33 | 33 | 0 |
| `tektoncd/dashboard` | `InlineNotification` | 20 | 20 | 0 |
| `tektoncd/dashboard` | `TextInput` | 13 | 13 | 0 |
| `tektoncd/dashboard` | `Dropdown` | 3 | 3 | 0 |
| `tektoncd/dashboard` | `Accordion` | 3 | 3 | 0 |
| `gitify-app/gitify` | `Text` | 140 | 140 | 0 |
| `gitify-app/gitify` | `Stack` | 134 | 134 | 0 |
| `gitify-app/gitify` | `Button` | 36 | 36 | 0 |
| `gitify-app/gitify` | `IconButton` | 31 | 31 | 0 |
| `gitify-app/gitify` | `Banner` | 6 | 6 | 0 |

**Vue**, `nextcloud/deck`, 138 instances:

| Component | Hand count | Scan | Difference |
| --- | --- | --- | --- |
| `NcActionButton` | 63 | 63 | 0 |
| `NcButton` | 31 | 31 | 0 |
| `NcActions` | 21 | 21 | 0 |
| `NcModal` | 10 | 10 | 0 |
| `NcAppSidebarTab` | 8 | 8 | 0 |
| `NcColorPicker` | 5 | 5 | 0 |

**Angular**, `bitwarden/clients`, 713 instances:

| Component | Selector | Kind | Hand count | Scan | Difference |
| --- | --- | --- | --- | --- | --- |
| `BitIconButton` | `button[bitIconButton]:not(button[bitButton])` | Attribute component | 249 | 249 | 0 |
| `BitLink` | `a[bitLink], button[bitLink]` | Attribute component | 181 | 181 | 0 |
| `BitCallout` | `bit-callout` | Element component | 147 | 147 | 0 |
| `BitBadge` | `span[bitBadge], bit-badge` | Both | 89 | 89 | 0 |
| `Tooltip` | `[bitTooltip]` | Directive | 37 | 37 | 0 |
| `BitRadio` | `input[type=radio][bitRadio]` | Attribute component | 10 | 10 | 0 |
| `BitKbd` | `bit-kbd` | Element component | 0 | 0 | 0 |

None of these instances is `guessed`. `BitKbd` was chosen from the design system's exports before anything was counted; the apps don't use it, and the scan agrees.

**React Native**, `pagopa/io-app`, 398 instances:

| Component | Hand count | Scan | Difference |
| --- | --- | --- | --- |
| `IoButton` | 195 | 195 | 0 |
| `ListItemNav` | 83 | 83 | 0 |
| `Banner` | 57 | 57 | 0 |
| `Badge` | 29 | 29 | 0 |
| `ListItemTransaction` | 17 | 17 | 0 |
| `LoadingSpinner` | 9 | 9 | 0 |
| `H1` | 8 | 8 | 0 |

**Web components**, `GoogleChrome/chromium-dashboard`, 254 instances:

| Component | Hand count | Scan | Difference |
| --- | --- | --- | --- |
| `sl-skeleton` | 121 | 121 | 0 |
| `sl-button` | 72 | 72 | 0 |
| `sl-icon-button` | 18 | 18 | 0 |
| `sl-dialog` | 15 | 15 | 0 |
| `sl-checkbox` | 15 | 15 | 0 |
| `sl-relative-time` | 11 | 11 | 0 |
| `sl-drawer` | 1 | 1 | 0 |
| `sl-popup` | 1 | 1 | 0 |

**Bugs found and fixed on the way.** The first scans of the four new repos found scanner bugs, which were fixed before the counts above, each with a sample or test written for it, never code copied from the repos:

- **Angular NgModules.** A catalog drafted from Bitwarden's design system left out the components its NgModules export, such as `bit-label` in `FormControlModule`, so about 1,000 instances were `unresolved`. `init` now reads `exports: [...]` in source and `static ɵmod` in built packages. See [Angular](catalog.md#angular) in the catalog guide.
- **Attribute component names.** `input[type=radio][bitRadio]` was named `Type`, from the first attribute. It's now named from the attribute without a value, `BitRadio`.
- **Angular Material.** A design system built on Material scanned with no design system instances, because Material's components counted as another package's. When an entry's packages include `@angular/material`, it's now `ds`. See [Angular Material](angular.md#angular-material).
- **Vue packages built by vue-tsc.** `init` drafted no components from `@nextcloud/vue`: its declarations import `./index.ts`, meaning `index.d.ts`, and wrap components with slots in `__VLS_WithTemplateSlots`. Both are now followed, and its custom directives are left out. See [Vue](catalog.md#vue) in the catalog guide.
- **pnpm workspace aliases and unbuilt packages.** io-app imports its design system as `@io-app/design-system`, an alias for the package in the repo, and that package's `types` names a build output that isn't committed. `init` now follows `workspace:` and `npm:` aliases, and falls back to a package's `source` field. See [Apps and libraries](init.md#apps-and-libraries) and [Type declarations](catalog.md#type-declarations).
- **Heading names.** `H1` to `H6` weren't drafted, because component names needed a lowercase letter to tell them from constants. They're now components. See [React and React Native](catalog.md#react-and-react-native) in the catalog guide.

One problem needs more work in `init`: Bitwarden's design system is a TypeScript path alias, not a dependency, and `init` can't set that up yet. The workaround is in [How the scan was run](#how-the-scan-was-run).

## The repos and components

| Platform | Repo | License | Commit | Design system |
| --- | --- | --- | --- | --- |
| React | [`tektoncd/dashboard`](https://github.com/tektoncd/dashboard) | Apache-2.0 | `8b54391f277ce825d72d717671789aae0441ccf9` | IBM's Carbon, `@carbon/react` 1.121.0 |
| React | [`gitify-app/gitify`](https://github.com/gitify-app/gitify) | MIT | `2b7188632ac7273012c4b6b754ae533140689d60` | GitHub's Primer, `@primer/react` 38.49.0 |
| Vue | [`nextcloud/deck`](https://github.com/nextcloud/deck) | AGPL-3.0 | `cb54933da3f3c52d1f6c6a3c2d410d7ff3d56262` | `@nextcloud/vue` 9.15.0 |
| Angular | [`bitwarden/clients`](https://github.com/bitwarden/clients) | GPL-3.0, with some folders under the Bitwarden License v1.0 | `85ec15a97f9f138af9c040a4b2cd0d4afc07e174` | Bitwarden's own, `@bitwarden/components` in `libs/components` |
| React Native | [`pagopa/io-app`](https://github.com/pagopa/io-app) | EUPL-1.2 | `b131866ae2faa4217274122aa8fd9994dc8c09ff` | `@pagopa/io-app-design-system` 10.2.0, in `libs/design-system` |
| Web components | [`GoogleChrome/chromium-dashboard`](https://github.com/GoogleChrome/chromium-dashboard) | Apache-2.0 | `2b572257e0bc411b29895c333016c7ae42d0a95e` | Shoelace, `@shoelace-style/shoelace` 2.20.1 |

Each is a real, maintained product built on a design system, and they differ:

- **The Tekton dashboard** is a monorepo with its own component package built on Carbon. **Gitify** is an Electron app.
- **Deck**, the Nextcloud Kanban board, uses a public Vue 3 design system package.
- **Bitwarden's** design system is in the same repo, with many attribute selectors such as `button[bitButton]`, and it scanned at 0% before attribute selectors were counted.
- **io-app**, Italy's public services app, is a pnpm monorepo whose app imports its design system under an alias.
- **chromestatus.com**, the Chromium dashboard, writes Shoelace tags directly in its Lit screens. Home Assistant was tried first and rejected: its design system is its own `ha-*` elements, which subclass Web Awesome classes and have no manifest, so only 141 direct Web Awesome tags could be counted, 120 of them `wa-divider`.

The components were chosen before anything was counted, from the names each repo imports from its design system, without looking at how often they're used. Each platform's set includes a common component and a rare one, and these where the repo has them:

- **React:** one imported under another name. Tekton's own `TextInput` wraps Carbon's, imported as `CarbonTextInput`.
- **Vue:** a parent and its items, `NcActions` and `NcActionButton`. Deck has no design system component written in kebab case, such as `<nc-button>`, or registered globally, so that case isn't covered.
- **Angular:** three attribute components, two element components, one that's both (`BitBadge`), and a directive (`[bitTooltip]`).
- **React Native:** `H1`, a name the scanner used to skip. io-app's only platform file, `AnimatedNumericText.ios.tsx`, uses no design system component, so a `.ios.tsx` or `.android.tsx` file isn't covered.
- **Web components:** a parent and its child, `sl-dialog` and `sl-button`. No file in chromium-dashboard uses Shoelace from JSX, Vue or Angular, so a tag inside another framework isn't covered.

## How the hand count was done

Each count followed the rules in the platform's guide, worked out from the source without running the scanner:

- **Files.** Every file git tracks that the platform reads, except declaration files (`.d.ts`) and the files a scan leaves out by default: `*.test.*`, `*.spec.*`, `*.stories.*` and `dist/` folders. See [Files left out](scan.md#files-left-out).
- **Instances.** Each start tag of the component, in a comment-free part of the code the platform reads. A closing tag isn't an instance. A tag written once inside a `.map()`, a `v-for` or an `@for` is one instance, because the count is of the code, not of what renders.

A short script listed every candidate for each repo, with where it sits. It didn't decide anything: the lists were read, and the rules applied by hand.

**React**, as [What is counted](react.md#what-is-counted) describes: JSX tags in a file that imports the component from the design system package, under its own name or another. A subcomponent such as `Stack.Item` counts under its own name.

- **Tekton dashboard:** all 173 listed lines were read. One `<Button>` is inside a JSX comment and wasn't counted.
- **Gitify:** the 347 tags were tallied, and every other line naming a component was read: all three are comments, such as `// Primer's Stack zeroes its own padding`.

Neither repo re-exports these components from its own files, imports the package as a namespace (`import * as`), or uses a default import from it.

**Vue**, as [counting Vue components](vue.md) describes: tags in `.vue` templates of files that import the component from `@nextcloud/vue` or a subpath such as `@nextcloud/vue/components/NcButton`. The script also listed kebab-case tags such as `<nc-button>` and tags inside HTML comments. There were none of either for these components: all 138 instances are PascalCase tags in 31 `.vue` files. Deck's only kebab-case tags are vue-router's `<router-view>` and `<router-link>`.

**Angular**, as [counting Angular components](angular.md) describes: elements in inline templates and in the `.html` files a component's `templateUrl` names, matched against each selector, under `apps/` and `libs/` but not the design system's own `libs/components/`. The script printed every start tag with its attributes, so each selector could be checked by hand, including `:not(button[bitButton])`. Three `<bit-callout>` tags weren't counted: one is inside an HTML comment, and two are in `.html` files that no `templateUrl` names.

The directives follow `init`'s directive question. `[bitTooltip]` was chosen to count: it's in the catalog under `components`, as `Tooltip`. The other 40 directives were left undecided, so they aren't counted. One of them, `bit-hint`, has an element selector, so its 166 tags are `unresolved`; they're not in the chosen components.

**React Native**, as [counting React Native components](react-native.md) describes: JSX tags in a file that imports the component from `@io-app/design-system`, under `apps/main-app/`. The script found one more `ListItemNav` than the scan, at `CiePlaygrounds.tsx:66`: it's `ReadonlyArray<ListItemNav>`, a TypeScript type argument, not a tag, so the hand count is 83. No tag of these components is inside a comment. `RadioItem`, chosen at first as the rare component, turned out to be unused in `main-app`, so three more were chosen from the imports list: `LoadingSpinner`, `ListItemTransaction` and `ButtonLink`. `RadioItem` and `ButtonLink` have no instances in either count, and aren't in the table.

**Web components**, as [counting web components](web-components.md) describes: tags in HTML files and in Lit `html` templates, in every tracked file. The script parsed each JavaScript and TypeScript file and said whether each tag is in an `html` template, another string, or a comment. Four tags weren't counted:

- One `<sl-icon-button>` in `client-src/components.js` is in a comment.
- Three `<sl-relative-time>` tags in `chromedash-link_test.ts` are in plain template strings, the expected output of a test, not in `html` templates.

Ten files have markup problems, such as an unclosed `<b>`. The scan still counts their instances and marks them `recovered`, and the 18 recovered instances of these components match the hand count too.

## How the scan was run

Each repo was set up with `init`, naming its design system package, and scanned. The clones of Bitwarden, io-app and chromium-dashboard are named `bw`, `io` and `cd`:

```bash
hydrometer init --dir dashboard --ds @carbon/react
hydrometer init --dir gitify --ds @primer/react
hydrometer init --dir deck --ds @nextcloud/vue
hydrometer init --dir io --ds @io-app/design-system
hydrometer init --dir cd --ds @shoelace-style/shoelace
hydrometer scan dashboard gitify --out out
hydrometer scan deck bw io cd --out out
```

Dependencies weren't installed. Two repos needed one package's files for `init` to draft the catalog: `@nextcloud/vue` 9.15.0 for its declarations, and `@shoelace-style/shoelace` 2.20.1 for its manifest. Each package's published tarball was unpacked into the repo's `node_modules`, with nothing else. The scans themselves don't need them.

**Bitwarden needs a workaround** until `init` can set up a design system that's a path alias. `@bitwarden/components` is a TypeScript path alias to `libs/components`, not a dependency, so `init` doesn't offer it, and its `package.json` names no types entry. In the clone, `"types": "src/index.ts"` was added to `libs/components/package.json`, the config was written by hand, and `init --catalog-only` drafted the catalog. `[bitTooltip]` was then added under `components`, as [How the hand count was done](#how-the-hand-count-was-done) says. The config:

```json
{
  "platforms": {
    "angular": {
      "packages": ["@bitwarden/components"],
      "paths": ["apps/**", "libs/**"]
    }
  },
  "scan": { "ignore": ["libs/components/**"] }
}
```

The scans found:

| Repo | Files | Ignored | Design system instances | Unresolved |
| --- | --- | --- | --- | --- |
| dashboard | 458 | 118 | 280 | 13 |
| gitify | 569 | 288 | 451 | 12 |
| deck | 769 | 9 | 260 | 8 |
| bw | 6613 | 2109 | 4778 | 166 |
| io | 2821 | 1424 | 3759 | 73 |
| cd | 1029 | 0 | 455 | 0 |

In `cd`, 10 files have markup problems, and their instances are marked `recovered`. Bitwarden had 24 instances matched only by Angular's naming convention, all of them Angular's own `<router-outlet>` and `<cdk-virtual-scroll-viewport>`, which aren't design system components and aren't listed. The scans each took under 5 seconds; Bitwarden's, the largest, used about 320 MB of memory.

The scan's counts are the `ds` instances of each component in `out/<repo>/instances.jsonl`. Each scan warns that the repo has uncommitted changes, because `init` wrote its config into the clone.

## What this check doesn't cover

- **Counted instances, not the rest.** Props and unresolved instances weren't counted by hand.
- **Cases these repos don't have:** a Vue component written in kebab case or registered globally, a React Native design system component in a `.ios.tsx` or `.android.tsx` file, and a web component used from JSX, Vue or Angular. The samples cover them. See [Compare a scan with the expected results](expected-results.md).
- **A design system that's a TypeScript path alias,** such as Bitwarden's, which `init` can't set up yet.
- **A count of the code.** Like the scanner, the hand count counts tags as written, not how many times they render.

## Repeat the check

1. Clone each repo and check out its commit from [The repos and components](#the-repos-and-components):

   ```bash
   git clone https://github.com/bitwarden/clients.git bw
   git -C bw checkout 85ec15a97f9f138af9c040a4b2cd0d4afc07e174
   ```

2. For Deck and chromium-dashboard, unpack the design system package's tarball into `node_modules`, at the version in the table. For Bitwarden, apply the workaround in [How the scan was run](#how-the-scan-was-run).
3. Run `init` and `scan` as in [How the scan was run](#how-the-scan-was-run).
4. Count each component's `ds` instances in `out/<repo>/instances.jsonl`:

   ```bash
   node -e 'const n={};for(const l of require("fs").readFileSync(process.argv[1],"utf8").split("\n").filter(Boolean)){const i=JSON.parse(l);if(i.source==="ds")n[i.component]=(n[i.component]??0)+1}console.log(n)' out/deck/instances.jsonl
   ```

5. Compare them with the tables in [Result](#result). A difference means the scanner, or one of these repos at that commit, has changed; check it by hand as in [How the hand count was done](#how-the-hand-count-was-done), and record what you find here.

To check other repos or components, choose the components before counting, count by hand first, then scan, and add the results to this page.
