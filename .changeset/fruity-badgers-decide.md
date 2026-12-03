---
"@rest-rpc/core": patch
"@rest-rpc/server": patch
---

Builder methods that a route's state rules out are no longer hidden from the type. Calling one is a type error that names the reason, such as .body() on a GET route, a second method, .prefix() after the method, .meta() without $meta(), or .static() on a route that reads the request or runs middleware. Methods after .handler() are still unavailable.
