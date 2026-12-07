---
"@better-rest/core": patch
---

Body serializers are no longer cached by `content-type` header. The cache kept every distinct header for the lifetime of a client or app, so content types built from request data, such as an uploaded file's type or a random multipart boundary, grew memory without bound.
