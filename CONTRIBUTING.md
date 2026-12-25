# Contributing to Hydrometer

Thanks for helping. Hydrometer is MIT licensed, and contributions are accepted under the same license. There's no contributor license agreement to sign. Instead, each commit carries a sign-off.

This page covers:

- [Issues, Discussions or a security report](#issues-discussions-or-a-security-report)
- [Before you start](#before-you-start)
- [Sign off your commits](#sign-off-your-commits)
- [Fix a missing sign-off](#fix-a-missing-sign-off)
- [Open a pull request](#open-a-pull-request)
- [Troubleshooting](#troubleshooting)

## Issues, Discussions or a security report

| You have | Go to |
|---|---|
| A miscount, a failure, or a guide that doesn't match what Hydrometer does | [A bug report](https://github.com/failtedesign/hydrometer/issues/new?template=bug.yml) |
| A change you'd like, with the problem it solves | [A feature request](https://github.com/failtedesign/hydrometer/issues/new?template=feature.yml) |
| A question about setting up or reading a scan, or an idea to talk through | [Discussions](https://github.com/failtedesign/hydrometer/discussions) |
| A security problem | [A private report](https://github.com/failtedesign/hydrometer/security/advisories/new), as [the security policy](SECURITY.md) says |

Everyone taking part in issues, Discussions and pull requests follows the [code of conduct](CODE_OF_CONDUCT.md). To report behavior that breaks it, email the address it gives.

A discussion that turns into a clear bug or feature becomes an issue. Before opening a pull request for a feature, open an issue for it, so the change can be agreed before you build it.

## Before you start

- **Node 22 or later**, to develop and to run the CLI.
- **Git**, with your name and email set, so your sign-off says who you are:

  ```bash
  git config --global user.name "Jane Smith"
  git config --global user.email "jane@example.com"
  ```

- Read the [Development](README.md#development) section of the README for the build and test commands.
- Two rules hold for every change: a feature gets a guide in `docs/`, or an update to one, and the CLI adds no runtime dependencies, since everything it needs is bundled into the package.

## Sign off your commits

By signing off a commit, you certify the [Developer Certificate of Origin](https://developercertificate.org/) (DCO): that you wrote the change, or otherwise have the right to submit it under the project's license. It's a line at the end of the commit message:

```text
Add Swift adapter

Signed-off-by: Jane Smith <jane@example.com>
```

Git writes it for you with `-s`:

```bash
git commit -s -m "Add Swift adapter"
```

It uses the name and email from your git config. To sign off without thinking about it, add an alias and use `git cs` to commit:

```bash
git config --global alias.cs "commit -s"
```

The sign-off isn't a cryptographic signature, and it isn't the same as signing commits with GPG or SSH (`-S`, capital S). It's a statement, recorded with your commit.

## Fix a missing sign-off

A check on every pull request, **DCO**, fails when a commit has no `Signed-off-by:` line, and lists the commits without one. To add a sign-off to your last commit:

```bash
git commit --amend -s --no-edit
git push --force-with-lease
```

To add one to every commit on your branch since `development`:

```bash
git rebase --signoff development
git push --force-with-lease
```

Both rewrite your branch's commits, so push with `--force-with-lease`. The check runs again on the new commits.

The check skips merge commits, such as the one git makes when you merge `development` into your branch, and pull requests opened by the copyright holder: the GitHub user named in the repo's `COPYRIGHT_HOLDER` Actions variable, or the repo's owner if it isn't set. The repo is in an organization, so the variable names the person. It also skips the Version Packages pull requests the release workflow opens, whose commit only applies changesets already signed off.

You can run the same check locally before you push:

```bash
node scripts/check-dco.mjs development HEAD
```

```text
All 2 commits are signed off.
```

## Open a pull request

1. Branch from `development`, the default branch. `main` holds what's released: it changes only when the maintainer merges `development` into it.
2. Make the change, with its tests, and its guide in `docs/` when it adds or changes a feature.
3. If users of the CLI will see the change, add a changeset with `npx changeset`. See [Add a changeset](docs/releasing.md#add-a-changeset).
4. Run `npm test`, `npm run typecheck` and `npm run build`. They must all pass.
5. Commit with `-s`, push, and open a pull request against `development`.

Every pull request runs two checks: **Test**, which builds, typechecks and tests, and checks the npm package, on Node 22 and 24, and **DCO**.

## Troubleshooting

**`1 of 2 commits isn't signed off`** from the DCO check. Follow [Fix a missing sign-off](#fix-a-missing-sign-off) for the commits it lists.

**The check still fails after `git commit --amend -s`.** The sign-off was added to the last commit only. Use `git rebase --signoff development` to sign off every commit on the branch, then push with `--force-with-lease`.

**The sign-off has the wrong name or email.** It comes from your git config. Fix `user.name` and `user.email`, then amend or rebase with `--signoff` again. A sign-off needs an email in angle brackets, as `git commit -s` writes it.

**`docs/audit-guide.md:229: $ hydrometer scan ...` from `npm test`.** [The audit guide](docs/audit-guide.md) shows real output, and a test reruns its commands against the sample repos. When your change alters what a command prints on purpose, refresh the guide with `AUDIT_GUIDE_UPDATE=1 npx vitest run packages/cli/test/audit-guide.test.ts`. Then review the diff, and fix any text in the guide that describes the old output.

**`Usage: node scripts/check-dco.mjs <base> <head>`** when running the check locally. Give it the branch you started from and the commit to check up to, such as `development HEAD`.
