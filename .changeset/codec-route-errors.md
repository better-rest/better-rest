---
"@better-rest/server": patch
---

A `RouteError` a body codec's `deserialize` throws is sent as thrown instead of as `MALFORMED_REQUEST_BODY`, so a codec can answer with its own status, such as `413` for a body over its size limit.
