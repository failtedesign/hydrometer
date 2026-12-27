# Check and fix a config with `hydrometer config`

`ds-scanner.config.json` tells a scan what to measure. Two things help you keep it right:

- **A JSON Schema**, which `init` links from every config it writes. Your editor uses it to autocomplete keys, explain each one on hover, and underline mistakes as you type.
- **`hydrometer config`**, which checks a config the way `scan` does. It gives the line and column of each mistake and suggests what you probably meant. It can also replace misspelled keys for you, asking first or all at once.

`scan` and `init --catalog-only` run the same checks. By default an unknown key is a warning and is ignored. With `--strict` it's a problem that stops the scan.

This page covers:

- [Before you start](#before-you-start)
- [Quick start](#quick-start)
- [Autocomplete and validation in your editor](#autocomplete-and-validation-in-your-editor)
- [Options and exit codes](#options-and-exit-codes)
- [What is checked](#what-is-checked)
- [Unknown keys: warn, fail or fix](#unknown-keys-warn-fail-or-fix)
- [Every config key](#every-config-key)
- [Review the result](#review-the-result)
- [Examples](#examples)
<!-- site: exclude-line -->
- [Publishing the schema](#publishing-the-schema)
- [Troubleshooting](#troubleshooting)

## Before you start

- **Node 22 or later.**
- **A config.** Write one with [`hydrometer init`](init.md), or by hand using [Every config key](#every-config-key).
- **For autocomplete, an editor that reads `$schema`,** such as VS Code or a JetBrains IDE. The editor fetches the schema over HTTPS.

`config` works offline: it checks the config against the schema that ships with the CLI, never the hosted copy, and makes no network calls. Only your editor fetches `$schema`. See [Working offline](scan.md#working-offline).

> **Install:** `npm install -g hydrometer`, or run it without installing with `npx hydrometer`. See [Install Hydrometer](install.md).

## Quick start

This copy of `samples/` has three typos in its config: `reactt` for `react`, `pahts` for `paths` in the Vue entry, and `scna` for `scan`.

1. Check the config. Pass the repo folder or the config file:

   ```bash
   hydrometer config samples
   ```

   ```text
   samples/ds-scanner.config.json:14:5: platforms.reactt needs an "adapter", because reactt is not a platform. Did you mean "react"? Otherwise, set "adapter" to one of: react, react-native, vue, angular, web-components.
   Warning: samples/ds-scanner.config.json:20:46: platforms.vue has an unknown key "pahts", which is ignored. Did you mean "paths"?
   Warning: samples/ds-scanner.config.json:28:3: has an unknown key "scna", which is ignored. Did you mean "scan"?
   To use the suggestions, run: hydrometer config samples/ds-scanner.config.json --fix
   ```

   It exits with `1`, because `reactt` is a problem: a scan of this repo would fail. The two unknown keys are only warnings, but they matter. Without `paths`, the Vue entry covers the whole repo, and without `scan`, nothing is ignored.

2. Run it in a terminal to choose for each key, or add `--fix` to replace them all:

   ```bash
   hydrometer config samples --fix
   ```

   ```text
   Replaced 3 keys in samples/ds-scanner.config.json: "reactt" → "react", "pahts" → "paths", "scna" → "scan".

   samples/ds-scanner.config.json can be used.
   ```

   Only the three keys changed. The rest of the file keeps its formatting, and the result matches the original `samples/ds-scanner.config.json` exactly.

3. Scan as usual: `hydrometer scan samples`.

## Autocomplete and validation in your editor

Every config that `init` writes starts with:

```json
"$schema": "https://hydrometer-ds.com/schemas/config.v1.json",
```

With it, the editor:

- lists the keys you can add at each level, including the five platform names under `platforms`;
- explains each key on hover;
- underlines a key that doesn't belong, a value of the wrong type, an entry that needs `adapter`, and an entry with neither `packages` nor `manifest`.

For a config written by hand, add the `$schema` line at the top.

**Trust the schema's domain in VS Code.** Recent versions of VS Code download schemas only from domains you trust, so the first time, hovering over `$schema` shows `Location https://hydrometer-ds.com/schemas/config.v1.json is untrusted.` and nothing is checked. Add the domain to your user settings (**Preferences: Open User Settings (JSON)**):

```json
"json.schemaDownload.trustedDomains": {
  "https://hydrometer-ds.com/": true
}
```

Then run **Developer: Reload Window**. Once the schema is registered on SchemaStore, which VS Code trusts already, configs without a `$schema` line are checked without this setting.

The editor shows where a mistake is but can't say what you meant: VS Code reports `Property pahts is not allowed.` That's what [`hydrometer config`](#quick-start) adds.

**The schema ships with the CLI too,** at `schema/config.v1.json` in the package. To work offline, point your editor at that file. In VS Code, add this to `.vscode/settings.json`, adjusting the path:

```json
"json.schemas": [
  {
    "fileMatch": ["ds-scanner.config.json"],
    "url": "./node_modules/hydrometer/schema/config.v1.json"
  }
]
```

The schema's address is on the product's own domain, which is kept whatever happens to the repo, the account or the product's name, so a config's `$schema` keeps working. Configs that point to the domain's root, `https://hydrometer-ds.com/config.v1.json`, keep working too. The first address, `https://robberrones.github.io/ds-scanner-schema/config.v1.json`, stopped working when the repos moved to the `failtedesign` organization: change a config's `$schema` that has it, or delete the line and run `init` again.

<!-- site: exclude-line -->
Where the schema lives long term is covered in [Publishing the schema](#publishing-the-schema).

## Options and exit codes

```bash
hydrometer config [file | folder] [options]
```

| Argument or option | Description |
| --- | --- |
| `file` or `folder` | The config to check, or a folder whose `ds-scanner.config.json` to check. Defaults to the current folder. One at a time. |
| `--fix` | Replace every key that has a suggestion, without asking. |
| `--strict` | Count unknown keys as problems, as `scan --strict` does. |
| `-h`, `--help` | Show help for `config`. |

In a terminal, and without `--fix`, `config` asks about each key it has a suggestion for. Without a terminal, as in CI, it changes nothing and prints the command that would apply the suggestions.

These options on other commands use the same checks:

| Command | Option | Effect |
| --- | --- | --- |
| `scan` | `--strict` | A repo whose config has unknown keys fails, instead of warning. |
| `init --catalog-only` | `--strict` | Stops without writing the catalog when the config has unknown keys. `init` refuses `--strict` without it, since it writes the config itself. |

### Exit codes

| Code | Meaning |
| --- | --- |
| `0` | The config can be used. Warnings are printed, but don't change the code. |
| `1` | The config has problems, isn't valid JSON or wasn't found, or an option was wrong. With `--strict`, unknown keys count as problems. Problems go to stderr. |

## What is checked

`config`, `scan` and `init --catalog-only` all check the same things. The rules for platforms and entries are in [the scan guide](scan.md#what-is-checked). This story adds:

- **Line and column.** Every message about a place in the file starts with `file:line:column`, which most terminals and editors open as a link. Messages about the file as a whole, such as `has no "platforms"`, give the file only.
- **Clear JSON errors.** Invalid JSON is reported at the character where it goes wrong, with what to change. See [Troubleshooting](#troubleshooting).
- **Unknown keys.** Each key is compared against the schema. A key the schema doesn't have at that level is reported as unknown.
- **Suggestions.** When an unknown key is close to a key that belongs there, and isn't in the same object already, the message ends with `Did you mean "paths"?`. The same goes for an entry name close to a platform that has no entry yet (`reactt`), and an `adapter` close to a platform (`reac`). Case, underscores and a swap of two letters count as small differences, so `Paths`, `tag_prefix` and `pahts` all get a suggestion. When two keys are equally close, there's no suggestion.

## Unknown keys: warn, fail or fix

**By default, an unknown key is a warning and is ignored.** The scan runs as if the key weren't there. Here `myrepo` is a copy of `samples/` with `paths` misspelled in the React entry:

```text
myrepo: 118 files, 1 ignored (react 118, react-native 6, vue 18, angular 8, web-components 63)
  react: 22 instances (21 ds, 1 unresolved, 1 recovered; 1 file with syntax errors)
  react-native: 11 instances (11 ds)
  vue: 14 instances (13 ds, 1 unresolved, 1 recovered; 1 file with syntax errors)
  vue: tags are written both ways (12 PascalCase, 2 kebab-case).
  angular: 16 instances (16 ds, 1 recovered; 1 file with syntax errors)
  web-components: 12 instances (12 ds; 3 files with syntax errors)
  3 files have syntax errors; see diagnostics.jsonl.
  Token coverage 37.3% (color 50.0%, spacing 28.6%, type 26.1%, radius 58.3%, shadow 0.0%); 69 hardcoded values, 10 unresolved; see values.jsonl.
  Warning: myrepo/ds-scanner.config.json:7:50: platforms.react has an unknown key "pahts", which is ignored. Did you mean "paths"?
  Warning: Not in a git repo, so the commit is unknown.
  To use the suggestion, run: hydrometer config myrepo/ds-scanner.config.json --fix
```

Without `paths`, the React entry covers every file in the repo: 118 instead of 25. Here its design system count stays the same, because the other apps don't import `@failte/ds-react`, but its token coverage takes in their styles too: 69 hardcoded values instead of 67. In a real repo it can also count a docs site or a playground that uses the design system.

The warning is also in the repo's `diagnostics.jsonl`. The hint appears only for local folders and `--config` files, because a cloned repo's config is deleted after the scan. Fix those in the repo itself.

Warning rather than failing means a config written for a later version, with keys this version doesn't know, still scans.

**With `--strict`, an unknown key fails the repo.** Use it in CI, so a typo can't quietly change the results:

```text
myrepo: failed. myrepo/ds-scanner.config.json:7:50: platforms.react has an unknown key "pahts". Did you mean "paths"?
  To use the suggestion, run: hydrometer config myrepo/ds-scanner.config.json --fix
```

The exit code is `2`, as for any failed repo.

**To fix keys, run `hydrometer config`** in a terminal. For each key with a suggestion, it shows the message and asks:

```text
samples/ds-scanner.config.json:14:5: platforms.reactt needs an "adapter", because reactt is not a platform. Did you mean "react"? Otherwise, set "adapter" to one of: react, react-native, vue, angular, web-components.
Replace "reactt" with "react"? [Y/n] y

samples/ds-scanner.config.json:20:46: platforms.vue has an unknown key "pahts", which is ignored. Did you mean "paths"?
Replace "pahts" with "paths"? [Y/n] n

samples/ds-scanner.config.json:28:3: has an unknown key "scna", which is ignored. Did you mean "scan"?
Replace "scna" with "scan"? [Y/n] y

Replaced 2 keys in samples/ds-scanner.config.json: "reactt" → "react", "scna" → "scan".

Warning: samples/ds-scanner.config.json:20:46: platforms.vue has an unknown key "pahts", which is ignored. Did you mean "paths"?

samples/ds-scanner.config.json can be used, with 1 warning.
```

- **Enter** or `y` replaces the key, and `n` keeps it as typed.
- The file is written once, after the last answer, and only the key names change: values, spacing, indentation and key order stay as they were.
- A kept key stays a warning, and since you chose to keep it, `config` doesn't suggest `--fix` again.
- Keys with no suggestion can't be replaced automatically. Rename or remove them by hand.
- If two unknown keys in one object suggest the same key, only the first is offered, so the object never ends up with the key twice.

`--fix` does the same without asking, and replaces every key that has a suggestion.

## Every config key

The schema is the reference: hover over a key in your editor for its description. In short:

| Key | What it is |
| --- | --- |
| `$schema` | The JSON Schema for the file. Written by `init`. |
| `designSystem.components` | The component catalog, relative to the repo root. Usually `ds-components.json`. |
| `platforms` | One entry per adapter run. Required, with at least one entry. See [Entries and adapters](scan.md#entries-and-adapters). |
| `platforms.<entry>.adapter` | The adapter that scans the entry. Required when the entry isn't named after a platform. |
| `platforms.<entry>.packages` | The design system packages the entry measures. |
| `platforms.<entry>.paths` | Patterns of the files the entry covers. Every file when left out. See [Patterns](scan.md#patterns). |
| `platforms.<entry>.manifest` | Web components: the Custom Elements Manifest, or a list of them, relative to the repo being scanned. Its tags are the design system's; see [The manifest](web-components.md#the-manifest). |
| `platforms.<entry>.tagPrefix` | Web components: the prefix the design system's tags start with. A tag with the prefix that isn't in the manifest is `unresolved`, with a warning; see [Tags that start with the prefix](web-components.md#tags-that-start-with-the-prefix-but-arent-in-the-manifest). |
| `platforms.<entry>.globalComponents` | Vue: design system components registered globally by a plugin, such as `app.use(FailteDS)`, in either spelling. Components registered with `app.component()` are found in the code. See [Global components](vue.md#global-components). |
| `scan.ignore` | Patterns of files to leave out, added to the defaults (`**/*.test.*`, `**/*.spec.*`, `**/*.stories.*` and `**/dist/`). See [Files left out](scan.md#files-left-out). |
| `tokens.files` | The design tokens files, in DTCG format, relative to the config. Scans measure how much of the repo's styling uses them; see [Measure token coverage](tokens.md). |
| `tokens.cssPrefix`, `tokens.sassPrefix`, `tokens.lessPrefix` | What comes before a token's name in CSS custom properties (`--failte-`), Sass variables (`$failte-`) and Less variables (`@failte-`). Sass's and Less's default to the CSS prefix's. See [The `tokens` key](tokens.md#the-tokens-key). |
| `tokens.modules` | The JavaScript modules that export the tokens, such as `["@failte/tokens"]`. Styles in code that import a token from one count it as a token use, and suggestions are written with them. See [Styles in code](tokens.md#styles-in-code). |

Every entry needs `packages` (a non-empty list) or `manifest`.

## Review the result

1. **Fix every problem.** A config with problems can't be scanned.
2. **Read every warning.** An ignored key usually means part of the config isn't doing what you meant. The most costly is a misspelled `paths`, which makes the entry cover the whole repo.
3. **Check the replacements** with `git diff`. Only key names should have changed.
4. **Keep `$schema`** in the file, so the next person editing it gets the same help.

## Examples

**Check the config in the current folder:**

```bash
hydrometer config
```

**Check a config passed to `scan --config`:**

```bash
hydrometer config ~/audits/failte/ds-scanner.config.json
```

**Fail CI on any config mistake, including unknown keys:**

```bash
hydrometer config --strict
hydrometer scan . --strict --out results
```

**Fix every suggested key without prompts, then review:**

```bash
hydrometer config --fix
git diff ds-scanner.config.json
```

**Try it on the samples.** Copy them, add a typo and check:

```bash
cp -R samples /tmp/samples
sed -i.bak 's/"scan": {/"scna": {/' /tmp/samples/ds-scanner.config.json
node packages/cli/dist/cli.js config /tmp/samples
```

<!-- site: exclude-section -->
## Publishing the schema

This section is for maintainers.

**Where it lives.** The schema is served from a separate public repo, which also serves the website, `failtedesign/hydrometer-site`, whose Pages has the custom domain `hydrometer-ds.com`, at `https://hydrometer-ds.com/schemas/config.v1.json`. The URL is set once, as `configSchemaUrl` in `packages/cli/brand.json`, and `init` writes it into every config.

The domain is what makes the address permanent. The repo can move or be renamed, and the account can change: point the domain at the new home and every config keeps working. The domain is kept if the product is ever renamed, and [the rename script](rename.md) leaves its URLs alone.

**The domain's root keeps working.** Configs written before the schemas moved under `schemas/` have `https://hydrometer-ds.com/config.v1.json`, so the workflow publishes every schema there too. The first address, `https://robberrones.github.io/ds-scanner-schema/config.v1.json`, stopped working when the repos moved to the `failtedesign` organization, since GitHub doesn't forward a moved repo's Pages addresses.

**How it gets there.** The source is `packages/contract/schema/config.v1.json`, beside the [adapter contract's schemas](contract.md#the-schemas). The build copies it into the CLI package, at `schema/config.v1.json`. When a schema changes on `main`, the `Publish schemas` workflow (`.github/workflows/publish-schema.yml`) copies every `config.v*.json` file to `schemas/` in the site repo, and the contract's schemas from `packages/contract/schema/v1/` to `schemas/contract/v1/`, the URLs in their `$id`, then copies the same files to their earlier addresses, the root and `contract/v1/`, and pushes. You can also run it by hand from the Actions tab.

**One-time setup:**

1. Create the public repo `failtedesign/hydrometer-site` with a README, so it has a `main` branch.
2. In its **Settings → Pages**, set the source to **Deploy from a branch**, branch `main`, folder `/ (root)`, and set **Custom domain** to `hydrometer-ds.com`, with **Enforce HTTPS**. GitHub keeps the domain in a `CNAME` file in the repo, which the workflows leave alone. The domain's DNS points to GitHub Pages; see GitHub's guide to managing a custom domain.
3. Create an SSH key pair: `ssh-keygen -t ed25519 -f schema_deploy_key -N ""`.
4. In the site repo's **Settings → Deploy keys**, add `schema_deploy_key.pub` with **Allow write access**.
5. In this repo's **Settings → Secrets and variables → Actions**, add the private key `schema_deploy_key` as the secret `SCHEMA_DEPLOY_KEY`. Then delete both key files.
6. Run the workflow once from the Actions tab, and open the schema URL to check it's served.

**Changing the schema.** A published version must keep accepting every config it accepted before, because configs in many repos point to it:

- New optional keys can go into `config.v1.json`.
- Anything that would reject a config `v1` accepted goes into a new file, `config.v2.json`, with a new `configSchemaUrl`. The old file stays published.

Every pull request checks this. The test workflow's **Check the config schema stays compatible** job compares each `config.v*.json` with the copy the site repo serves, and fails on a change that could reject a config: a key removed, a type narrowed, an enum value dropped, a new required key, a raised minimum, or unknown keys no longer allowed. Changes it can't prove safe, such as a new pattern or a changed `oneOf`, fail too, with `check by hand`. Keys marked reserved are left out, since they were only ever accepted and ignored. Run it yourself against the published files:

```bash
mkdir -p /tmp/published && curl -s https://hydrometer-ds.com/schemas/config.v1.json -o /tmp/published/config.v1.json
node packages/contract/scripts/check-config-compat.mjs /tmp/published packages/contract/schema
```

```text
The schemas accept every file their published versions accept.
```

A change it rejects lists each problem and where it is. Dropping `web-components` from the adapters an entry can name gives, shortened:

```text
These changes could reject a file the published schema accepts:
  - config.v1.json: platforms.react (allOf 1).adapter: no longer accepts "web-components"
  - config.v1.json: platforms.react-native (allOf 1).adapter: no longer accepts "web-components"
  ...
Files in many repos point to the published schema, so put a change like this in a new version of the file, such as config.v<next>.json, instead. See "Changing the schema" in docs/config.md.
```

The schema is to be registered on SchemaStore for `ds-scanner.config.json`, so editors validate configs that have no `$schema`.

## Troubleshooting

**`<file>:<line>:<column>: is not valid JSON. <reason>`**
The file isn't valid JSON. The position points at the character where it goes wrong:

| Reason | Fix |
| --- | --- |
| `Remove the comma before "}": JSON does not allow a trailing comma.` (or `"]"`) | Delete the comma after the last item. |
| `Comments are not allowed in JSON.` | Delete the comment. JSON has no comments: keep notes in the repo's README. |
| `Strings need double quotes, not single quotes.` or `Expected a key in double quotes, ...` | Use `"` around keys and strings. |
| `Expected ":" after the key "<key>", ...` | Add the colon. |
| `Expected "," or "}" after the value of "<key>", ...` or `Expected "," or "]" in the list, ...` | A comma is missing between two items. |
| `This string has no closing quote.` | Add the missing `"`. |
| `Expected a value, but found ...` | A value is missing or misspelled, as in `tru`. The file may also be empty. |
| `Expected the end of the file after the value, ...` | Something follows the closing `}`, such as a second object. |

**`<file>:<line>:<column>: <object> has an unknown key "<key>", which is ignored. Did you mean "<other>"?`**
A warning: the key is misspelled or doesn't belong there. Run `hydrometer config --fix`, or fix it by hand. Without `Did you mean`, nothing close was found: check the key against [Every config key](#every-config-key).

**`<file>:<line>:<column>: has an unknown key "<key>" ...`, with no object named**
The key is at the top level of the file.

**`... has an unknown key "<key>". Did you mean "<other>"?` as a failure**
`--strict` is on, so unknown keys are problems. Fix the key, or run without `--strict`.

**`platforms.<name> needs an "adapter", because <name> is not a platform. Did you mean "<platform>"? Otherwise, set "adapter" to one of: ...`**
Either the entry name is a misspelled platform, which `config --fix` can rename, or it's a second entry for a platform and needs `adapter`. See [Entries and adapters](scan.md#entries-and-adapters).

**`platforms.<name>.adapter must be one of: ... Did you mean "<platform>"?`**
Fix the spelling of `adapter`. `config --fix` only renames keys, so change this value by hand.

**`To use the suggestions, run: hydrometer config <file> --fix`**
Not an error: a hint after warnings or problems that have suggestions. Run the command, or run it without `--fix` in a terminal to choose for each key.

**`No ds-scanner.config.json in <folder>. Run init to write one.`, `<file>: not found.`**
Check the path. A folder is looked in for `ds-scanner.config.json`, and anything else is read as the config file.

**`config checks one file at a time.`, `Unknown option for config: <option>`**
Pass a single file or folder, and only the options in [Options and exit codes](#options-and-exit-codes).

**`--strict only applies with --catalog-only, which reads an existing config.`**
Plain `init` writes the config itself, so there's nothing to be strict about. Use `--strict` with `init --catalog-only`, `scan` or `config`.

**`Unable to load schema from 'https://hydrometer-ds.com/schemas/config.v1.json': Location https://hydrometer-ds.com/schemas/config.v1.json is untrusted.`**
VS Code doesn't trust the schema's domain yet. Add it to `json.schemaDownload.trustedDomains` in your user settings, as shown in [Autocomplete and validation in your editor](#autocomplete-and-validation-in-your-editor), and reload the window.

**The editor says it can't load the schema.**
You're offline, or the editor can't reach the domain. Point the editor at the copy in the CLI package, as shown in [Autocomplete and validation in your editor](#autocomplete-and-validation-in-your-editor).

<!-- site: exclude-line -->
Maintainers: see [Publishing the schema](#publishing-the-schema).

**The editor and `config` disagree.**
They read the same schema, so this shouldn't happen. If it does, the editor may have cached an older copy of the schema. Reload the window. If they still disagree, report the config that shows it.
