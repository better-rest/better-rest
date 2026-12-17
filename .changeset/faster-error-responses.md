---
"@better-rest/server": patch
---

Error responses without headers or cookies are sent faster on Bun. Their content type there now includes the charset, as other JSON responses do.
