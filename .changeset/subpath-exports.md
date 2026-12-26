---
"hydrometer": minor
---

`init` drafts components from every subpath a design system package exports with types, such as `@failte/ds-react/icons`, as well as its main entry. A wildcard subpath, such as `./icons/*`, is read from the files that match it; subpaths set to `null` and subpaths without types, such as stylesheets, are skipped. A subpath whose types file doesn't exist gets a note under "Check:". Each subpath's prefix is found on its own, so `DsButton` and `CloseIcon` both get their canonical names, and a subpath's names that start with the main entry's prefix lose it too. Components made by a factory, such as `export const CloseIcon = createIcon(close)`, are drafted from what the factory returns.
