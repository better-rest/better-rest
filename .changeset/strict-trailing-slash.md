---
"@better-rest/server": minor
---

`createApp()` and `createCatchAllHandler()` no longer ignore a trailing slash, so `/posts/` doesn't match the route `/posts`. Before, middleware that a framework runs for exactly `/posts` could be skipped by requesting `/posts/`.
