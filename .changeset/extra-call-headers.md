---
"@rest-rpc/core": minor
"@rest-rpc/tanstack-query": minor
---

A call's `headers` take headers the route doesn't define, with lowercase names, next to the defined ones, which keep their types. A route without request input takes a request with only `headers`, so `InferClientRequest` infers `{ headers?: ... }` for it instead of `undefined`. With TanStack Query, headers a call sends are part of its query key.
