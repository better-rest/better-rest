---
"@better-rest/server": minor
---

App middleware can read and change the response's `body`, such as to compress it or add an `etag`. It's now what's sent, after validation: a string of JSON, bytes, a `Blob` or a stream.
