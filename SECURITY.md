# Security policy

## Report a vulnerability

Please report security problems privately, not in a public issue or discussion: use [Report a vulnerability](https://github.com/failtedesign/hydrometer/security/advisories/new) on the repo's **Security** tab. Only the maintainers see the report.

Say what you found, which version it affects, and how to reproduce it. A small example repo or config that shows it helps most.

You'll get a reply within 7 days. Once it's confirmed, a fix is released as soon as it's ready, and the advisory is published with it, crediting you if you'd like.

## Supported versions

Fixes go into the latest version only. Update with `npm install -g hydrometer@latest`.

## What counts

Hydrometer reads the repos you point it at, and works offline apart from cloning the git URLs you give `scan`. A security problem is one where that goes further than it should, for example:

- a file in a scanned repo that makes Hydrometer run code, write outside its `--out` folder, or reach the network;
- a report that runs script from the scanned files when it's opened;
- a published version that doesn't match the repo: check its provenance with `npm audit signatures`, as [Install Hydrometer](docs/install.md#check-its-provenance) shows.

Wrong counts and other bugs go in [a bug report](https://github.com/failtedesign/hydrometer/issues/new/choose) instead.
