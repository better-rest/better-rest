---
"@better-rest/server": minor
---

Two routes with the same method and path, such as `GET /posts/:id` and `GET /posts/:slug`, now throw when the app or handlers are created. Before, which one answered depended on the router.
