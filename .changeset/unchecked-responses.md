---
"@better-rest/core": patch
"@better-rest/server": patch
---

Responses and errors defined with `type<T>()` now skip validation entirely, like request schemas do.
