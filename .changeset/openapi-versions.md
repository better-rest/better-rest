---
"@better-rest/core": minor
"@better-rest/server": minor
---

`createOpenApiDocument()` supports OpenAPI 3.0, 3.1 and 3.2, and other `openapi` versions are a type error. Before, 3.0 and 3.1 documents were invalid without a description on every response, with a stream, and in 3.0 with a defined error.
