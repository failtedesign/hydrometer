---
"hydrometer": patch
---

`init` now drafts React components whose built types are written as `import("react")` types, such as `import("react").ForwardRefExoticComponent<ButtonProps>`, and ones typed `typeof import("./Button").Button`. Before, they were listed under "Check:" as unclear, and a shared prefix such as `Ds` could go unnoticed.
