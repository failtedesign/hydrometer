---
"hydrometer": minor
---

An Angular component class bound to an input, such as `[leadingIcon]="closeIcon"` with `closeIcon = FtngCloseIconComponent`, is counted as a use of that component where it's bound, so Angular's numbers match the other platforms'. The instance has the new `syntax` `"input"` and a `passedTo` naming the element and the input. Any element's input counts, and so does `*ngComponentOutlet`; a ternary counts each class it names. `init` now writes each Angular component's class to the catalog's new optional `classes`, which scans match on; a catalog without classes is matched by naming, marked guessed. Contract `1.10.0` adds `input`, `passedTo` and the entry context's `catalogComponents`.
