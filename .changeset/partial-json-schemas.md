---
"@better-rest/core": patch
"@better-rest/server": patch
"@better-rest/openapi": patch
---

With Zod and Valibot, a field that JSON Schema can't describe, such as a `Date` or a file check, no longer leaves its whole schema unconverted. OpenAPI documents and tools describe the other fields, and arrays in the same query are read.
