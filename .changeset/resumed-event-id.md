---
"@better-rest/core": patch
---

After a call with a `last-event-id` header, events have that `id` until the server sends another. Before, resuming a stream could lose the ID.
