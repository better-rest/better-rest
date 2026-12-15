---
"@better-rest/core": minor
"@better-rest/server": minor
---

Removed `sseFormat()` and the `sse.format` option of the server and the client. Event data is always JSON. To send other data, return a `Response` with your own event stream.
