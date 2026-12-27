---
"hydrometer": patch
---

Paths that Hydrometer shows on Windows now use backslashes throughout, such as `samples-results\reports\2026-12-27T021852Z.html` from `report`, the config path in a report's Repo table and in the `config --fix` command that `scan` and `init` suggest, and the tokens files that token coverage warnings name. Before, the folder you typed and the file names inside it were joined with `/`. Elsewhere, paths look as before, apart from `report` run from inside the reports folder, which now prints the file names without `./`. ([#18](https://github.com/failtedesign/hydrometer/issues/18))

When an Angular entry has design system packages and there's no `ds-components.json` at all, `scan` now says so, and to install the design system packages before drafting it with `init --catalog-only`. Before, it warned that the file had no Angular names, as if it existed. ([#19](https://github.com/failtedesign/hydrometer/issues/19))
