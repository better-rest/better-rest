---
"@better-rest/core": minor
"@better-rest/server": minor
"@better-rest/openapi": minor
---

Query arrays are sent as repeated keys, such as `?tags=news&tags=release`, instead of `tags[]` keys, and need a query schema that implements Standard JSON Schema.
