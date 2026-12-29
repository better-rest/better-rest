---
"@better-rest/server": patch
---

Responses are sent faster on Bun, which gets back most of the speed of 0.7.0. In apps without app middleware, the content type of JSON responses is `application/json;charset=utf-8` again.
