---
"@rest-rpc/server": minor
---

`call()` takes one input: the request, with the route's initial `context` and a `signal` next to it, instead of an options argument after the request. A route that requires context and has no input takes `call(route, { context })` instead of `call(route, undefined, { context })`, and leaving the context out is a missing `context` property instead of a missing argument. `CallOptions` is replaced by `CallInput`.
