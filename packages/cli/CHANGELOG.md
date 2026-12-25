# hydrometer

## 0.6.1

### Patch Changes

- 6867939: On Windows, the commands Hydrometer suggests, such as the scan to run after `init` and `config --fix` for a config's suggestions, quote a path the way Command Prompt and PowerShell accept it: in double quotes, and not at all when it needs none. They used single quotes, which Command Prompt doesn't accept, and `config --fix` doubled each backslash.

## 0.6.0

### Minor Changes

- 6d53ba0: Hydrometer is a public package, `hydrometer` on npm, published with provenance from its public repo, `failtedesign/hydrometer`. It needs Node 22 or later. Check a version's provenance with `npm audit signatures`; see the install guide.
