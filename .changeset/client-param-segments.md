---
"@better-rest/core": patch
---

The client throws a `TypeError` for a path param that is `""`, `"."` or `".."` instead of sending it. The URL drops or resolves such a segment, so the request reached another route, such as `/posts/..` reaching `/`.
