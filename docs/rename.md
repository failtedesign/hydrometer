# Rename the product

<!-- site: exclude -->

The product's name, its commands and its npm package are kept in one file, `packages/cli/brand.json`. Nothing else in the code, the file formats or the configs holds them, so a rename is one script, a build and a review of the diff. People who used the old commands aren't broken by it: the old commands keep working, and print a one-line notice naming the new one.

This page covers:

- [What brand.json holds](#what-brandjson-holds)
- [Before you start](#before-you-start)
- [Rename with the script](#rename-with-the-script)
- [What the script changes](#what-the-script-changes)
- [What it doesn't change](#what-it-doesnt-change)
- [Check the result](#check-the-result)
- [How the old commands keep working](#how-the-old-commands-keep-working)
- [Change brand.json by hand](#change-brandjson-by-hand)
- [Troubleshooting](#troubleshooting)

## What brand.json holds

```json
{
  "name": "Hydrometer",
  "commands": ["hydrometer", "hydro"],
  "formerCommands": [],
  "npmPackage": "hydrometer",
  "npmScope": "@hydrometer",
  "configSchemaUrl": "https://hydrometer-ds.com/schemas/config.v1.json",
  "docsUrl": "https://hydrometer-ds.com/docs/",
  "homeUrl": "https://hydrometer-ds.com/",
  "repoUrl": "https://github.com/failtedesign/hydrometer"
}
```

| Field | What it is | Where it's used |
| --- | --- | --- |
| `name` | The product's name, as people read it. | Messages, `--help`, `--version`, report footers. |
| `commands` | The commands that run the CLI. The first is the main one; the rest are short forms. | `--help` and messages that name a command; the CLI's `package.json` `bin`. |
| `formerCommands` | Commands from before a rename. They still run the CLI, with a notice. Empty until the first rename. | The CLI's `package.json` `bin`, and the notice. See [How the old commands keep working](#how-the-old-commands-keep-working). |
| `npmPackage` | The npm package the CLI is published as, such as `hydrometer`. It can be scoped, such as `@scope/name`. | The CLI's `package.json` `name`. |
| `npmScope` | The npm scope for packages published alongside the CLI. | Kept here so a rename covers it; the docs use it. |
| `configSchemaUrl` | Where the config's JSON Schema is published. | The `$schema` that `init` writes into `ds-scanner.config.json`. |
| `docsUrl` | Where the docs website is published, ending in `/`. | The folder the site workflow publishes the docs to. See [Publish the docs website](website.md). |
| `homeUrl` | Where the marketing page is published, ending in `/`. | The marketing page's address, and the docs' links to it and to its privacy notice. See [Publish the docs website](website.md). |
| `repoUrl` | The repo on GitHub, with no `/` at the end. | The marketing page's links to the repo and its Discussions. Kept through a rename, like the domain. |

Everything else is named after what it does, not after the product, so it never needs renaming:

- **Files:** `ds-scanner.config.json`, `ds-components.json`, `snapshot.json` and the other result files.
- **Config keys, JSON field names and values, and schema `$id`s.**
- **Environment variables:** they all start with `DS_SCANNER_`.

The CLI reads `brand.json` when it runs, so a message or report always uses the current name. npm can't read `brand.json`, so the CLI's `package.json` `name` and `bin` are copied from it by `npm run brand`, which the rename script runs for you.

## Before you start

- **A clean working tree.** Commit or stash other work first, so the rename is the only thing in the diff.
- **Node 22 or later and the repo's dependencies installed,** as for any other change to this repo.
- **The new values:** a name, one or more commands (lowercase, such as `gauge,gg`), an npm package name and an npm scope. Check the package name and scope are free on npm before you start: `npm view <package>` should say it isn't found.

## Rename with the script

1. See what would change first, with `--dry-run`. Nothing is written.

   ```bash
   node scripts/rename.mjs --name Gauge --commands gauge,gg --npm-package gauge --scope @gauge --dry-run
   ```

   It lists the new values, the commands that become former commands, and each file it would change with its number of replacements:

   ```text
   Would rename Hydrometer to Gauge: commands gauge, gg, npm package gauge, scope @gauge.
   Former commands, which keep working with a notice: hydrometer, hydro.

   Would change 22 files:
     docs/adapters.md (18)
     docs/angular-parsing.md (5)
     ...
     README.md (13)
     CONTRIBUTING.md (2)
     samples/README.md (2)
     samples/BACKLOG.md (2)
   ```

2. Run it again without `--dry-run`:

   ```bash
   node scripts/rename.mjs --name Gauge --commands gauge,gg --npm-package gauge --scope @gauge
   ```

   It lists the same files, then the three it writes from `brand.json`:

   ```text
     ...
     packages/cli/brand.json
     packages/cli/package.json
     package-lock.json

   Next: npm install, npm run build and npm test, then review the diff. See docs/rename.md.
   ```

3. [Check the result](#check-the-result).

Each option can be left out to keep its current value. To change only the commands, for example:

```bash
node scripts/rename.mjs --commands gauge,gg
```

| Option | Value |
| --- | --- |
| `--name <Name>` | The new name, as people read it. |
| `--commands <a,b>` | The new commands, separated by commas, main one first. Lowercase letters, digits and hyphens, starting with a letter. |
| `--npm-package <package>` | The new npm package name, scoped or not, such as `gauge` or `@gauge/gauge`. Lowercase. |
| `--scope <@scope>` | The new npm scope, starting with `@`. |
| `--dry-run` | Say what would change, and write nothing. |

## What the script changes

- **`packages/cli/brand.json`:** the new values. The old commands are added to `formerCommands`, along with any former commands already there. A command that's current again is taken out of `formerCommands`.
- **`packages/cli/package.json` and `package-lock.json`:** the CLI package's `name` and `bin`, written from `brand.json`.
- **The docs and pending changesets:** every page in `docs/`, and `README.md`, `CONTRIBUTING.md`, `SECURITY.md`, the issue templates in `.github/ISSUE_TEMPLATE/`, `samples/README.md` and `samples/BACKLOG.md`, and the changesets in `.changeset/` not yet released. In them, it replaces:
  1. a scoped npm package, such as `hydrometer`, wherever it appears;
  2. the npm scope;
  3. an unscoped npm package, after `npx` or `npm install` and in `node_modules/` paths;
  4. each command, with the new command in the same position: the first old command becomes the first new one, and so on. If there are fewer new commands, the extra old ones become the first new command;
  5. the name.

  A command is replaced only as a whole word, so `hydrometer` in a link anchor such as `#set-up-a-repo-with-hydrometer-init` is replaced, and the heading it points to is too, but a longer word that contains it isn't.

The CLI's code needs no change: it reads the name and commands from `brand.json`.

## What it doesn't change

- **The published npm package.** Publishing under the new name is a separate step, and the old package stays on npm. Publish a last version of the old package that says where the product went, then run `npm deprecate <old-package> "Renamed to <new-package>"`, so anyone installing it sees the message.
- **The GitHub repos.** Their names, such as `failtedesign/hydrometer-site`, are kept through a rename, and the script leaves every `owner/name` alone. Rename them on GitHub if you want to, then update everything that names them; see [The repos](releasing.md#the-repos) in the release guide.
- **The schema and site URLs.** `configSchemaUrl`, `docsUrl`, `homeUrl` and the schemas' `$id`s are on the product's domain, `https://hydrometer-ds.com/`. The domain is kept through a rename, so existing configs keep pointing at the right schema, and the script leaves every full URL on it alone. Change `configSchemaUrl` by hand only if the schemas move, and `docsUrl` and `homeUrl` only when the website moves; see [Move the website](website.md#move-the-website).
- **The brand artwork and tokens.** The logos in `docs/images/brand/logos/` and the design tokens and brand notes in `site/brand/` are the brand itself, so a new name needs new ones from a designer. Replace them by hand. The HTML reports use them too: building the CLI embeds the tokens, fonts and wordmarks in every report it writes. The mascot, in `docs/images/brand/mascot/`, doesn't name the product.
- **The git history and the sample repos.** Old commits keep the old name. The sample repos' commits use a neutral author, so building them gives the same commits after a rename.
- **Users' files.** Catalogs and scan results have no product name in them, and a config's only one is in its `$schema` URL, on the kept domain, so they work unchanged after a rename.

## Check the result

1. Install, build and test:

   ```bash
   npm install
   npm run build
   npm test
   ```

   The build writes a small file in `packages/cli/dist/bin/` for each former command. `npm test` includes checks that:

   - the CLI's `package.json` and the lockfile match `brand.json`;
   - the CLI's code holds neither the name nor a command;
   - every environment variable the CLI reads starts with `DS_SCANNER_`, apart from git's;
   - each command and former command runs;
   - every link anchor in the docs still points at a heading.

2. Try the new and old commands:

   ```bash
   npx <new command> --version
   npx <old command> --version
   ```

   The first prints the version. The second prints the version and the notice on stderr.

3. Look for the old name anywhere it's left. Expect it only as former commands in `brand.json`, `packages/cli/package.json` and `package-lock.json`:

   ```bash
   git grep -il '<old name>'
   ```

4. Review the diff, especially sentences in the docs that read oddly with the new name, such as "a Gauge config".

## How the old commands keep working

After a rename, each command in `formerCommands` still runs the CLI. Before doing what was asked, it prints one line on stderr:

```text
<old command> is now <new command>. <old command> still works, but use <new command> from now on.
```

The notice goes to stderr, so it doesn't get into `--json` output or anything else a script reads from stdout. The command's exit code is the same as with the new command.

Former commands stay in `brand.json` until you take them out. When you're sure no one uses them, delete them from `formerCommands` and run `npm run brand`.

## Change brand.json by hand

You can edit `brand.json` directly, for example to change `configSchemaUrl` or to drop a former command. Then run:

```bash
npm run brand
```

It writes the CLI's `package.json` `name` and `bin`, and the lockfile, from `brand.json`. Editing `brand.json` by hand doesn't change the docs; use the rename script for that.

## Troubleshooting

**`--commands must be one or more lowercase names`.** Commands are lowercase letters, digits and hyphens, starting with a letter, and separated by commas with no spaces needed:

```text
--commands must be one or more lowercase names, separated by commas, such as gauge,gg. Got Gauge.
```

**`Give at least one of --name, --commands, --npm-package and --scope`.** The script was run with no change to make. `--dry-run` alone isn't enough.

**A test says `package.json` doesn't match `brand.json`.** `brand.json` was edited by hand without running `npm run brand`. Run it, then `npm install`.

**The old command says it's not found.** The former command files are written by the build. Run `npm run build`, then `npm install` so npm links the commands again.
