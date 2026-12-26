---
"@better-rest/server": minor
---

Removed `createRouteHandlers()` and `createCatchAllHandler()`. `createApp()` is the only way to serve routes.

- Serve `app.fetch` under a path of its own in a framework that uses Fetch. In one that uses Node's request and response, call the app from `@better-rest/server/node` with them. A request that matches no route gets `ROUTE_NOT_FOUND`.
- Arguments after the request, or after the response on Node, are passed to the `context` function.
- On Node, a body that the framework already parsed, such as with `express.json()`, is read from `request.body`.
