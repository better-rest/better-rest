---
"@better-rest/server": patch
---

Simplify the request pipeline. Routes with a body schema now always respond asynchronously, also when a framework passes a parsed body. On Bun, an async iterable returned for a defined response body is sent as a stream, as on Node. A request for `//` no longer matches the `/` route, and `createRouteHandlers()` may list routes that never match the same request in a different order.
