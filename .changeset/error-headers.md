---
"@better-rest/core": patch
---

An error without a `headers` schema can be thrown with `headers`, as the docs say. They were already sent, but it was a type error.
