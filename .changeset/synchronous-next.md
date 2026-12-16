---
"@better-rest/server": minor
---

`next()` in middleware and server interceptors returns its response directly, instead of a promise, when everything after it is synchronous. Use `await next()` in a `try` instead of `next().catch()`, and `async () => next()` for a callback that must return a promise, such as a database transaction's.

Middleware can call `next()` more than once, such as to retry.
