# Hydrometer sample repos

Test material for [Hydrometer](../README.md), the design system usage scanner. This folder is one monorepo with:

- **`packages/`**: a fake `@failte` design system for five platforms, and its design tokens, `@failte/tokens`, in `packages/ds-tokens`. These packages are never scanned; they exist so the apps have something to import and the scanner has exports to compare against.
- **`apps/`**: seven small apps that use the design system: one per MVP platform, and two that style with Tailwind.
- **`expected/`**: the results a correct scan must produce, generated from markers in the apps.
- **`scripts/`**: `build-expected.mjs`, which writes `expected/`, and `build-repos.mjs`, which builds one repo per app; see [One repo per app](#one-repo-per-app).
- **`ds-scanner.config.json`** and **`ds-components.json`**: the scanner config and component catalog for this monorepo.

Nothing here is meant to build or run. The scanner reads source code statically, so the files only need to be valid syntax.

## The apps

| App | Platform | Design system package | Installed |
| --- | --- | --- | --- |
| `apps/web-react` | React (plus Web Components tags in JSX) | `@failte/ds-react`, `@failte/ds-wc` | 4.2.0, 1.3.0 |
| `apps/mobile-rn` | React Native | `@failte/ds-native` | 3.0.0 |
| `apps/web-vue` | Vue (plus Web Components tags in templates) | `@failte/ds-vue`, `@failte/ds-wc` | 2.1.0, 1.3.0 |
| `apps/web-angular` | Angular (plus Web Components tags in templates) | `@failte/ds-angular`, `@failte/ds-wc` | 2.0.3, 1.1.0 |
| `apps/web-components` | Web Components (HTML and Lit) | `@failte/ds-wc` | 1.0.0 |
| `apps/web-tailwind` | React styled with Tailwind 4 | `@failte/ds-react` | 5.1.0 |
| `apps/web-tailwind3` | Vue styled with Tailwind 3 | `@failte/ds-vue` | 2.4.0 |

## Edge cases covered

| Edge case | Where |
| --- | --- |
| Aliased import (`Button as DSButton`) | `web-react/src/pages/Pay.tsx` |
| Re-export through a local barrel file under a new name | `web-react/src/ui/index.ts`, used in `pages/Settings.tsx` |
| Wrapper component (root element is a design system component) | `web-react` `PrimaryButton`, `mobile-rn` `StatCard`, `web-vue` `SaveButton`, `web-angular` `app-notice`, `web-components` `promo-banner` |
| Wrapper of a wrapper (root element is another wrapper) | `web-react` `PayButton`, whose root is `PrimaryButton` |
| Wrapper of a web component in another framework (root element is a design system tag) | `web-react` `NewBadge`, whose root is `failte-badge` |
| Not a wrapper (root element is a plain element) | `web-react` `AccountSummary`, `web-vue` `UserBadge`, `web-angular` `app-summary` |
| Subcomponents (`Modal.Header`, `Modal.Body`) | `web-react/src/App.tsx` |
| Spread props (`{...props}`) | `web-react/src/components/PrimaryButton.tsx` |
| Dynamic component, counted as unresolved | `web-react/src/pages/Dynamic.tsx`, `web-vue/src/components/DynamicPanel.vue` |
| Ignored test file | `web-react/src/components/Button.test.tsx` |
| File with a syntax error before an instance, counted as recovered | `web-react/src/pages/Promo.tsx` |
| Third-party components (`react-select`, `mat-icon`, Shoelace `sl-button`), each with its package, except the tag, whose package is unknown | React, Angular and Web Components apps |
| Local component built on a third-party one (`Reveal`, whose root is `framer-motion`'s `motion.div`) | `web-react/src/components/Reveal.tsx` |
| Several instances on one line: a card holding two buttons | The `Shortcuts` card in each app: `web-react/src/App.tsx`, `mobile-rn/src/screens/Home.tsx`, `web-vue/src/App.vue`, `web-angular/src/app/app.component.html`, `web-components/index.html` |
| React Native's own components (`View`, `Text`, `Pressable`), which aren't counted and have no marker | `mobile-rn` |
| Platform file suffixes (`.ios.tsx`, `.android.tsx`) | `mobile-rn/src/screens/Profile.*.tsx` |
| Vue: `<script setup>` imports, Options API `components`, global registration with `app.component()`, PascalCase and kebab-case tags, `h()` render function, JSX, a template syntax error | `web-vue` |
| Angular: external `templateUrl` and inline `template`, standalone imports, a template syntax error | `web-angular` |
| Angular selectors: a selector list (`ftng-badge, ftng-label`), an attribute component (`a[ftngLink]`), a component the package exports only through an NgModule (`ftng-field`, in `FtngFieldModule`), a counted directive on a design system tag (`[ftngTooltip]`, two instances on one element) and an ignored directive (`[ftngTrack]`) | `web-angular/src/app/app.component.html`, `packages/ds-angular/src` |
| Angular Material matched by its selectors (`mat-icon`, `<button mat-button>`), and a third-party tag matched only by the naming convention (`ngx-spinner`, marked guessed) | `web-angular/src/app/app.component.html` |
| Web component tags inside another framework | `failte-badge` in JSX (`web-react/src/App.tsx`), a Vue template (`web-vue/src/App.vue`) and an Angular template (`web-angular/src/app/app.component.html`) |
| A framework component whose tag looks like a web component's: `<failte-button>` is the Vue design system's `FailteButton`, not the web component | `web-vue/src/components/UserBadge.vue` |
| Lit `html` tagged templates | `web-components/src/promo-banner.ts` |
| Exports that are not components (`useTheme` hook) | `packages/ds-react/src/useTheme.ts` |
| Angular classes bound to inputs, counted where they're bound with `syntax=input` and `passedTo`: on a design system component, on the app's own `app-notice` in a ternary whose other class, from another package, isn't counted, and in `*ngComponentOutlet` | `web-angular/src/app/app.component.html`, `web-angular/src/app/app.component.ts` |
| Components in a subpath, `/icons`, grouped as one `CloseIcon` across platforms: one made by a factory (`createIcon`), one Vue SFC, and one Angular selector whose prefix comes from the main entry. The React app imports it from `@failte/ds-react/icons` | `packages/ds-react/src/icons`, `packages/ds-vue/src/icons`, `packages/ds-angular/src/icons`, `web-react/src/pages/Pay.tsx` |
| A monorepo with path-scoped platforms | `ds-scanner.config.json` |
| Design tokens in DTCG 2025.10 format: color objects, dimensions with units, aliases and `$type` from groups | `packages/ds-tokens/tokens.json` |
| Token coverage in CSS: token uses, custom properties followed to where they're set, a variable set but never used, shorthands, nearest colors and lengths, an unresolved variable, neutral values, and colors in comments and strings that aren't counted | `web-react/src/styles/app.css` |
| Token coverage in Sass: `$failte-` tokens, Sass variables, `&` nesting, `//` comments and interpolation | `web-react/src/pages/settings.module.scss` |
| Token coverage in Less, a Vue `<style lang="scss">` block, `v-bind()`, Angular's inline `styles`, and `style` attributes in HTML and templates | `web-vue/src/styles/legacy.less`, `web-vue/src/components/StatusPill.vue`, `web-angular/src/app/notice/notice.component.ts`, `web-angular/src/app/app.component.html`, `web-components/index.html` |
| Styles in code, React: a `ThemeProvider` theme followed into styled-components templates, an imported variable with a unit after it, a ternary, an unresolved prop, Emotion `css()` with flat token names and a `&:hover` block, a shared style object used twice, and a `css` prop function given the theme | `web-react/src/theme.ts`, `web-react/src/Root.tsx`, `web-react/src/styles/banner.ts`, `web-react/src/styles/notice.ts`, `web-react/src/components/Fees.tsx` |
| Styles in code, React Native: `StyleSheet.create`, `Platform.select`, numbers as density-independent pixels, `marginVertical`, `shadowColor`, unitless `lineHeight` and `fontWeight`, properties that aren't counted, and a style array | `mobile-rn/src/components/StatCard.tsx` |
| Styles in code, Vue, Angular and Lit: a `:style` binding that falls back to the component's script, `[ngStyle]` and `[style.padding.px]`, and a Lit `css` template with `unsafeCSS` | `web-vue/src/components/StatusPill.vue`, `web-angular/src/app/app.component.html`, `web-components/src/styles.ts` |
| Token modules: nested (`color.brand.primary`) and flat Style Dictionary (`ColorBrandPrimary`) exports | `packages/ds-tokens/tokens.js` |
| Tailwind 4: an `@theme` block with a token, a value equal to a token and plain colors, the default theme, `@apply`, arbitrary values, a `hover:` variant, a negative margin, a class built at run time, and classes in `cva` and `clsx` | `web-tailwind/src/app.css`, `web-tailwind/src/Toolbar.tsx` |
| Tailwind 3: a config with a preset that requires the tokens module, `extend`, a font size tuple, the default theme, `@apply`, and classes in a Vue `class` and a `:class` array with a ternary, an object and a class built at run time | `web-tailwind3/tailwind.config.js`, `web-tailwind3/tailwind.preset.js`, `web-tailwind3/src/styles.css`, `web-tailwind3/src/components/Notice.vue` |

## Expected results

Each instance the scanner should report has a marker comment on the same line:

```text
expect: <source> <Component> [key=value ...]
expect: unresolved
expect: none
```

`source` is `ds`, `local`, `third-party` or `unresolved`. A scan lists only `ds` and `unresolved` instances, so `build-expected.mjs` leaves the others out of `expected/`; their markers say that the scanner tells them apart, and the adapter tests check how each is matched. Extra keys document why the case exists, for example `alias=DSButton` or `wraps=Button`. They use the names of the instance fields in [the adapter contract](../docs/contract.md#instance). `via` takes comma-separated values, `props` takes JSON without spaces, such as `props={"...":true}`, with a space in a value written `\u0020`, and `recovered=true` marks an instance in a file with syntax errors. A `platform=` key overrides the app's platform, for web component tags inside a React app. Every `ds` marker gives all the instance's props, `props={}` for none.

Every instance has a `syntax`. In `.tsx` and `.jsx` files it's `jsx` and in `.vue` files `template`, unless the marker says otherwise, as `syntax=createElement` or `syntax=h` do. In other files, such as `.ts` and `.html`, which can hold render functions, Angular templates, Lit templates or plain HTML, every marker gives it, and `build-expected.mjs` stops with the file and line when one doesn't.

`expect: none` marks a line that shows something that isn't counted, such as a fragment, an HTML element or a tag in a comment. It adds no instance, so a scan that counts something on that line finds an extra instance. The adapter guides link each case they describe, counted or not, to its marked line; see [Each case has a sample](../docs/expected-results.md#each-case-has-a-sample).

Style values for [token coverage](../docs/tokens.md) have markers of their own, one per value counted:

```text
expect-style: token <category>
expect-style: hardcoded <category> exact=<token>
expect-style: hardcoded <category> nearest=<token>~<difference>
expect-style: hardcoded <category> none
expect-style: unresolved <category>
```

`category` is `color`, `spacing`, `type`, `radius` or `shadow`. A hardcoded value names the token suggested for it: `exact=space.4`, `nearest=color.brand.primary~0.1` with its CIEDE2000 difference for a color, or `nearest=font.size.md~1` with its difference in pixels for a length, or `none`. A variable's value is counted where the variable is set, so that's where its marker is. Neutral values, such as `0` and `auto`, have no marker.

A line with several instances has one marker for each, in the order the instances appear on the line, such as `<Card>{/* expect: ds Card props={} */}<Button>Save</Button>{/* expect: ds Button props={} */}`.

The markers are the hand-written ground truth. To rebuild the expected files after changing an app:

```bash
node samples/scripts/build-expected.mjs
```

`build-expected.mjs` writes one file per app to `expected/`, with its instances, the uses of each design system component, its installed versions, its token coverage and hardcoded values, and a `summary.json` with each app's totals and the token coverage. Current totals:

| App | Instances | Unresolved |
| --- | --- | --- |
| web-react | 22 | 1 |
| mobile-rn | 11 | 0 |
| web-vue | 13 | 1 |
| web-angular | 17 | 0 |
| web-components | 8 | 0 |
| web-tailwind | 2 | 0 |
| web-tailwind3 | 2 | 0 |

## One repo per app

This folder is one monorepo, which tests path-scoped platforms in one repo. To test an app in a repo of its own, build each app into its own repo, and scan one:

```bash
node samples/scripts/build-repos.mjs /tmp/sample-repos
node packages/cli/dist/cli.js scan /tmp/sample-repos/web-react --out /tmp/sample-results
```

The script writes `web-react`, `mobile-rn`, `web-vue`, `web-angular`, `web-components`, `web-tailwind` and `web-tailwind3` into the folder, which must not already hold them. Each repo has:

- **the app's files at its root,** so `apps/web-react/src/App.tsx` is `src/App.tsx`;
- **`ds-scanner.config.json`** with an entry for each design system package in the app's `package.json`: its framework's package, and `@failte/ds-wc` as a `web-components` entry with the `failte-` tag prefix in every app but `mobile-rn`. It has the monorepo's `scan.ignore`;
- **`ds-components.json`** with only those entries' names;
- **one git commit,** with a fixed author and date, so the commit is the same on every build.

`init` can't write these files in a split app, because the design system packages aren't installed there, so the script takes them from the monorepo's. Scanned one at a time, the seven repos give each app's file in `expected/` and its line in `summary.json`; a test checks this. Publishing them as public repos is in [BACKLOG.md](BACKLOG.md).

## Rules these samples assume

- **Wrapper:** a local component whose root element is a design system component.
- **Web component tags in other frameworks:** in JSX, Vue and Angular templates, the Web Components adapter reports only the design system's tags, and only when that framework doesn't count the tag as one of its own components.
- **Installed versions:** read from each app's `package-lock.json`, per app and package. The scanner never calls the npm registry. See [Versions](../docs/scan.md#versions).

See [BACKLOG.md](BACKLOG.md) for test cases planned for later phases.
