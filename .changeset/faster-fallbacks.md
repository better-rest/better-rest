---
"@better-rest/core": patch
"@better-rest/server": patch
---

Responses with headers, cookies or a custom content type, JSON responses on Node, encoded queries and event streams are handled faster. On Bun, the content type of a JSON response with headers now includes the charset, as other JSON responses do.
