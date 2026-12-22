---
"@better-rest/server": patch
---

The server no longer runs `type<T>()` schemas without a function, so typing a request, response or stream event with one has no validation cost.
