---
"@better-rest/core": minor
"@better-rest/server": minor
---

`InferClientError` now includes `Error`, so it matches the error type of `safe()` and TanStack Query. For a tree it returns one union of the errors of all its routes. `InferClientErrors` returns them as a tree of types.
