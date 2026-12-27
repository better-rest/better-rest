---
"@better-rest/server": patch
---

Guards and middleware read `route.meta` typed by the shape from `$meta()`, not as the exact values set before it, since a later `.meta()` can replace them. The handler still sees the exact values.
