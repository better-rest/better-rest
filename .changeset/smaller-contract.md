---
"@better-rest/core": minor
---

Extracted contracts hold only each route's method and path. The client no longer rejects a 2xx status, an event stream or an error status that the route doesn't define. The `route` of a client interceptor is typed with only `method` and `path` as required.
