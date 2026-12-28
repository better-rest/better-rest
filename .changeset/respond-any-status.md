---
"@better-rest/core": patch
"@better-rest/server": patch
---

`respond()` and `.response()` accept statuses from 200 to 599, so a redirect no longer needs a Fetch `Response`. The client still types only `2xx` responses.
