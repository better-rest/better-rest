---
"@rest-rpc/core": minor
"@rest-rpc/tanstack-query": minor
---

A route call takes one argument: its fetch options are passed as `fetchOptions` next to the request, as with `createClient()` and TanStack Query options, instead of as a second argument. A route without input takes `client.health({ fetchOptions: { cache: "no-store" } })` instead of `client.health(undefined, { cache: "no-store" })`. `InferClientRequest` and TanStack Query's `request` and mutation variables don't include `fetchOptions`, so they stay out of query keys. A util's `fetch()` takes the same one argument as the call.
