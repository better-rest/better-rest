---
"@better-rest/server": patch
---

A `__proto__` key in a query is an ordinary key again, as before 0.8.0. A `context` object passed to `createApp()` is now read-only at runtime too, as its type already was.
