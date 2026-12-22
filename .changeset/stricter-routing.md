---
"@better-rest/core": minor
"@better-rest/server": minor
---

Routing is stricter, so a route matches the same requests on every runtime. `createApp()` and `createCatchAllHandler()` no longer ignore a trailing slash, and a route path that ends with one is a type error. Creating an app or handlers throws when two routes have the same method and path, such as `GET /posts/:id` and `GET /posts/:slug`, or when a path has unsupported syntax, such as `/files/*`, `/posts/:id?` or `/café`.
