---
"@better-rest/server": patch
---

On Node, requests settle when the client leaves before the body is read. Before, `next()` and `handle()` never settled, so whatever an interceptor released after them, such as a database connection, stayed open.
