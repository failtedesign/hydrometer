# Extend the CLI with an extension package

An extension is a package that adds to what the CLI does: its own flags, steps in `init`, a config file of its own, and more in the results, the report and the terminal. The CLI finds it when it's installed, checks it was written for the same extension contract, and gives it the CLI's helpers. An extension never changes the CLI's own numbers: what it gives is added beside them.

This page is for anyone writing an extension, and for anyone wondering what the CLI loads. It covers:

- [How the CLI finds an extension](#how-the-cli-finds-an-extension)
- [What an extension exports](#what-an-extension-exports)
- [Flags](#flags)
- [What an extension adds to each command](#what-an-extension-adds-to-each-command)
- [Versions](#versions)
- [Running without extensions](#running-without-extensions)
- [Troubleshooting](#troubleshooting)

## How the CLI finds an extension

The CLI looks for one package, the one named `proPackage` in its `brand.json`. It looks in two places, and never uses the network:

1. **Beside the project:** in `node_modules` in the current folder or a folder above it, as `npm install` in a project puts it.
2. **Beside the CLI:** as a global install puts it, next to the CLI's own folder.

When it isn't installed, the CLI runs as it always does.

## What an extension exports

The package's default export is a function. The CLI calls it once, before a command runs, with its helpers, and it returns what the extension adds:

```js
export default function extension(api) {
  return {
    name: 'my-extension',
    extensionContract: '1.0.0',
    flags: {
      scan: [{ name: '--colors', value: 'file', help: 'Where the colors are.' }],
    },
  };
}
```

`api` holds the CLI's helpers, such as `brand`, `command`, `formatJson`, `UsageError` and `VERSION`. An extension uses these instead of importing the CLI, so it works with whichever copy of the CLI loaded it. The types are in [`packages/cli/src/extension/`](../packages/cli/src/extension/).

## Flags

An extension can add flags to `init`, `scan` and `report`. Each has a name with its dashes, a value name when it takes one, and a line of help. It can also say what the usage error is when the value is missing, with `needs`. The CLI lists the flags in the command's help, reads them as `--flag value` or `--flag=value`, and refuses them, as any unknown option, when the extension isn't installed. A value can't start with a dash, so `--flag --force` is the flag without its value, not a flag set to `--force`.

## What an extension adds to each command

Each command calls the extension's `begin` once, after reading its options and before anything is read or written, with the values of the extension's flags. A `UsageError` thrown there stops the command, as a bad flag does. `begin` returns the hooks for that run, and the command calls them as it goes:

| Command | Hooks, in the order the command calls them | What they can add |
| --- | --- | --- |
| `init` | `instead`, `planned`, `catalog`, `todo`, `packagesRead`, `configWritten`, `files` | A run of its own for one of its flags; notes once the config is planned; changes to the drafted catalog and a line about them; files to write beside the config, such as its own config file; notes under **Check:** and lines of output. |
| `scan` | `begin`'s `lines`, `repo`, `repoFailed`, `summary` | Lines before the repos are scanned; fields in each repo's `snapshot.json` and in `summary.json`, fields in each instance, diagnostics, and lines of terminal output. |
| `report` | `scanPage`, `repoPage`, `instanceNotes`, `repoFacts`, `written` | A brand for every page, key findings, sections with their entries in the contents, stats and columns in the summary, notes on each instance, rows in a repo's facts, and files written after the reports. |

### What `scan` gives an extension

The CLI lists only design system and unresolved instances in its results, and scans one repo at a time. An extension can change both:

- **`severalRepos`.** An extension that sets it lets `scan` take several folders and git URLs in one run. Without it, `scan` stops before reading any repo when it's given more than one.
- **Every instance.** `repo` is given every instance the adapters found, of every source, and `bySource`, each entry's instances by source with every source included. An extension that gives back `instances`, the same list with fields added, has them all written to `instances.jsonl` instead of the CLI's list. The recovered and guessed instances in `notCounted` then count every instance too, so they always match what the results list.

### A config file of its own

An extension reads its own settings from a file beside the config: `repo` is given `configDir`, the folder the config is in, and how it's shown in messages. `init` writes it with the `files` hook, so `ds-scanner.config.json` holds only the CLI's own keys. A key of the extension's left in the CLI's config is an unknown key, with a warning.

**What an extension can't do:** change what the CLI found. In `scan`, a field the extension gives that the CLI already set, to a different value, stops the scan with an error naming the extension and the field. The CLI's numbers are always its own.

The hooks' types, with a comment on each, are in [`packages/cli/src/extension/contract.ts`](../packages/cli/src/extension/contract.ts).

## Versions

The extension contract has a version of its own, in [`packages/contract/contract.json`](../packages/contract/contract.json) as `extensionContractVersion`, apart from the adapter contract's: the two change for different reasons. The CLI compares an extension's `extensionContract` with its own:

| The extension's version | What happens |
| --- | --- |
| The same major and minor, or an older minor | It loads. |
| A newer minor | It loads, with a warning to upgrade the CLI. |
| Another major, or not a version | It isn't loaded, and the command stops with what to install. |

## Running without extensions

Set `DS_SCANNER_EXTENSIONS=off` to run the CLI as if no extension were installed. The CLI's own tests do this.

## Troubleshooting

**`... was written for extension contract 2.0.0, and this version implements 1.0.0.`** The extension and the CLI were released for different contracts. Install the versions the message names.

**`... is installed, but it isn't an extension this version can load.`** The package's default export isn't a function, usually because the install is incomplete. Reinstall it.
