# Release Hydrometer

<!-- site: exclude -->

Hydrometer is released to npm as the public package `hydrometer` by [Changesets](https://github.com/changesets/changesets) and [the release workflow](../.github/workflows/release.yml). Work goes into `development`, the default branch, and merging `development` into `main` releases it. Nobody publishes from their own machine, and the repo holds no npm token: npm trusts the release workflow itself, through [trusted publishing](https://docs.npmjs.com/trusted-publishers), and adds signed provenance to every version.

To install a release, see [Install Hydrometer](install.md).

This page covers:

- [How a release works](#how-a-release-works)
- [Add a changeset](#add-a-changeset)
- [Release](#release)
- [Check the package locally](#check-the-package-locally)
- [Check a release](#check-a-release)
- [One-time setup](#one-time-setup)
- [The repos](#the-repos)
- [Troubleshooting](#troubleshooting)

## How a release works

1. **Each pull request that changes what users get adds a changeset:** a small file in `.changeset/` that says whether the change is a patch, minor or major change, and describes it for the changelog.
2. **When changesets reach `development`,** [the version workflow](../.github/workflows/version-packages.yml) opens a pull request into `development` called **Version Packages**, or updates the one that's open. It bumps the CLI's version in `packages/cli/package.json`, writes the changesets into `packages/cli/CHANGELOG.md`, and deletes them.
3. **When you merge `development` into `main`,** the release workflow builds, typechecks, tests and [checks the package](#check-the-package-locally), then publishes the new version to npm and pushes a git tag for it, such as `hydrometer@0.6.0`. Then it installs the published version in an empty project and runs `npm audit signatures`, and fails if the version has no provenance.

Merging Version Packages publishes nothing by itself. A merge into `main` also publishes the website and the schemas, when their files changed. See [How it's published](website.md#how-its-published).

Only the CLI is published to npm. The repo root and `samples/` are never released. Only `failtedesign/hydrometer` releases: in a fork, the release, version, schema and site workflows skip their jobs.

## Add a changeset

Add one in the same pull request as the change:

```bash
npx changeset
```

It asks for the bump and a summary, and writes a file such as `.changeset/brave-owls-sing.md`. You can also write the file yourself:

```markdown
---
"hydrometer": minor
---

`scan` counts Lit components in `html` templates.
```

Pick the bump from what a user of the CLI sees:

| Bump | When | Examples |
|---|---|---|
| `patch` | A fix, with no new options or output | A miscounted component, a wrong error message |
| `minor` | Something new that doesn't break existing use | A new adapter, command, option or field in the results |
| `major` | Something that breaks existing use | A removed option, a renamed field in the results, a higher minimum Node version |

Until 1.0.0, use `minor` for breaking changes too.

Changes that users don't see, such as tests, docs, samples and CI, need no changeset. Write the summary for users: say what changed for them, not how the code changed.

To see what the next release would be:

```bash
npx changeset status --verbose
```

## Release

1. Merge pull requests with changesets into `development` as usual.
2. Open **Version Packages** on GitHub, and check the new version and the changelog.
3. Merge it into `development`. Merge it last: a changeset that arrives after it stops the release until Version Packages is merged again.
4. Open a pull request from `development` into `main`, wait for its checks, and merge it with a merge commit, not a squash, so the two branches keep the same history. Don't delete `development`.
5. The release workflow publishes the version. Watch it under the repo's **Actions** tab.

If a workflow run fails, rerun it from the **Actions** tab once the cause is fixed, or run the **Release** workflow by hand with **Run workflow**, on `main`. A version that's already on npm is skipped, so rerunning is safe.

> **Note:** The Version Packages pull request is opened with the workflow's own GitHub token, and GitHub doesn't start other workflows for pull requests opened that way. So the **Test** and **DCO** checks don't run on it. That's expected: it only changes the version and changelog, and the tests run when it's merged into `development`, on the pull request into `main`, and again before anything is published.

## Check the package locally

Before changing what goes into the package, such as `files` in `packages/cli/package.json`, check it the way CI does:

```bash
npm run build
npm run check-package
```

`check-package` packs the CLI into a tarball, checks that the tarball has what the CLI needs (the built code, `brand.json`, the config schema and the vendored contract) and nothing it shouldn't (sources, tests, source maps). Then it installs the tarball into an empty folder and runs `--version`, `adapters`, a scan of `samples/` and a report of that scan, with each command the package installs, `hydrometer` and `hydro`. It takes a few seconds. When it passes, it prints:

```text
The package is ready to publish, on Node 24.x.x: 170 files; hydrometer and hydro ran --version, adapters, a scan of samples/ and its report from the installed tarball.
```

The **Test** workflow runs the same check on Node 22 and 24 for every pull request.

## Check a release

After the release workflow publishes, check it as a user would:

```bash
npm view hydrometer version
npx hydrometer --version
```

Both print the new version. The workflow has already checked its provenance; to check it yourself, see [Check its provenance](install.md#check-its-provenance). Then check the release on GitHub: the tag is under **Tags**, and the changelog is in `packages/cli/CHANGELOG.md`.

## One-time setup

The repo's owner does these once. They're done on npmjs.com and GitHub, not in the repo.

### 1. The package and the org

- **The `hydrometer` org** on npmjs.com holds the `@hydrometer` scope, for packages published beside the CLI later. Public packages cost nothing in a free org.
- **The `hydrometer` package** belongs to the org, so its members can manage it. Its first version, `0.0.0`, was a placeholder that held the name; npm never lets anyone publish that version again.

To hold a name for a package before it has code, publish a placeholder from an account with two-factor authentication, from the repo's root folder:

```bash
node scripts/npm-placeholder.mjs <name> /tmp/npm-placeholder
cd /tmp/npm-placeholder
npm publish --access public
```

The placeholder is version `0.0.0`, with a README that says the package isn't ready. If npm shows only a `0.0.0-stage` version afterwards, the publish was staged: approve it on the package's page on npmjs.com. npm can give a name held only by a placeholder to someone else who asks for it, so publish the real package soon.

### 2. Trust the release workflow

On npmjs.com, open `hydrometer`, then **Settings**, then **Trusted Publisher**, choose **GitHub Actions**, and fill in:

| Field | Value |
|---|---|
| Organization or user | `failtedesign` |
| Repository | The repo's name, the part after `failtedesign/` in its address |
| Workflow filename | `release.yml` |
| Environment | Leave empty |
| Permissions | Tick both **Publish** and **dist-tag** |

**Publish** lets the workflow publish versions; without it, npm refuses the publish with a 404. **dist-tag** lets it manage the package's tags, such as `latest`.

npm doesn't check these settings when you save them, only when the workflow publishes, and it doesn't let you change them afterwards: to fix one, delete the trusted publisher and add it again.

Then publish within two days: npm drops a trusted publisher that hasn't been used in that time. Also on the **Settings** page, under **Publishing access**, choose **Require two-factor authentication and disallow tokens**. Trusted publishing still works, and no token can publish the package.

The workflow's `repository.url` in `packages/cli/package.json` must match the repo exactly, or npm refuses the publish. npm adds provenance only to a public package published from a public repo, by a workflow on a GitHub-hosted runner.

### 3. Let the workflow open pull requests

On GitHub, open the repo's **Settings**, then **Actions**, then **General**, and under **Workflow permissions** check **Allow GitHub Actions to create and approve pull requests**. Without it, the version workflow can't open Version Packages. In an organization, the organization's own **Settings → Actions → General** has to allow it first, or the repo's checkbox can't be ticked.

### 4. Protect the branches

In the repo's **Settings → Rules → Rulesets**, a ruleset covers `main` and `development`:

- changes come by pull request, with the **Test** and **DCO** checks passing;
- the branches can't be force-pushed or deleted;
- the copyright holder is on the bypass list, so the release flow isn't blocked.

### 5. Secrets and variables

In the repo's **Settings → Secrets and variables → Actions**:

- **`SCHEMA_DEPLOY_KEY`**, a secret: the private half of the site repo's deploy key, which the schema and site workflows push with. See "Publishing the schema" in [the config guide](config.md#publishing-the-schema).
- **`COPYRIGHT_HOLDER`**, a variable: the GitHub user who holds the copyright, whose pull requests the sign-off check skips. See [Contributing](../CONTRIBUTING.md).

### 6. Security reports, issues and Discussions

In the repo's **Settings → General**, **Issues** and **Discussions** are on. Under **Settings → Advanced Security**, **Private vulnerability reporting** is on, so reports arrive privately, as [the security policy](../SECURITY.md) asks.

## The repos

The repos are in the `failtedesign` organization on GitHub:

| Repo | Holds |
|---|---|
| `failtedesign/hydrometer` | This repo: the CLI, the adapter contract, the docs and the samples. |
| `failtedesign/hydrometer-site` | The website and the schemas, served on GitHub Pages at `hydrometer-ds.com`. The schema and site workflows push to it. |
| `failtedesign/hydro-test-app` | Apps that use the Fáilte design system, for testing scans of a real one. |

**Moving or renaming a repo** changes its `owner/name`, which these name:

- the trusted publisher on npmjs.com, which can't be changed: delete it and add it again, as in [Trust the release workflow](#2-trust-the-release-workflow), when a release is ready, since npm drops one that isn't used within two days;
- `repository.url` in `packages/cli/package.json`, which must match the repo, or npm refuses the publish;
- the repo the release, version, schema and site workflows run in, `failtedesign/hydrometer`;
- `SCHEMA_REPO` and `SITE_REPO` in the schema and site workflows, and the site repo's checkout in the test workflow.

GitHub forwards a moved repo's addresses, for the web and for git, but not its GitHub Pages addresses. Secrets, variables, deploy keys, issues and labels move with a repo. A site repo's custom domain moves with it too: check it in the repo's **Settings → Pages** afterwards, and verify the domain in the new owner's settings, so no one else can use it on GitHub Pages. Point a local clone at a moved repo with `git remote set-url origin <new-address>`.

## Troubleshooting

**The release workflow fails with a 404 or "not found" when it publishes**, such as `E404: Not Found - PUT https://registry.npmjs.org/hydrometer`. npm didn't let the workflow publish. Check first that the trusted publisher has **Publish** ticked. Then check that its fields match the table in [Trust the release workflow](#2-trust-the-release-workflow), that the workflow file is still `.github/workflows/release.yml`, and that `repository.url` in `packages/cli/package.json` is the repo's URL.

**The version workflow fails with "Resource not accessible by integration".** GitHub Actions can't open pull requests. See [Let the workflow open pull requests](#3-let-the-workflow-open-pull-requests).

**`npm run check-package` says a file is missing or shouldn't be in the package.** Fix `files` in `packages/cli/package.json`, and check that you ran `npm run build` first, since the package ships the built `dist/` folder.

**The release workflow warns "Nothing was published: main has changesets."** `development` was merged into `main` before Version Packages. Merge Version Packages into `development`, then `development` into `main` again.

**The sign-off check fails on Version Packages.** The check skips pull requests that `github-actions[bot]` opens from a `changeset-release/` branch. If it ran, the skip in `.github/workflows/dco.yml` is missing from the pull request's base branch: merge it into `development`, and the version workflow updates the pull request, which runs the check again.

**No Version Packages pull request opens.** There are no changesets on `development`. Run `npx changeset status` to see what's pending.

**Version Packages bumps the version more than you expected.** One of the changesets asks for a bigger bump. Edit that changeset in `development` and the pull request updates.

**`Cannot find module '.../scripts/npm-placeholder.mjs'`.** The command ran outside the repo's root folder. `cd` to the repo's root and run it again.

**You renamed the product.** [The rename script](rename.md) updates pending changesets too, but the trusted publisher on npmjs.com belongs to the old package. Set it up again for the new package.

**The release workflow fails at "Check the published version has provenance".** The version is on npm, but `npm audit signatures` found no verified attestation for it. Check that the repo is public, the package is public, and the workflow ran on a GitHub-hosted runner: npm adds provenance only then. A version can't be republished, so fix the cause and release the next version. Until then, deprecate the version without provenance with `npm deprecate hydrometer@<version> "Published without provenance; use <next version>"`.

**The release, version, schema or site workflow skips its job.** It runs only in `failtedesign/hydrometer`, not in forks. In the repo itself, check that its name hasn't changed; see [The repos](#the-repos).
