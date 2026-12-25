---
"hydrometer": patch
---

On Windows, the commands Hydrometer suggests, such as the scan to run after `init` and `config --fix` for a config's suggestions, quote a path the way Command Prompt and PowerShell accept it: in double quotes, and not at all when it needs none. They used single quotes, which Command Prompt doesn't accept, and `config --fix` doubled each backslash.
