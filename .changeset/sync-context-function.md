---
"@better-rest/server": patch
---

`createApp` serves a request synchronously when its `context` function returns synchronously, which makes such routes faster.
