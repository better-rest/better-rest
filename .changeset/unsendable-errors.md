---
"@better-rest/server": patch
---

An error whose status, headers or cookies the runtime rejects, such as a header with a character outside Latin-1, is now sent as `INTERNAL_SERVER_ERROR`. Before, Node closed the connection without a response, and on Fetch the app rejected.
