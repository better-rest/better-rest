---
"@better-rest/core": minor
"@better-rest/server": minor
---

Replaced interceptors with app middleware, and added `.guard()`.

- `createApp({ middleware })` takes app middleware, defined with `defineAppMiddleware()`. It runs around every request, also when no route matches. `next()` can be called once and always returns a response, which is an error response when something failed, so its order no longer decides whether it sees an error. The response's `error` is the `RouteError` it was made from, such as to report it or to send another. The same middleware works on Fetch runtimes and Node.
- `.defineGuard()` and `.defineMiddleware()` on a builder define a guard or middleware to add to several routes, typed by what the builder declares. They replace `.middleware()`. A route must now declare the context that it reads, which was added to the initial context before.
- `.guard()` adds a check that runs before the request's input is read, wherever the schemas are defined. It throws to reject, and can return `{ context }` to add values.
- Guards, middleware and handlers receive a `request` with the method, URL and headers as they were sent. `call()` and tools take one, or only a part of it, such as its headers.
- Removed `interceptor()`, the `onError()` interceptor, `errorResponse()`, `writeErrorResponse()` and the `interceptors` option.
- Removed `.static()`. Use `.handler()`, or on Bun, add a `Response` next to `app.routes`.
