# Set up a repo with `hydrometer init`

`hydrometer init` looks at a JavaScript repo, works out which platforms it uses and which packages are its design system, and writes a `ds-scanner.config.json` for later scans. It also drafts `ds-components.json`, the catalog of the design system's components, which has [its own guide](catalog.md). Most repos are set up with one command and a quick review of the files it writes.

This page covers:

- [Before you start](#before-you-start)
- [Quick start](#quick-start)
- [Choose the design system packages](#choose-the-design-system-packages)
- [Choose the directives to count](#choose-the-directives-to-count)
- [Options](#options)
- [What init detects](#what-init-detects)
- [The config file it writes](#the-config-file-it-writes)
- [Review the result](#review-the-result)
- [Examples](#examples)
- [Troubleshooting](#troubleshooting)

## Before you start

- **Node 22 or later.**
- **The repo itself.** `init` reads files on disk only: it works offline, makes no network calls and never runs the repo's code. See [Working offline](scan.md#working-offline).
- **Dependencies installed, if you can.** `init` works without `node_modules`, but when design system packages are installed it reads their `package.json` files to place them on the right platform. See [How each package gets a platform](#how-each-package-gets-a-platform). It also reads their type declarations to draft the component catalog, and leaves out packages that aren't installed.

> **Install:** `npm install -g hydrometer`, or run it without installing with `npx hydrometer`. See [Install Hydrometer](install.md).

## Quick start

1. Go to the root of the repo you want to audit. For a monorepo, use the monorepo root, not one app.

   ```bash
   cd path/to/repo
   ```

2. Run `init`:

   ```bash
   hydrometer init
   ```

3. `init` lists the dependencies that might be design system packages. The ones marked `*` look like one and are preselected:

   ```text
   Candidate design system packages:
     *  1. @failte/ds-wc             used by apps/web-angular, apps/web-components, apps/web-react, apps/web-vue  (in this repo)
     *  2. @failte/ds-react          used by apps/web-react, apps/web-tailwind  (in this repo)
     *  3. @failte/ds-vue            used by apps/web-tailwind3, apps/web-vue  (in this repo)
     *  4. @failte/ds-angular        used by apps/web-angular  (in this repo)
     *  5. @failte/ds-native         used by apps/mobile-rn  (in this repo)
        6. @shoelace-style/shoelace  used by apps/web-components
        7. class-variance-authority  used by apps/web-tailwind
        8. clsx                      used by apps/web-tailwind
        9. framer-motion             used by apps/web-react
       10. react-select              used by apps/web-react
     * looks like a design system package

   Which are your design system packages? Numbers or names, separated by commas [1,2,3,4,5]:
   ```

   Press Enter to accept the suggestion, or type your own choice (see [Choose the design system packages](#choose-the-design-system-packages)).

4. If an Angular design system package exports directives, `init` lists them with how many times the repo uses each, and asks which count as design system components:

   ```text
   Directives in @failte/ds-angular:
     1. [ftngTooltip]  1 use  (FtngTooltipDirective)
     2. [ftngTrack]    1 use  (FtngTrackDirective)

   Which directives should count as design system components? Numbers or names, separated by commas [none]: 1
   ```

   The tooltip is part of the design system's UI and the tracker isn't, so this counts the first. See [Choose the directives to count](#choose-the-directives-to-count).

5. `init` writes `ds-scanner.config.json`, drafts `ds-components.json` and prints what it found. On `samples/`, with its hand-written config and catalog removed:

   ```text
   Detected 5 platforms:
     React           @failte/ds-react    in apps/web-react, apps/web-tailwind
     React Native    @failte/ds-native   in apps/mobile-rn
     Vue             @failte/ds-vue      in apps/web-tailwind3, apps/web-vue
     Angular         @failte/ds-angular  in apps/web-angular
     Web Components  @failte/ds-wc       in apps/web-angular, apps/web-components, apps/web-react, apps/web-vue

   Found 34 design tokens in packages/ds-tokens/tokens.json, to measure token coverage. Code that imports them from @failte/tokens uses them too.

   Drafted ds-components.json with 14 components, 1 of them a directive.

   Wrote ds-scanner.config.json and ds-components.json. Review both, then run: hydrometer scan .
   ```

6. Open `ds-scanner.config.json`, read any lines under **Check:** in the output, and fix what they point out. See [Review the result](#review-the-result).
7. Review `ds-components.json` too. See [Review the draft](catalog.md#review-the-draft) in the catalog guide.

> Next, run [`hydrometer scan`](scan.md). It checks the config and lists the files each platform covers; counting components comes with the platform adapters.

## Choose the design system packages

`init` needs to know which packages are the design system. Components from anything else, such as `react-select` or Angular Material, aren't counted as the design system's. There are two ways to choose.

### Answer the prompt

When you run `init` in a terminal without `--ds`, it shows the list above and asks. You can answer with:

| You type | What happens |
| --- | --- |
| Nothing (just Enter) | The packages marked `*` are used. |
| `1,4` or `1 4` | Packages 1 and 4 from the list are used. |
| `@failte/ds-vue` | That package is used. Any dependency of any app is accepted, even one not in the list. |
| `2, @failte/icons` | Numbers and names can be mixed. |

If part of your answer is wrong, such as a number that isn't in the list or a name no app depends on, `init` says what was wrong and asks again. Nothing is written until the answer is valid.

The list shows up to 30 packages. In large repos, type the names of any that aren't shown.

### Pass `--ds`

To skip the prompt, name the packages with `--ds`. This is the way to run `init` in scripts, in CI, or anywhere without a terminal:

```bash
hydrometer init --ds @failte/ds-react @failte/ds-native @failte/ds-wc
```

All of these mean the same thing:

```bash
hydrometer init --ds @failte/ds-react @failte/ds-wc
hydrometer init --ds @failte/ds-react,@failte/ds-wc
hydrometer init --ds=@failte/ds-react,@failte/ds-wc
hydrometer init --ds @failte/ds-react --ds @failte/ds-wc
```

`--ds` takes every argument after it up to the next option, so put other options before it or after its last package.

Each package you name must be a dependency of at least one app in the repo. If it isn't, `init` stops, says which name it didn't find, and lists the candidates.

### Without a terminal and without `--ds`

If `init` can't prompt (for example, input is piped or it runs in CI) and you didn't pass `--ds`, it prints the candidates and a ready-to-copy command, then exits with code 1 without writing anything:

```text
Name yours with --ds <package...>, for example:
  hydrometer init --ds @failte/ds-wc @failte/ds-angular @failte/ds-native @failte/ds-react @failte/ds-vue
```

## Choose the directives to count

An Angular directive, such as `[ftngTooltip]`, adds behavior to an element rather than drawing one, so whether it counts toward design system share is the team's choice. When the design system packages export directives, `init` scans the repo for their uses, lists them most used first, and asks:

| You type | What happens |
| --- | --- |
| Nothing (just Enter) | None are counted. |
| `1` or `1,2` | Those directives from the list are counted. |
| `[ftngTooltip]` or `FtngTooltipDirective` | That directive is counted, by its selector or class name. |

The ones chosen go in the catalog's `components`, and are counted by every scan. The others go in its `ignored` list, so `init` doesn't ask about them again. An answer with something not in the list is asked again.

**Without a terminal,** `init` counts and ignores none, and lists them under **Check:**. **With a catalog already there,** `init` keeps it, and lists the directives it doesn't decide. In both cases, run `init --catalog-only` in a terminal to choose: it asks about the undecided directives only, and adds them to the catalog.

How chosen directives are written, and how to change a decision, is in [Directives](catalog.md#directives). How they're counted is in [Attribute components and directives](angular.md#attribute-components-and-directives).

## Options

| Option | Description |
| --- | --- |
| `--ds <package...>` | Design system packages, separated by spaces or commas. Can be repeated. Without it, `init` lists candidates and asks. |
| `--dir <path>` | The repo to set up. Defaults to the current folder. The config is written in this folder, and the last line's `scan` command names it, such as `hydrometer scan ../web`. |
| `-f`, `--force` | Overwrite an existing `ds-scanner.config.json`. An existing `ds-components.json` is never overwritten. |
| `--no-catalog` | Don't read the design system packages, so no `ds-components.json`. See [the catalog guide](catalog.md). |
| `--catalog-only` | Draft `ds-components.json` from the entries in an existing `ds-scanner.config.json`, and leave the config alone. Can't be used with `--ds`, `--force` or `--no-catalog`. See [Draft the catalog for an existing config](catalog.md#draft-the-catalog-for-an-existing-config). |
| `--strict` | With `--catalog-only`: stop when the config has unknown keys, instead of warning. See [the config guide](config.md#unknown-keys-warn-fail-or-fix). |
| `-h`, `--help` | Show help for `init`. |

Run `hydrometer --version` to check which version you have.

### Exit codes

| Code | Meaning |
| --- | --- |
| `0` | The config was written. Problems drafting the catalog don't change this: they are listed under **Check:**. |
| `1` | Nothing was written: the config already exists, no packages were chosen, a `--ds` name wasn't found, or an option was wrong. The reason is printed to stderr. |

With `--catalog-only`, `0` means the catalog was written, and `1` means it wasn't: there's no config, the config has problems, the catalog already exists, no components were found, or an option was wrong.

### Overwriting an existing config

`init` never replaces an existing `ds-scanner.config.json` unless you pass `--force`:

```text
$ hydrometer init
ds-scanner.config.json already exists. Run with --force to overwrite it.
```

`--force` replaces the whole file, including any edits you made by hand. Commit or copy the file first if you want to keep those edits.

`--force` never replaces `ds-components.json`. An existing catalog is kept, and `init` says so:

```text
Kept the existing ds-components.json. To draft a new one, delete it and run init again with --force.
```

## What init detects

### Which folders it reads

`init` searches the repo for `package.json` files. It skips:

- `node_modules`, `dist`, `build`, `out`, `coverage`, `vendor`, `Pods` and `bower_components`
- hidden folders, whose names start with `.`
- symbolic links

A `package.json` that isn't valid JSON is skipped with a warning, and `init` carries on.

### Apps and libraries

Every `package.json` is either an **app**, whose code is scanned for component usage, or a **library**:

- A package that another package in the repo depends on is a library, such as a design system or a shared utilities package. Libraries are never scanned. A dependency under another name counts too: pnpm's `"@failte/native": "workspace:@failte/native-kit@*"` depends on `@failte/native-kit`, and so does `npm:@failte/native-kit@^2`.
- Any other package with at least one dependency is an app.

In `samples/`, `packages/ds-react` and the other design system packages are libraries because the apps depend on them. The five folders under `apps/` are apps.

### Candidate packages

Candidates are the `dependencies` and `devDependencies` of all apps, minus frameworks and tooling such as `react`, `vue`, `lit`, `@angular/*`, `@types/*`, `@babel/*`, test runners, bundlers and linters.

A candidate is marked `*` (suggested) when:

- it lives in this repo, or
- its name looks like a design system: it contains `design-system`, `designsystem`, `ds`, `ui` or `ui-kit` as a word, or ends in `component` or `components`.

Suggested packages are listed first, then the rest by how many apps use them. Being suggested only sets the default answer, so you can pick any candidate.

### How each package gets a platform

`init` decides each design system package's platform in this order:

1. **It has a Custom Elements Manifest**: Web Components. This means a `customElements` field in its `package.json`.
2. **Its own dependencies name a framework**: that framework. `init` reads the package's `dependencies` and `peerDependencies`:

   | Dependency | Platform |
   | --- | --- |
   | `react`, `react-dom` | React |
   | `react-native` | React Native (takes priority over `react`) |
   | `vue` | Vue |
   | `@angular/core` | Angular |
   | `lit`, `lit-element` | Web Components |

3. **Neither, or the package can't be found**: the platform is guessed from the frameworks of the apps that use it, and a note under **Check:** says so.

To read a package, `init` looks for it in the repo first, also under the name an alias points to, so `--ds @failte/native` reads `@failte/native-kit` from the repo when the app depends on it as `workspace:@failte/native-kit@*`. Otherwise it looks in `node_modules`, starting from the app that uses it and moving up to the repo root, the way Node finds packages. If dependencies aren't installed, packages from outside the repo fall back to step 3.

### Which apps each platform covers

A platform covers every app that depends on at least one of its design system packages. One app can be under several platforms. In `samples/`, the React app uses both `@failte/ds-react` and the web component `@failte/ds-wc`, so it's covered by both React and Web Components. That way, web component tags used inside React code are counted too.

A platform appears in the config only if at least one of the packages you chose belongs to it.

## The config file it writes

Running `init` on `samples/` writes:

```json
{
  "$schema": "https://hydrometer-ds.com/schemas/config.v1.json",
  "platforms": {
    "react": {
      "packages": ["@failte/ds-react"],
      "paths": ["apps/web-react/**", "apps/web-tailwind/**"]
    },
    "react-native": {
      "packages": ["@failte/ds-native"],
      "paths": ["apps/mobile-rn/**"]
    },
    "vue": {
      "packages": ["@failte/ds-vue"],
      "paths": ["apps/web-tailwind3/**", "apps/web-vue/**"]
    },
    "angular": {
      "packages": ["@failte/ds-angular"],
      "paths": ["apps/web-angular/**"]
    },
    "web-components": {
      "packages": ["@failte/ds-wc"],
      "manifest": "packages/ds-wc/custom-elements.json",
      "tagPrefix": "failte-",
      "paths": [
        "apps/web-angular/**",
        "apps/web-components/**",
        "apps/web-react/**",
        "apps/web-vue/**"
      ]
    }
  },
  "tokens": {
    "files": ["packages/ds-tokens/tokens.json"],
    "cssPrefix": "--failte-",
    "modules": ["@failte/tokens"]
  }
}
```

| Key | What it is | How init fills it in |
| --- | --- | --- |
| `$schema` | The config's JSON Schema, which gives editors autocomplete and validation. See [the config guide](config.md#autocomplete-and-validation-in-your-editor). | Always written. |
| `platforms` | One entry per detected platform: `react`, `react-native`, `vue`, `angular`, `web-components`. | One entry for each platform the chosen packages belong to. |
| `platforms.*.packages` | The design system packages for that platform. | The packages you chose that belong to it. |
| `platforms.*.paths` | Limits the platform to matching files, relative to the repo root. | One `<app folder>/**` pattern per app, in monorepos only. Left out when the repo has a single app, or when an app sits at the repo root, since the platform then covers the whole repo. |
| `web-components.manifest` | Path to the Custom Elements Manifest. Web component tags are matched against it. | Taken from the package's `customElements` field. A list when there's more than one. |
| `web-components.tagPrefix` | The prefix shared by the design system's tags. | The prefix shared by every tag in the manifest, up to its last hyphen (`failte-button` and `failte-card` give `failte-`). Left out when the tags share none. |
| `tokens.files` | The design tokens, in DTCG format, to measure token coverage. See [Measure token coverage](tokens.md). | The folder with the most tokens, among the design system packages, the repo's packages in the same npm scope (`packages/ds-tokens` is `@failte/tokens`) and that scope's installed packages. Left out when there are none. See [How `init` finds the tokens](tokens.md#how-init-finds-the-tokens). |
| `tokens.cssPrefix` | What comes before a token's name in `var()`. | From a stylesheet in the tokens package that sets them, such as `--failte-color-brand-primary:` in `tokens.css`. Otherwise a guess from the scope, with a **Check:** line. |
| `tokens.modules` | The JavaScript modules that export the tokens, so styles in code that import them count as token uses. See [Styles in code](tokens.md#styles-in-code). | The tokens' package, when it has a JavaScript entry: a `main` or `module` that's a script, or `exports`. Left out when it ships only JSON and CSS. |

Short lists are kept on one line so the file stays easy to read and edit.

## Review the result

`init` gives a best guess, so check the file before scanning. Things to look for:

1. **Read the Check: lines.** After the summary, `init` lists anything it couldn't settle. The messages about the config are below; the ones about the catalog are in [the catalog guide](catalog.md#troubleshooting).

   | Message | What to do |
   | --- | --- |
   | `<package> is not installed, so its platform (...) was guessed from the apps that use it.` | Make sure the package is under the right platform. Running `npm install` (or your package manager) and then `init --force` usually fixes this. |
   | `Could not tell which platform <package> is for; it is not in the config.` | Add the package to the right `platforms` entry by hand. |
   | `No Custom Elements Manifest found for the web component packages.` | Add `"manifest"` with the path to the package's `custom-elements.json`. |
   | `Check tokens.cssPrefix, "<prefix>": no stylesheet in <package> sets the tokens, so it's a guess. ...` | Look at how the code writes a token, such as `var(--ds-color-primary)`, and set `cssPrefix` to what comes before its path. See [The `tokens` key](tokens.md#the-tokens-key). |
   | `Also found design tokens in <files>, which aren't used. ...` | Add them to `tokens.files` if they're the design system's too. |
   | `<folder> uses none of the design system packages and will not be scanned.` | Expected if that app really doesn't use the design system. Otherwise, run `init` again and add the package it does use. |

2. **Check each platform's packages.** Third-party component libraries shouldn't be listed as design system packages, or their components will be counted as the design system's.
3. **Check `paths`.** Each design system app should be covered, and nothing else, such as docs sites or playgrounds you want to leave out.
4. **Add what init can't detect.** For example, in Vue apps, design system components registered by a plugin, such as `app.use(FailteDS)`, go in `"globalComponents"` on the `vue` entry. Components registered with `app.component()` are found by the scan; see [Global components](vue.md#global-components).

Edit the file by hand from here on. Run `init --force` again only if you want to start over. That replaces the config but keeps `ds-components.json`.

## Examples

**A monorepo, with no questions asked:**

```bash
hydrometer init --ds @failte/react-ui @failte/native-ui @failte/elements
```

**Set up another folder without changing into it:**

```bash
hydrometer init --dir ~/clients/failte/web --ds @failte/ui
```

**Start over after editing the config:**

```bash
hydrometer init --force --ds @failte/ui
```

**A single-app repo.** With one app at the root and `@failte/ui` installed in `node_modules`, `init --ds @failte/ui` writes:

```json
{
  "$schema": "https://hydrometer-ds.com/schemas/config.v1.json",
  "platforms": {
    "react": {
      "packages": ["@failte/ui"]
    }
  }
}
```

There's no `paths` because the whole repo is one app.

**Try it on the sample repos.** `samples/` already has a config, so use `--force` on a copy. It also has a catalog, which `init` keeps; delete it from the copy to see a draft:

```bash
cp -R samples /tmp/samples
rm /tmp/samples/ds-components.json
node packages/cli/dist/cli.js init --dir /tmp/samples --force
```

## Troubleshooting

**`No package.json with dependencies found.`**
You're not at the root of a JavaScript repo, or every `package.json` is inside a skipped folder. Run `init` from the repo root, or pass `--dir`.

**`Found no candidate design system packages.`**
After frameworks and tooling were removed, no dependencies were left. Name the package with `--ds`, which accepts any dependency of an app.

**`Not a dependency of any app in this repo: <package>`**
Check the spelling, including the scope. The package must appear in the `dependencies` or `devDependencies` of an app. A package that only libraries depend on doesn't count.

**My design system package isn't marked `*`.**
Suggestions are a guess based on the package's name and location. Type its number or name at the prompt, or pass it with `--ds`.

**A design system package ended up under the wrong platform.**
It probably isn't installed, so its platform was guessed from the apps that use it. Install dependencies and run `init --force`, or move it in the config by hand.

**An app is missing from `paths`.**
`init` only scopes a platform to apps that depend on one of its packages. If the app gets the design system some other way, for example through a local package that re-exports it, add its folder to `paths` by hand.

**`init` treats my app as a library.**
Another package in the repo depends on it. Add its folder to the right platform's `paths` by hand.

**`init` exits with code 1 in CI.**
It can't prompt there. Pass `--ds`.

**I want a second entry for the same platform, such as two versions of a package.**
`init` writes one entry per platform. Add the second entry by hand with an `adapter`, as described in [Entries and adapters](scan.md#entries-and-adapters), then draft the catalog with `init --catalog-only`.

**`--strict only applies with --catalog-only, which reads an existing config.`**
`init` writes the config itself, so it has no unknown keys to be strict about. Drop `--strict`, or add `--catalog-only`.

**`--catalog-only uses the packages in ds-scanner.config.json, so it doesn't take --ds. ...`, `--catalog-only never overwrites ds-components.json, so it doesn't take --force. ...`, `--catalog-only and --no-catalog can't be used together.`**
`--catalog-only` reads the packages from the config and only ever writes a new catalog. Drop the other option. See [the catalog guide](catalog.md#draft-the-catalog-for-an-existing-config).
