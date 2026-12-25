# Hydrometer

**Hydrometer** is a framework-agnostic scanner that measures design system usage across React, React Native, Vue, Angular, Web Components and, later, iOS, Android and Flutter.

```bash
npx hydrometer init --dir path/to/repo
npx hydrometer scan path/to/repo
```

It needs Node 22 or later. See [installing Hydrometer](docs/install.md), and [the audit guide](docs/audit-guide.md) for a first audit from start to finish.

Hydrometer works offline: `init`, `config` and `scan` read files on your machine and make no network calls, apart from cloning the git URLs you pass to `scan`. See [working offline](docs/scan.md#working-offline).

- [`samples/`](samples/README.md): sample repos with known, expected scan results, used to test the scanner's accuracy.
- [`packages/cli`](packages/cli): the `hydrometer` command line tool, published to npm as the public package `hydrometer`, with signed provenance. To run your first audit, from installing Hydrometer to handing over the report, start with [the audit guide](docs/audit-guide.md). To install it, see [installing Hydrometer](docs/install.md). For each command in depth, see [setting up a repo with `hydrometer init`](docs/init.md), then [review the component catalog it drafts](docs/catalog.md) and [scan repos with `hydrometer scan`](docs/scan.md). For what a scan counts in React code and how, see [counting React components](docs/react.md) and [counting React Native components](docs/react-native.md); for Vue, see [counting Vue components](docs/vue.md); for Angular, see [counting Angular components](docs/angular.md); for web components, see [counting web components](docs/web-components.md). For how much of the styling uses the design system's tokens, see [measuring token coverage](docs/tokens.md). For the versions of the design system each app has installed, see [versions](docs/scan.md#versions). For the result files' formats and printing them for scripts with `--json`, see [`snapshot.json`](docs/scan.md#snapshotjson), [the schemas](docs/scan.md#the-schemas) and [`--json`](docs/scan.md#--json). To turn a scan into HTML reports for a client, see [writing reports with `hydrometer report`](docs/report.md). To check a config and fix its mistakes, see [`hydrometer config`](docs/config.md). For which files are read and how syntax errors are handled, see [how Hydrometer reads JavaScript and TypeScript](docs/parsing.md), [how Hydrometer reads Vue files](docs/vue-parsing.md), [how Hydrometer reads Angular templates](docs/angular-parsing.md) and [how Hydrometer reads HTML files and Lit templates](docs/web-components-parsing.md). To write an adapter, or read `instances.jsonl` and `diagnostics.jsonl`, see [the adapter contract](docs/contract.md), and its [out-of-process protocol](docs/contract.md#the-out-of-process-protocol). To list the adapters this version runs and how their contract versions are checked, and to run a built-in adapter as a separate process, see [`hydrometer adapters`](docs/adapters.md). To check a scan against the samples' expected results, see [comparing a scan with the expected results](docs/expected-results.md). For a check against a hand count of real open-source repos on every platform, see [accuracy against a hand count](docs/accuracy.md). For what an extension package can add to the CLI, see [extensions](docs/extensions.md).

## Development

Needs Node 22 or later, to develop and to run the CLI.

```bash
npm install
npm test          # unit tests, including runs against samples/; writes test-results/report.html
npm run build     # compiles packages/cli to dist/
node packages/cli/dist/cli.js init --dir samples --force --ds @failte/ds-react
node packages/cli/dist/cli.js scan samples   # results go to scan-results/, which git ignores
```

Every pull request, and each push to `development` or `main`, runs [the test workflow](.github/workflows/test.yml): install, build, typecheck and `npm test` on Node 22 and 24, and a check of the npm package on Node 22 and 24, which installs the packed CLI and scans `samples/` with it (`npm run check-package`). `npm test` includes [the adapter conformance suite](docs/contract.md#conformance).

Releases are made with Changesets: a pull request that changes what users get adds a changeset, and [the release workflow](.github/workflows/release.yml) publishes to npm. See [releasing Hydrometer](docs/releasing.md).

The website is published by [the site workflow](.github/workflows/publish-site.yml): a marketing page at the `homeUrl` in `brand.json`, and the guides in `docs/` at its `docsUrl`. To build it locally run `npm run build && npm run site`, then `npm run site:check` for the accessibility check. See [publishing the website](docs/website.md).

The product's name, commands and npm package are kept only in [`packages/cli/brand.json`](packages/cli/brand.json). To rename the product, see [renaming the product](docs/rename.md).

## License

Hydrometer is [MIT licensed](LICENSE): free to use, change and share, including commercially. That covers the CLI, the adapters, the adapter contract and everything else in this repo.

Every feature in the CLI when it launches stays free: what's MIT at the launch stays MIT.

Questions and ideas go in [Discussions](https://github.com/failtedesign/hydrometer/discussions), bugs and feature requests in [issues](https://github.com/failtedesign/hydrometer/issues), and security problems in a private report, as [the security policy](SECURITY.md) says.

Contributions are accepted under the same license, with a [Developer Certificate of Origin](https://developercertificate.org/) sign-off on each commit instead of a contributor license agreement. See [CONTRIBUTING.md](CONTRIBUTING.md).

The parsers bundled with the CLI keep their own licenses, copied beside them into `packages/cli/vendor/`: TypeScript under the Apache License 2.0, and Vue's and Angular's compilers under MIT.
