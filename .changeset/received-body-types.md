---
"@better-rest/core": patch
"@better-rest/server": patch
---

The client types a response body as what it reads: bytes and streams as a `Blob`, and a body with a literal `content-type` header by that type, such as a `string` for `text/csv` and a `Blob` for `application/xml`.
