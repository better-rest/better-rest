---
"@better-rest/tanstack-query": patch
---

TanStack Query 5.80.0 and later are supported, instead of 5.86.0 and later. The result of `queryOptions()` can be passed to `fetchQuery()` in every supported version. Before, it was a type error in older ones.
