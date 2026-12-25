---
"@better-rest/server": patch
---

A handler that returns `respond()` with the same body but different options, such as `respond(post, { status: 201 })` or `respond(post)`, keeps every status in the inferred response type. Only one was kept before.
