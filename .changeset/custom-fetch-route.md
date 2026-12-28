---
"@better-rest/core": minor
---

Removed `clientInterceptor()`, `ClientInterceptor` and the client's `interceptors` option. Pass a custom `fetch` instead, which now receives the called route as its third argument.
