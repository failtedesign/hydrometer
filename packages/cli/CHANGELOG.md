# hydrometer

## 0.8.1

### Patch Changes

- 2f4a324: `init` now drafts React components whose built types are written as `import("react")` types, such as `import("react").ForwardRefExoticComponent<ButtonProps>`, and ones typed `typeof import("./Button").Button`. Before, they were listed under "Check:" as unclear, and a shared prefix such as `Ds` could go unnoticed.

## 0.8.0

### Minor Changes

- 3595842: An Angular component class bound to an input, such as `[leadingIcon]="closeIcon"` with `closeIcon = FtngCloseIconComponent`, is counted as a use of that component where it's bound, so Angular's numbers match the other platforms'. The instance has the new `syntax` `"input"` and a `passedTo` naming the element and the input. Any element's input counts, and so does `*ngComponentOutlet`; a ternary counts each class it names. `init` now writes each Angular component's class to the catalog's new optional `classes`, which scans match on; a catalog without classes is matched by naming, marked guessed. Contract `1.10.0` adds `input`, `passedTo` and the entry context's `catalogComponents`.

## 0.7.0

### Minor Changes

- dd71083: `init` drafts components from every subpath a design system package exports with types, such as `@failte/ds-react/icons`, as well as its main entry. A wildcard subpath, such as `./icons/*`, is read from the files that match it; subpaths set to `null` and subpaths without types, such as stylesheets, are skipped. A subpath whose types file doesn't exist gets a note under "Check:". Each subpath's prefix is found on its own, so `DsButton` and `CloseIcon` both get their canonical names, and a subpath's names that start with the main entry's prefix lose it too. Components made by a factory, such as `export const CloseIcon = createIcon(close)`, are drafted from what the factory returns.

## 0.6.1

### Patch Changes

- 6867939: On Windows, the commands Hydrometer suggests, such as the scan to run after `init` and `config --fix` for a config's suggestions, quote a path the way Command Prompt and PowerShell accept it: in double quotes, and not at all when it needs none. They used single quotes, which Command Prompt doesn't accept, and `config --fix` doubled each backslash.

## 0.6.0

### Minor Changes

- 6d53ba0: Hydrometer is a public package, `hydrometer` on npm, published with provenance from its public repo, `failtedesign/hydrometer`. It needs Node 22 or later. Check a version's provenance with `npm audit signatures`; see the install guide.
