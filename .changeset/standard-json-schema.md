---
"@rest-rpc/core": patch
"@rest-rpc/server": patch
---

Schemas that implement Standard JSON Schema, such as Zod 4.2+ and ArkType schemas, convert to JSON Schema without a `schemaConverter` in `createOpenApiDocument()` and `createToolsFromRoutes()`. A converter is only needed for other libraries, and a schema it returns `undefined` for falls back to its library's conversion instead of `{}`. When a query schema implements Standard JSON Schema, a key whose property is an array is received as an array without `[]` too, so `?tags=news&tags=release` and `?tags=news` work, and OpenAPI documents those keys as repeated `tags` keys instead of `tags[]`.
