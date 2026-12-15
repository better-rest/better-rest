---
"@better-rest/core": minor
"@better-rest/server": minor
---

Removed codecs: the `bodyCodecs` option of the server and the client, `bodyCodec()`, `serializedBody()`, the built-in codecs, `BodySerializationError` and their types. To send another format, encode the body in the handler and set its `content-type` header. Sending a value its content type can't carry still throws a `TypeError`.
