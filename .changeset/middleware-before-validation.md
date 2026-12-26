---
"@better-rest/core": minor
"@better-rest/server": minor
---

Added `.useBeforeValidation()`, and removed interceptors.

- Middleware added with `.useBeforeValidation()` runs before the request's input is read, wherever the schemas are defined. It has `context`, the route's errors and `next()`, but no input.
- Middleware and handlers receive a `request` with the method, URL and headers as they were sent. `call()` and tools take one.
- `onError` is now an option of `createApp()`. It reports every error, including those of unmatched requests, the `context` function and event streams that fail, and can't change the response.
- Added `.head()` and `.options()`, and wildcard paths such as `/files/*`, whose match is the param `*`. Answer CORS preflights with an `OPTIONS` route.
- Response headers that a route's headers schema leaves out are now sent instead of dropped.
- Removed `interceptor()`, `errorResponse()`, `writeErrorResponse()` and the `interceptors` option.
