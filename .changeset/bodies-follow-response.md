---
"@better-rest/core": minor
"@better-rest/server": minor
---

`Blob`, bytes, `URLSearchParams` and `ReadableStream` bodies are sent as they are when no `content-type` is declared, as `new Response()` sends them, instead of as JSON or an event stream. A `Blob` is sent with its own type, and other binary bodies as `application/octet-stream`. To stream events from a `ReadableStream`, `yield*` it from an async generator. Plain data is still JSON, strings included.
