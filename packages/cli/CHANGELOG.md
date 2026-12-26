# hydrometer

## 0.7.0

### Minor Changes

- dd71083: `init` drafts components from every subpath a design system package exports with types, such as `@failte/ds-react/icons`, as well as its main entry. A wildcard subpath, such as `./icons/*`, is read from the files that match it; subpaths set to `null` and subpaths without types, such as stylesheets, are skipped. A subpath whose types file doesn't exist gets a note under "Check:". Each subpath's prefix is found on its own, so `DsButton` and `CloseIcon` both get their canonical names, and a subpath's names that start with the main entry's prefix lose it too. Components made by a factory, such as `export const CloseIcon = createIcon(close)`, are drafted from what the factory returns.

## 0.6.1

### Patch Changes

- 6867939: On Windows, the commands Hydrometer suggests, such as the scan to run after `init` and `config --fix` for a config's suggestions, quote a path the way Command Prompt and PowerShell accept it: in double quotes, and not at all when it needs none. They used single quotes, which Command Prompt doesn't accept, and `config --fix` doubled each backslash.

## 0.6.0

### Minor Changes

- 6d53ba0: Hydrometer is a public package, `hydrometer` on npm, published with provenance from its public repo, `failtedesign/hydrometer`. It needs Node 22 or later. Check a version's provenance with `npm audit signatures`; see the install guide.
