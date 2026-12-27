# Install Hydrometer

Hydrometer is published to npm as the public package `hydrometer`, from [its repo on GitHub](https://github.com/failtedesign/hydrometer). It installs two commands, `hydrometer` and the short form `hydro`, which do the same thing.

This page covers:

- [Before you start](#before-you-start)
- [Install](#install)
- [Check what you installed](#check-what-you-installed)
- [Check its provenance](#check-its-provenance)
- [Update and uninstall](#update-and-uninstall)
- [Troubleshooting](#troubleshooting)

## Before you start

- **Node 22 or later.** Check with `node --version`. Every release is installed and run on Node 22 and 24 before it's published.
- **npm,** which comes with Node.
- **macOS, Linux or Windows.** Every change is tested on Linux and Windows before it's merged, and Hydrometer is developed on macOS.

Hydrometer has no dependencies of its own, so installing it fetches one package. Once installed, it works offline: see [Working offline](scan.md#working-offline).

## Install

Pick one:

| How | Command | Then run |
| --- | --- | --- |
| Run it without installing | `npx hydrometer --version` | `npx hydrometer scan path/to/repo` |
| Install it globally | `npm install -g hydrometer` | `hydrometer scan path/to/repo`, or `hydro scan path/to/repo` |
| Add it to a project | `npm install -D hydrometer` | `npx hydrometer scan path/to/repo` |

`npx` asks before it downloads the package the first time; answer `y`, or add `--yes`. Its two commands are both named in the package, and `npx hydrometer` runs `hydrometer`.

Then set up your first repo: see [Set up a repo with `hydrometer init`](init.md).

## Check what you installed

```bash
hydrometer --version
npm ls -g hydrometer
```

The first prints the version, such as `0.6.0`. Each scan records it in `snapshot.json` as `scannerVersion`, so results can be traced to the version that wrote them.

## Check its provenance

Every version is published by the repo's release workflow on GitHub, never from someone's machine, and carries signed provenance: a record, signed through Sigstore, of the repo, commit and workflow that built it. npm can check it for every package a project installs. In a project with Hydrometer installed:

```bash
npm audit signatures
```

```text
audited 1 package in 1s

1 package has a verified registry signature

1 package has a verified attestation
```

**A verified registry signature** means the package is the one npm published. **A verified attestation** means its provenance checks out: it was built from `failtedesign/hydrometer` by its release workflow. The package's page on npmjs.com shows the same, under **Provenance**, with links to the commit and the workflow run.

`npm audit signatures` checks the packages in a project, not global installs. To check a version without a project of your own, install it in an empty folder:

```bash
mkdir check-hydrometer && cd check-hydrometer
npm init -y
npm install hydrometer
npm audit signatures
```

The release workflow runs the same check on every version it publishes, and fails if the version has no provenance.

## Update and uninstall

```bash
npm install -g hydrometer@latest
npm uninstall -g hydrometer
```

For a project, use the same commands without `-g`. Each version's changes are in the package's `CHANGELOG.md`.

## Troubleshooting

**`npm warn EBADENGINE Unsupported engine`.** Node is older than 22. Update Node; Hydrometer may not run on older versions.

**PowerShell says `hydrometer.ps1 cannot be loaded because running scripts is disabled on this system`.** It happens on Windows' default settings, for `hydrometer`, `hydro` and `npx` alike. npm installs a PowerShell script to launch each command, and PowerShell picks it first, but Windows' default execution policy, `Restricted`, doesn't run scripts. It isn't a fault in Hydrometer. Any one of these gets round it:

- Run `hydrometer.cmd`, or `npx.cmd hydrometer`, in place of `hydrometer` or `npx hydrometer`. That needs no change to settings.
- Use Command Prompt, which isn't affected.
- Allow local scripts for your own account, once: `Set-ExecutionPolicy -Scope CurrentUser RemoteSigned`. Check it with `Get-ExecutionPolicy`, which then prints `RemoteSigned`.

**`hydrometer: command not found` after a global install.** npm's global folder isn't on your `PATH`. `npm prefix -g` prints the folder; its `bin` folder needs to be on the `PATH`. Or run `npx hydrometer` instead.

**`npm audit signatures` says a package has a missing or invalid attestation.** For Hydrometer, that means the version wasn't published by the repo's release workflow, or was changed after it was. Don't use it, and [report it privately](https://github.com/failtedesign/hydrometer/security/advisories/new), as [the security policy](https://github.com/failtedesign/hydrometer/security/policy) says.

**`npm audit signatures` says `found no installed dependencies to audit`.** It ran outside a project, or on a global install. Run it in a project folder, as in [Check its provenance](#check-its-provenance).

**npm says the package you installed is deprecated.** Before it was public, Hydrometer was a private package under another name, which is now deprecated. Uninstall that package and install `hydrometer`.
