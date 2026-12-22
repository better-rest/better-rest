---
"@better-rest/server": patch
---

An empty `text/plain` body served on Bun arrives as `""` instead of `undefined`, as on other runtimes.
