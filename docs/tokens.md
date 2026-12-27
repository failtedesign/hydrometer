# Measure token coverage

A design system ships its colors, spacing, type, radii and shadows as design tokens, so that a team that uses them stays in step when the design system changes. Code that writes `#5b2bd6` instead of `var(--failte-color-brand-primary)` looks the same today and drifts tomorrow. [`hydrometer scan`](scan.md) measures **token coverage**: of the style values in a repo's stylesheets, in its code, such as React's `style` props, styled-components and React Native's `StyleSheet.create`, and in its Tailwind classes, how many use a token and how many are written out. It lists every hardcoded value with the token it could use instead.

This page is for consultants and design system leads setting up scans and reading their results, and for anyone checking why a value was or wasn't counted. It covers:

- [Before you start](#before-you-start)
- [Quick start](#quick-start)
- [The `tokens` key](#the-tokens-key)
- [The tokens file](#the-tokens-file)
- [What is counted](#what-is-counted)
- [Token uses, hardcoded, neutral and unresolved](#token-uses-hardcoded-neutral-and-unresolved)
- [Styles in code](#styles-in-code)
- [Tailwind](#tailwind)
- [Suggested tokens](#suggested-tokens)
- [The results](#the-results)
- [Read the numbers](#read-the-numbers)
- [Examples](#examples)
- [Limits](#limits)
- [Troubleshooting](#troubleshooting)

## Before you start

- **A config.** Write one with [`hydrometer init`](init.md). It looks for the design tokens and writes the `tokens` key when it finds them.
- **The design tokens as a DTCG file.** A JSON file in the [Design Tokens Community Group format](https://www.designtokens.org/), where each token has a `$value`. Most token tools, such as Style Dictionary, Tokens Studio and Figma's variables export, write one. It's usually in the design system's tokens package, such as `node_modules/@failte/tokens/tokens.json`.
- **Node 22 or later.**

`scan` reads files only. It never runs a build or the repo's code, so a value worked out at build time, such as a Sass function's result, can't be known. See [Limits](#limits).

> **Install:** `npm install -g hydrometer`, or run it without installing with `npx hydrometer`. See [Install Hydrometer](install.md).

## Quick start

1. **Run `init`.** When it finds a tokens file, it says so and writes the `tokens` key:

   ```text
   Found 34 design tokens in node_modules/@failte/tokens/tokens.json, to measure token coverage. Code that imports them from @failte/tokens uses them too.
   ```

   ```json
   "tokens": {
     "files": ["node_modules/@failte/tokens/tokens.json"],
     "cssPrefix": "--failte-",
     "modules": ["@failte/tokens"]
   }
   ```

   For a repo with a config already, add the key by hand. See [The `tokens` key](#the-tokens-key).

2. **Scan.**

   ```bash
   hydrometer scan .
   ```

   Each repo gets a line with its coverage:

   ```text
   Token coverage 37.4% (color 50.0%, spacing 29.4%, type 26.1%, radius 60.0%, shadow 0.0%); 67 hardcoded values, 10 unresolved; see values.jsonl.
   ```

3. **Look at the hardcoded values.** Each is a line of `values.jsonl`, with the token it could use:

   ```json
   {"file":"apps/web-components/index.html","line":19,"column":23,"entries":["web-components"],"property":"margin","value":"8px","category":"spacing","kind":"hardcoded","suggestion":{"token":"space.2","code":"var(--failte-space-2)","value":"8px","match":"exact"},"repo":"samples","commit":"29602b739df2dbff66635db539748f0cff29761a"}
   ```

4. **Write the report.** [`hydrometer report`](report.md) charts the coverage of each category and lists the hardcoded values by suggested token, with links to their lines.

## The `tokens` key

The `tokens` key in `ds-scanner.config.json` names the tokens files and how tokens are written in code:

```json
"tokens": {
  "files": ["node_modules/@failte/tokens/tokens.json"],
  "cssPrefix": "--failte-",
  "sassPrefix": "$failte-",
  "lessPrefix": "@failte-",
  "modules": ["@failte/tokens"]
}
```

| Field | Required | What it is |
| --- | --- | --- |
| `files` | Yes | The DTCG files, relative to the config. Tokens from every file are used together, so a token in one can refer to a token in another. |
| `cssPrefix` | No | What comes before a token's name in a CSS custom property: `--failte-` for `var(--failte-color-brand-primary)`. It starts with `--`. Without it, `--`. |
| `sassPrefix` | No | The same for Sass variables: `$failte-` for `$failte-color-brand-primary`. It starts with `$`. Without it, the CSS prefix with `$` for `--`. |
| `lessPrefix` | No | The same for Less variables: `@failte-` for `@failte-color-brand-primary`. It starts with `@`. Without it, the CSS prefix with `@` for `--`. |
| `modules` | No | The JavaScript modules that export the tokens, such as `["@failte/tokens"]`. Code that imports a token from one of them, such as `color.brand.primary` from `@failte/tokens`, uses that token. Its subpaths, such as `@failte/tokens/native`, count too. Without it, styles in code are still read, but only a `var()` in a string can be a token use. See [Styles in code](#styles-in-code). |

A token's name in code is its path in the tokens file joined with `-`. The token `color.brand.primary` is `var(--failte-color-brand-primary)` in CSS, `$failte-color-brand-primary` in Sass and `@failte-color-brand-primary` in Less. A variable with the prefix whose name isn't a token, such as `var(--failte-legacy)`, is treated as any other variable: see [Variables](#variables).

### How `init` finds the tokens

`init` looks for JSON files with a `$value` in them, up to three folders deep, in:

- the design system packages' folders;
- packages in the repo in the same npm scope, such as `packages/ds-tokens` for `@failte/tokens`;
- the installed packages of that scope, in `node_modules/@failte/`, at the repo's root and in each app.

It takes the folder with the most tokens. It works out `cssPrefix` from a stylesheet in the same package that sets the tokens, such as `--failte-color-brand-primary: #5b2bd6;` in `tokens.css`. When there's none, it guesses `--` and the scope, and says so:

```text
Check tokens.cssPrefix, "--failte-": no stylesheet in @failte/tokens sets the tokens, so it's a guess. It's what comes before a token's name in var(), such as var(--failte-color-brand-primary).
```

Tokens it found elsewhere are named in a note, so you can add them to `files`.

When the tokens' package has a JavaScript entry, a `main` or `module` ending in `.js`, `.mjs`, `.cjs`, `.ts` or `.mts`, or an `exports` field, `init` adds the package to `modules` and says so: `Code that imports them from @failte/tokens uses them too.` A package that ships only JSON and CSS gets no `modules`.

## The tokens file

The scanner reads both DTCG formats in use:

| Format | Color | Dimension |
| --- | --- | --- |
| 2025.10 | `{"colorSpace": "srgb", "components": [0.357, 0.169, 0.839], "hex": "#5b2bd6"}` | `{"value": 16, "unit": "px"}` |
| Earlier drafts | `"#5b2bd6"`, or any CSS color | `"16px"`, `"1rem"` |

A token whose `$value` is an alias, such as `"{color.surface.default}"`, has the value of the token it names. A token's `$type` comes from its own `$type`, or from the nearest group above it that has one.

Each token is put in a category by its `$type`, and by the words in its path where the type doesn't settle it:

| Category | Tokens |
| --- | --- |
| Color | `$type` `color`. |
| Spacing | `$type` `dimension`, unless its path says it's a radius or type. |
| Type | `$type` `fontFamily` and `fontWeight`, and dimensions and numbers whose path has `font`, `text`, `typo`, `letter`, `line-height`, `leading`, `tracking` or `weight`. |
| Radius | Dimensions whose path has `radius`, `radii`, `rounded` or `corner`. |
| Shadow | `$type` `shadow`. |

Tokens of other types, such as `duration` and composite `typography` tokens, are read, so a value that refers to one counts as a token use, but they're never suggested.

## What is counted

**Where styles are read.** Stylesheets (`.css`, `.scss`, `.less` and `.pcss`), `<style>` blocks and `style` attributes in `.html` and `.vue` files, the `styles` and inline `template` of Angular components, styles written in code, such as `style` props and styled-components: see [Styles in code](#styles-in-code), and Tailwind's classes: see [Tailwind](#tailwind). A file is read when the config's entries cover it, as for components. A `<style>` block in another language, such as Stylus, gets a warning and isn't read.

**What is counted.** Each value of a property that sets one of the five categories:

| Category | Properties |
| --- | --- |
| Color | `color`, `background-color`, `border-color` and its sides, `outline-color`, `fill`, `stroke`, `caret-color`, `text-decoration-color`, `accent-color` and the other color properties. In `background`, `border`, `outline`, `text-decoration` and `column-rule`, the color parts. |
| Spacing | `margin`, `padding`, `gap`, `inset`, `scroll-margin` and `scroll-padding`, and their sides. |
| Type | `font-family`, `font-size`, `font-weight`, `line-height` and `letter-spacing`, and the parts of `font`. |
| Radius | `border-radius` and its corners. |
| Shadow | `box-shadow` and `text-shadow`. |

**A shorthand counts each part in that part's category.** `padding: 8px 16px` is two spacing values. `border: 1px solid #ccc` is one color value: its width and style aren't counted. `font: 600 1rem/1.5 Inter, sans-serif` is a weight, a size, a line height and a family, all type.

## Token uses, hardcoded, neutral and unresolved

Each value is one of four kinds:

| Kind | What it is | Counted in coverage |
| --- | --- | --- |
| **Token use** | It refers to a token: `var(--failte-space-2)`, `$failte-space-2`, `@failte-space-2`, or a variable set to one. | Yes |
| **Hardcoded** | It's written out: `#5b2bd6`, `16px`, `1.25rem`, `600`, `Inter, sans-serif`. | Yes, and listed in `values.jsonl` |
| **Neutral** | It can't be a token: `0`, percentages, viewport units such as `100vh`, and keywords such as `auto`, `inherit`, `transparent`, `currentColor` and `none`. | No |
| **Unresolved** | It refers to a variable whose value can't be found in the repo, or it's built when the code runs, such as Vue's `v-bind()` or Less's `@{gap}`. Sass's `#{$gap}` is followed like `$gap`. | No, and listed in `values.jsonl` |

### Variables

A variable that isn't a token is followed to where it's set, and the value it's set to is counted once, there. With:

```scss
$card-gap: 12px;

.card { padding: $card-gap; }
.list { gap: $card-gap; }
```

`12px` is one hardcoded spacing value, at the line that sets `$card-gap`, however many places use it. A variable set to a token, such as `--card-bg: var(--failte-color-surface-default);`, is one token use. Custom properties are followed across the repo's files: one set in one stylesheet and used in another is found. A Sass or Less variable is looked for in its own file first. A variable set more than once, such as in a media query, counts each place it's set, and one used for two kinds of value, such as a size and a line height, counts once for each. A variable that's set but never used isn't counted.

A variable that isn't set anywhere in the repo is **unresolved**: its value might be a token, set by another package or at run time, so it's left out of coverage rather than guessed. Setting a token's own variable, such as `--failte-space-2: 8px;` in a theme file, isn't counted.

## Styles in code

Styles written in JavaScript and TypeScript are read too, in `.js`, `.jsx`, `.ts`, `.tsx`, `.mjs`, `.cjs`, `.mts` and `.cts` files and in Vue and Angular templates. Nothing is run: each value is followed through the code the way a reader would, to the literal, token or unknown it comes from.

### Where they're read

| Where | Example |
| --- | --- |
| JSX `style` props | `<div style={{ padding: 16, color: '#5c5770' }}>` |
| React Native `StyleSheet.create`, `StyleSheet.flatten` and `StyleSheet.compose` | `StyleSheet.create({ label: { fontSize: 14 } })` |
| styled-components and Emotion templates | `` styled.section`padding: ${gutter}px 24px;` ``, `` css`color: red;` ``, `createGlobalStyle`, `injectGlobal`, `keyframes` |
| styled-components and Emotion objects | `styled.div({ gap: 8 })`, `styled.div((p) => ({ ... }))`, Emotion's `css({ ... })` and the `css` prop |
| Lit `css` templates | `` css`:host { margin: 12px; }` ``, with `unsafeCSS()` followed |
| Vue `:style` and `v-bind:style` | `<i :style="{ color: color.brand.primary, gap }">` |
| Angular `[ngStyle]`, `[style]` and `[style.<property>]` | `[ngStyle]="{ 'width.px': 120 }"`, `[style.padding.px]="gap"` |

**Templates and strings are read as CSS**, with the same rules as a stylesheet: each part of a shorthand is counted, and a `var()` is followed. Each `${...}` in a template is followed in the code. A unit written right after it, as in `${gutter}px`, is part of its value: with `gutter = 12`, that's `12px`. Nested blocks in an object, such as `'&:hover': { ... }` or `'@media (...)': { ... }`, are read like the rest.

**A file is read** when it mentions styles: `style`, `StyleSheet`, `styled`, `css`, `createGlobalStyle`, `injectGlobal`, `keyframes` or `ThemeProvider`.

### Properties

A camelCase property counts as its CSS property: `backgroundColor` is `background-color`, `borderTopLeftRadius` is `border-top-left-radius`. A quoted CSS name, such as `'font-size'`, is read as written.

React Native has properties of its own:

| Property | Counts as |
| --- | --- |
| `paddingHorizontal`, `paddingVertical`, `paddingStart`, `paddingEnd` | Spacing, as `padding-inline`, `padding-block` and their sides. |
| `marginHorizontal`, `marginVertical`, `marginStart`, `marginEnd` | Spacing, as `margin-inline`, `margin-block` and their sides. |
| `shadowColor`, `textShadowColor`, `tintColor`, `overlayColor` | Color. |
| `boxShadow` | Shadow, as on the web. |
| `shadowOffset`, `shadowRadius`, `shadowOpacity`, `textShadowOffset`, `textShadowRadius`, `elevation` | Not counted: no one of them can match a shadow token. |

### Numbers

| Where | A number such as `16` is |
| --- | --- |
| The web: JSX `style`, styled-components and Emotion objects | `16px`, as React writes it. `lineHeight` and `fontWeight` are unitless, so `1.5` is `1.5` and `600` is `600`. |
| React Native | `16` density-independent pixels, compared with tokens as `16px`. `fontWeight` is unitless. |
| Vue and Angular bindings | As written. Angular's unit in the key, as in `'width.px'` or `[style.padding.px]`, is added: `120px`. |

`0` is neutral everywhere, and `flex` and other properties outside the five categories aren't counted.

### Following values

| The value | How it's counted |
| --- | --- |
| A literal: `16`, `'#5c5770'`, `'1px solid #d9d5e3'` | Hardcoded, or neutral, where it's written. |
| A token from a module in `tokens.modules`: `color.brand.primary`, `space[4]`, `tokens.radius.md` | A token use. |
| A flat Style Dictionary name from it: `ColorBrandPrimary`, `COLOR_BRAND_PRIMARY`, `colorBrandPrimary` | A token use, matched to the token whose path it spells: `color.brand.primary`. |
| A `var()` in a string: `'var(--failte-space-2)'` | A token use, as in CSS. |
| A variable, a member of an object, or an export of another file in the repo | Followed to where it's set, and counted there once, however many places use it. |
| `theme.colors.primary`, `props.theme...`, or `useTheme()` | Followed to the object given to `<ThemeProvider theme={...}>`, and counted where it's set. |
| A ternary, `\|\|` or `??`: `wide ? 24 : 16` | Each literal counted: two values. `Platform.select({ ios: 14, android: 13 })` counts each option. |
| A prop, a parameter, a function's result, or anything else known only when the code runs | Unresolved. |

So, with a shared object:

```tsx
const row = { gap: 12, color: 'var(--failte-color-text-default)' };

<section style={{ ...row, padding: wide ? 24 : 16, borderRadius: radius.md, fontWeight: weight }}>
<footer style={row} />
```

`gap: 12` is one hardcoded spacing value and the `var()` one token use, at the line that sets `row`, though two elements use it. `padding` is two hardcoded values, `24` and `16`, `radius.md` is a token use, and `weight`, a prop, is unresolved.

A value of a package outside the repo, other than a token module, is unresolved. A value is followed to at most 16 possible values; past that, the rest aren't counted.

### Suggestions in code

A hardcoded value in code is given the token the way that file imports the token module:

| The file imports | The suggestion |
| --- | --- |
| The whole module: `import * as tokens from '@failte/tokens'` or `import tokens from '@failte/tokens'` | `tokens.space[2]`, with the file's own name for it. |
| Flat names: `import { ColorBrandPrimary } from '@failte/tokens'` | `Space2`, in the same style: `SPACE_2` for upper case. When the file doesn't import that name yet, `import` gives the line to add. |
| A group: `import { space } from '@failte/tokens'` | `space[2]` for a spacing token. A token of another group is written as for no import. |
| Nothing from it | `tokens.space[2]`, and `import` gives the line to add: `import * as tokens from '@failte/tokens';`. |

With no `modules` in the config, the suggestion is the CSS variable as a string, `'var(--failte-space-2)'`, which works in a web style. A template, such as a styled-components or Lit `css` template, is CSS, so its suggestion is `var(--failte-space-2)`, as in a stylesheet.

## Tailwind

In an app styled with Tailwind, each utility class is a style value: `p-4` sets `padding: 1rem`, `bg-primary` sets the color the theme gives `primary`. The scan reads Tailwind's theme, without running anything, and counts each class by the value it sets.

### The theme

| Tailwind | Where the theme is | Read |
| --- | --- | --- |
| 3 | `tailwind.config.js`, `.cjs`, `.mjs` or `.ts` | Its `presets`, in order, then `theme`, which replaces a key, and `theme.extend`, which adds to it. A preset may be a file in the repo or a package in `node_modules`. `prefix` is read too. |
| 4 | The stylesheet that imports `tailwindcss`, such as `@import "tailwindcss";` | Its `@theme` blocks, and those of the stylesheets it imports, from the repo or a package. `--color-*: initial` clears a namespace, and `prefix(tw)` is read. |

Keys the app doesn't set come from **Tailwind's default theme** for that version, which ships with Hydrometer: Tailwind 3.4's and Tailwind 4.3's. Tailwind 4's colors are written in `oklch()`, and are compared with tokens in sRGB.

**Which Tailwind.** A folder with a `tailwind.config.*` is Tailwind 3, unless the Tailwind installed there, or named in its `package.json`, is 4. A stylesheet that imports `tailwindcss` is Tailwind 4, for the package it's in. A file is styled by the setup in the nearest folder above it. Classes in an app without Tailwind aren't read, so a `class="card"` in another app is left alone.

### Token uses and hardcoded classes

| The class | Its value | Counted as |
| --- | --- | --- |
| `bg-primary`, with `primary: tokens.color.brand.primary` or `--color-primary: var(--failte-color-brand-primary)` | A token | A token use. |
| `text-muted`, with `muted: '#5c5770'`, the value of `color.text.muted` | A token's value | A token use: a preset made from the tokens often has their values written out. |
| `p-2` in the default theme, `0.5rem`, when `space.2` is `8px` | A token's value | A token use. |
| `bg-blue-500`, `shadow-md`, or `bg-legacy` with `legacy: '#6d4bd1'` | Not a token's value | Hardcoded, with a suggestion. |
| `p-[13px]`, `bg-[#333]` | An arbitrary value | Hardcoded, even when it's a token's value. |
| `p-[var(--failte-space-2)]`, `p-(--failte-space-2)` | A token's variable | A token use. |
| `` `p-${size}` `` | Built when the code runs | Unresolved, in the category of `p-`. |
| A class of a theme key that can't be read | Unknown | Unresolved. |

**Each class use is counted where it's written.** `p-4` in ten places is ten values. A class list in a variable, such as `const base = 'p-4 text-sm'`, is counted once, where it's written, however many elements use it.

**What's counted.** The utilities that set the five categories: padding, margin, gap, `space-x` and `space-y`, and `inset`; `bg`, `text`, `border` and its sides, `divide`, `outline`, `ring`, `ring-offset`, `fill`, `stroke`, `caret`, `accent`, `decoration`, `placeholder`, and the gradient's `from`, `via` and `to`; `text` sizes, `font` weights and families, `leading` and `tracking`; `rounded` and its sides and corners; and `shadow`. Widths, such as `border-2`, keywords, such as `bg-transparent`, and other utilities, such as `w-full`, aren't counted.

**How a class is read.** As Tailwind reads it: variants such as `hover:` and `md:`, the important mark, `!p-4` or `p-4!`, negative values such as `-mt-2`, the config's prefix, and opacity modifiers, so `bg-primary/50` is a use of the token behind `primary`. An arbitrary value's type, as in `text-[length:13px]`, decides what it sets. A class's `property` in `values.jsonl` is the class as written, and its `value` is the CSS value it sets: `#6d4bd1` for `bg-legacy`.

### Where classes are read

- `class` attributes in HTML, Vue and Angular templates, and Angular's `[class.p-4]`.
- JSX's `className` and `class`, as strings or expressions.
- Vue's `:class`, and Angular's `[class]` and `[ngClass]`.
- Calls to `clsx`, `classnames`, `cn`, `cx`, `twMerge`, `twJoin`, `cva` and `tv`: their strings, arrays, ternaries and object keys, and cva's and tailwind-variants' variants.
- `@apply` in stylesheets.

Names are followed to where their classes are written, in the file or a repo module it imports.

### Suggestions

A hardcoded class is given the class to use instead, with its variants: the theme's utility for the token when there is one, such as `hover:bg-primary` or `p-2`, or else an arbitrary value with the token's variable: `p-[var(--failte-space-2)]` on Tailwind 3, `p-(--failte-space-2)` on Tailwind 4.

```json
{"file":"apps/web-tailwind/src/Toolbar.tsx","line":10,"column":16,"entries":["react","web-components"],"property":"bg-legacy","value":"#6d4bd1","category":"color","kind":"hardcoded","suggestion":{"token":"color.brand.primary","code":"bg-primary","value":"#5b2bd6","match":"nearest","difference":7.3,"measure":"deltaE2000"},"repo":"samples","commit":"6cfa8555fafb7d22de2b331891c431ddb79a846a"}
```

### A config that can't be read

A Tailwind 3 config is read the way [styles in code](#styles-in-code) are: followed, not run. A part of the theme that can't be known, such as a spread of `tailwindcss/colors` or a function, gets a warning, and a class that may come from it is unresolved:

```text
apps/web/tailwind.config.js:7:32: Tailwind's theme.colors can't be read without running the config (...colors), so classes that use it are unresolved.
```

The rest of the theme, and the repo's other styles, are still counted. A config that can't be read at all, such as one built by a function, gets `Tailwind's config can't be read without running it, so classes that use its theme are unresolved.`

## Suggested tokens

Each hardcoded value is given the token it could use instead, when there's one close enough:

- **Exact.** A token of the same category has the same value: `#5b2bd6` and `color.brand.primary`, or `1rem` and `16px`.
- **Nearest.** Otherwise, the closest token, with how far off it is:
  - **Colors** by [CIEDE2000](https://en.wikipedia.org/wiki/Color_difference#CIEDE2000) difference (ΔE), a measure of how different two colors look. Under 1 is hard to see; 2 to 10 is seen at a glance. Up to **10**, and only among tokens of the same transparency.
  - **Lengths** by pixels, with `rem` as 16px. Up to **25%** of the value off: `17px` is near `16px`, but `24px` isn't near `16px`. The difference is the value less the token's: `-2` for `12px` against a `14px` token. Font sizes are compared with font size tokens, letter spacing with letter spacing tokens, radii with radius tokens and spacing with spacing tokens.
- **Exact only.** Font weights, line heights, font families and shadows. A family matches when its fonts are the same, in order; a shadow when every layer is the same.
- **None.** Nothing close enough, or a unit that can't be compared, such as `em`.

When two tokens have the same value, a token that's an alias of another is suggested last, so `#ffffff` suggests `color.surface.default` rather than `color.text.inverse`, which refers to it.

The suggestion gives the token's path, its value, and how to write it in that file: `var(--failte-space-2)` in CSS, `$failte-space-2` in Sass, `@failte-space-2` in Less and `tokens.space[2]` in code; see [Suggestions in code](#suggestions-in-code). A nearest match is a hint, not a fix: `#5b2bd7` near `color.brand.primary` is very likely meant to be it; `18px` near `font.size.md` may be a different size on purpose.

## The results

Token coverage is `tokens / (tokens + hardcoded)`: the share of the values counted that use a token. It's given for each category and for all of them, in three places.

**In each repo's `snapshot.json`**, `tokenCoverage` has the files read, the repo's counts and each entry's:

```json
"tokenCoverage": {
  "measured": true,
  "files": 16,
  "repo": {
    "color": {"tokens": 18, "hardcoded": 18, "unresolved": 3, "coverage": 0.5},
    "spacing": {"tokens": 10, "hardcoded": 24, "unresolved": 4, "coverage": 0.294},
    "type": {"tokens": 6, "hardcoded": 17, "unresolved": 3, "coverage": 0.261},
    "radius": {"tokens": 6, "hardcoded": 4, "unresolved": 0, "coverage": 0.6},
    "shadow": {"tokens": 0, "hardcoded": 4, "unresolved": 0, "coverage": 0},
    "all": {"tokens": 40, "hardcoded": 67, "unresolved": 10, "coverage": 0.374}
  },
  "entries": {"react": {...}, "vue": {...}}
}
```

`coverage` is `null` when no value of a category was found. A file covered by several entries counts in each entry, and once in the repo. When coverage wasn't measured, `tokenCoverage` says why:

```json
"tokenCoverage": {"measured": false, "reason": "The config has no \"tokens\" key naming the design tokens files."}
```

**In `summary.json`**, `tokenCoverage` has how many repos were measured and not, and the counts summed across the measured ones:

```json
"tokenCoverage": {"measured": 1, "notMeasured": 0, "coverage": {"color": {...}, "all": {"tokens": 40, "hardcoded": 67, "unresolved": 10, "coverage": 0.374}}}
```

**In each repo's `values.jsonl`**, one line per hardcoded or unresolved value:

| Field | What it is |
| --- | --- |
| `file`, `line`, `column` | Where the value is, from the repo's root. |
| `entries` | The config entries whose paths cover the file. |
| `property` | The property as written, or the variable where a value is set: `color`, `--card-bg`, `$brand`, `fontSize`, `paddingHorizontal`. For Tailwind, the class as written: `hover:bg-[#333]`. |
| `value` | The part of the value, as written: `#5b2bd6`, `var(--legacy-accent)`. For Tailwind, the CSS value the class sets: `#333`. |
| `category` | `color`, `spacing`, `type`, `radius` or `shadow`. |
| `kind` | `hardcoded` or `unresolved`. |
| `suggestion` | For a hardcoded value with a token close enough: `token`, `code`, `value` and `match` (`exact` or `nearest`), and for a nearest match `difference` and `measure` (`deltaE2000` or `px`). In code, `import` when the file needs one to use `code`. |
| `repo`, `commit` | The repo and the commit scanned. |

A nearest suggestion reads:

```json
"suggestion":{"token":"color.brand.primary","code":"var(--failte-color-brand-primary)","value":"#5b2bd6","match":"nearest","difference":0.1,"measure":"deltaE2000"}
```

One in code, in a file that doesn't import the token module, reads:

```json
"suggestion":{"token":"color.text.muted","code":"tokens.color.text.muted","import":"import * as tokens from '@failte/tokens';","value":"#5c5770","match":"exact"}
```

The formats are in the [results contract](contract.md), 1.5.0 and later; `import` is in 1.6.0 and later.

## Read the numbers

- **Coverage is about values, not files or lines.** A rule with `padding: 8px 16px` is two hardcoded values. A repo of a few large stylesheets can move a lot when one changes.
- **Compare categories.** Color is often the first category teams move to tokens, and spacing the last. A low category says where the work is.
- **Read the unresolved count with the coverage.** Unresolved values are left out, so many of them make the coverage less certain: they may be tokens set by another package. Follow them in `values.jsonl`, and add the file that sets them to the scan if it's in the repo.
- **Start with exact matches.** A hardcoded value with an exact match can use the token without changing how anything looks. The report groups the values by suggested token, so the token with the most values is the biggest single fix.
- **Check nearest matches.** A color a ΔE under 1 off, or a length a pixel off, is usually the token written by hand. Bigger differences may be on purpose, or a sign the design system lacks a token teams need.
- **Values with no suggestion** are worth a look too: many of the same value may be a token the design system should add.

## Examples

The sample apps in this repo use `@failte/tokens`, with 34 tokens. Each value counted has a marker saying how it's counted. From `apps/web-react/src/styles/app.css`:

```css
:root {
  --page-gap: 24px; /* expect-style: hardcoded spacing exact=space.6 */
  --card-bg: var(--failte-color-surface-default); /* expect-style: token color */
  --never-used: #123456;
}

.page {
  padding: var(--page-gap) 16px; /* expect-style: hardcoded spacing exact=space.4 */
  gap: var(--page-gap);
}

.card {
  background-color: var(--card-bg);
  border: 1px solid #dad6e4; /* expect-style: hardcoded color nearest=color.border.default~0.2 */
}

.price {
  color: #5b2bd7; /* expect-style: hardcoded color nearest=color.brand.primary~0.1 */
  font-size: 17px; /* expect-style: hardcoded type nearest=font.size.md~1 */
}

.legacy {
  color: var(--legacy-accent); /* expect-style: unresolved color */
  margin: 0 auto;
}
```

- `--page-gap` is used twice, and its `24px` is counted once, where it's set, with the exact match `space.6`.
- `--card-bg` is set to a token, so `background-color: var(--card-bg)` is one token use, counted where `--card-bg` is set.
- `--never-used` isn't used, so it isn't counted.
- In `border`, only `#dad6e4` is counted: a ΔE of 0.2 from `color.border.default`.
- `17px` is 1px more than `font.size.md`, `1rem`.
- `--legacy-accent` is set nowhere in the repo, so it's unresolved. `margin: 0 auto` is neutral.

From `apps/web-react/src/pages/settings.module.scss`:

```scss
$card-padding: 12px; // expect-style: hardcoded spacing exact=space.3
$accent: $failte-color-brand-primary; // expect-style: token color

.settings {
  padding: $card-padding;
  color: $accent;
  border-radius: $failte-radius-lg; // expect-style: token radius

  .settings__note {
    font-size: 14px; // expect-style: hardcoded type exact=font.size.sm
    margin: #{$gutter} 0; // expect-style: unresolved spacing
  }
}
```

There, `$failte-radius-lg` is the token `radius.lg` written the Sass way, and `#{$gutter}` is built by interpolation from a variable set nowhere in the file or the repo.

In code, `apps/web-react/src/theme.ts` sets the theme given to `<ThemeProvider>` in `Root.tsx`, and `styles/banner.ts` uses it in a styled-components template:

```ts
// theme.ts
import { color } from '@failte/tokens';

export const theme = {
  colors: {
    primary: color.brand.primary, // expect-style: token color
    muted: '#5c5770', // expect-style: hardcoded color exact=color.text.muted
    unused: '#123456',
  },
};

export const gutter = 12; // expect-style: hardcoded spacing exact=space.3
```

```ts
// styles/banner.ts
export const Banner = styled.section<{ compact?: boolean; accent?: string }>`
  color: ${({ theme }) => theme.colors.primary};
  background: ${({ theme }) => theme.colors.muted};
  padding: ${gutter}px 24px; /* expect-style: hardcoded spacing exact=space.6 */
  margin: ${(p) => (p.compact ? 4 : 8)}px 0; /* expect-style: hardcoded spacing exact=space.1 expect-style: hardcoded spacing exact=space.2 */
  border: 1px solid ${(p) => p.accent}; /* expect-style: unresolved color */
  border-radius: 8px; /* expect-style: hardcoded radius exact=radius.md */
`;
```

The theme's colors are counted where they're set, in `theme.ts`, and `unused` isn't counted, as nothing reads it. `gutter` is counted once in `theme.ts`, and compared with tokens as `12px`, with the unit written after it. In `values.jsonl`, `value` is what's written there: `12`. The ternary is two values, and `p.accent`, a prop, is unresolved. React Native's styles are in `apps/mobile-rn/src/components/StatCard.tsx`, and Vue's, Angular's and Lit's in the files listed in [`samples/README.md`](../samples/README.md).

Tailwind has two apps. `apps/web-tailwind` is on Tailwind 4, with its theme in `src/app.css`:

```css
@theme {
  --color-primary: var(--failte-color-brand-primary);
  --color-muted: #5c5770;
  --color-legacy: #6d4bd1;
  --radius-card: var(--failte-radius-md);
}
```

and `src/Toolbar.tsx` uses it with `cva` and `clsx`:

```tsx
const action = cva('rounded-card px-4 py-2', { // expect-style: token radius expect-style: token spacing expect-style: token spacing
  variants: {
    tone: {
      brand: 'bg-primary text-white', // expect-style: token color expect-style: token color
      legacy: 'bg-legacy hover:bg-[#5b2bd7]', // expect-style: hardcoded color nearest=color.brand.primary~7.3 expect-style: hardcoded color nearest=color.brand.primary~0.1
    },
  },
```

`px-4` and `py-2` are the default theme's `1rem` and `0.5rem`, `space.4`'s and `space.2`'s values, and `text-white` is `#fff`, `color.surface.default`'s, so all are token uses. `apps/web-tailwind3` is on Tailwind 3, with `tailwind.config.js` over a preset made from the tokens, and its classes in a Vue component's `class` and `:class`.

Scanning the samples gives:

```text
Token coverage 37.4% (color 50.0%, spacing 29.4%, type 26.1%, radius 60.0%, shadow 0.0%); 67 hardcoded values, 10 unresolved; see values.jsonl.
```

The expected numbers for each app are in `samples/expected/`, and the tests check every scan against them.

## Limits

- **Styles in code are followed, not run.** A value from a prop, a function's result, a package other than a token module, or a loop is unresolved. A theme is only found when the object is given to a `ThemeProvider` in the repo.
- **CSS-in-JS libraries other than styled-components, Emotion and Lit**, such as vanilla-extract, Stitches and StyleX, aren't read.
- **React Native's split shadow**, `shadowOffset`, `shadowRadius` and `shadowOpacity`, and `elevation` aren't counted; `shadowColor` is, as a color.
- **Tailwind's config is followed, not run.** A theme key from a function, a plugin, or a package that isn't in `node_modules`, such as a spread of `tailwindcss/colors` when it isn't installed, is unknown, and its classes are unresolved. Tailwind 4's `@config` and `@plugin` aren't read.
- **A Tailwind class built from parts** when the code runs, such as `` `p-${size}` ``, is unresolved; one built from a whole class, such as `` `${on ? 'p-4' : 'p-2'}` ``, is counted.
- **Values worked out at build time can't be known**: Sass functions and math, `darken($brand, 10%)`, mixins and `@each` loops. A value built this way is unresolved when it refers to a variable, and hardcoded when it's written out.
- **`em` and other relative units** are counted as hardcoded but never suggested, because their size depends on where they're used.
- **Media queries and themes.** Each place a variable is set counts, so a variable set in a light and a dark theme counts twice.
- **A variable set in another repo or package** is unresolved, even when it's a token by another name.

## Troubleshooting

**`Token coverage wasn't measured: The config has no "tokens" key naming the design tokens files. See the tokens guide.`**
The repo has stylesheets but its config has no `tokens` key. Add it, or run `init` again in a copy to see if it finds the tokens. A repo without stylesheets, such as a React Native app, gets no line.

**`Token coverage: node_modules/@failte/tokens/tokens.json doesn't exist.`**
A file in `tokens.files` isn't there. Paths are relative to the config. Install the repo's packages first, or point at the tokens in the repo. When no file can be read, coverage isn't measured, and the line gives the same reason.

**`Token coverage: tokens.json has no design tokens: a DTCG file gives each token a "$value".`**
The file isn't in DTCG format, such as a Style Dictionary source with `value` rather than `$value`. Point at the DTCG file the tokens package builds, or build one.

**`tokens.cssPrefix must start with --, such as "--failte-".`**
The prefix is the start of the custom property's name, with its `--`. The same goes for `$` and `@` in `sassPrefix` and `lessPrefix`.

**Every value is hardcoded, though the code uses tokens.**
The prefix doesn't match how the code writes them. Look at a token use in the code, such as `var(--ds-color-primary)`, and set `cssPrefix` to what comes before the token's path: `--ds-`.

**`apps/web/src/theme.scss:12:3: A block is never closed. (1 problem). Styles in this file are counted but may be incomplete.`**
The stylesheet has a syntax error. Values before it are counted; some after it may be missing.

**`apps/web/src/Card.vue:20:1: a <style> block is written in stylus, so its values aren't counted.`**
Only CSS, SCSS, Less and PostCSS blocks are read.
