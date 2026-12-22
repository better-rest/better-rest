---
"@better-rest/core": minor
"@better-rest/server": minor
---

An error status outside 400 to 599, such as `new RouteError("FAILED", { status: 200 })`, is now a type error in `RouteError`, `routeError()` and `.error()`.
