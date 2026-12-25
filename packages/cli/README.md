# Hydrometer

Hydrometer measures how a design system is used across React, React Native, Vue, Angular and web components: every use of its components, with the file and line and the props passed, the most used components, the design system version each app has installed, and how much of the styling uses its tokens. It reads your repos' files on your machine, and never runs their code or sends them anywhere.

## Install

Node 22 or later.

```bash
npm install -g hydrometer
```

This installs two commands that do the same thing: `hydrometer` and the short form `hydro`. Or run it without installing, with `npx hydrometer`.

Every version is published from [the repo](https://github.com/failtedesign/hydrometer) by its release workflow, with signed provenance: check it with `npm audit signatures`, as [the install guide](https://hydrometer-ds.com/docs/install.html#check-its-provenance) shows.

## Use

```bash
hydrometer init --dir path/to/repo     # writes ds-scanner.config.json and drafts the component catalog
hydrometer scan path/to/repo           # counts every design system component use; results go to scan-results/
hydrometer report scan-results         # writes an HTML report from the results
```

`hydrometer --help` lists every command and option. The guides are at [hydrometer-ds.com/docs](https://hydrometer-ds.com/docs/), starting with [the audit guide](https://hydrometer-ds.com/docs/audit-guide.html).

Questions and ideas go in [Discussions](https://github.com/failtedesign/hydrometer/discussions), bugs in [issues](https://github.com/failtedesign/hydrometer/issues), and security problems in [a private report](https://github.com/failtedesign/hydrometer/security/advisories/new).

## License

MIT.
