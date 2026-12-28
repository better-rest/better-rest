---
"@better-rest/server": patch
---

The client gets the type of the body when a handler picks the status of one `respond()`, such as `respond(post, { status: isNew ? 201 : 200 })`.
