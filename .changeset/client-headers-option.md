---
"@rest-rpc/core": minor
---

`createClient()`'s `globalHeaders` option is renamed to `headers`. It works as before: each header is a value, a promise of one, or a function called for each request, and route headers it always sets are optional at call sites.
