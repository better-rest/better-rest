---
"@better-rest/core": patch
"@better-rest/server": patch
---

Responses and errors defined with `type<T>()` now skip validation entirely, like request schemas do. This is decided once, when routes compile or the error is defined, instead of each time.
