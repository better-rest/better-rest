---
"@rest-rpc/server": patch
---

The functions in `createApp()`'s `routes` and the `handle` of route handlers return the response directly when the route has nothing to wait for, so their return types are `Response | Promise<Response>`, and `void | Promise<void>` for Node route handlers. `app.fetch` still returns a promise. Code that chains `.then()` or `.catch()` on their result should `await` it instead.
