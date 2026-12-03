---
"@rest-rpc/core": minor
---

A route call's second argument takes only Fetch options. The `additionalHeaders` option is removed, and `FetchOptions` is `RequestInit` without `method`, `body` and `headers`.
