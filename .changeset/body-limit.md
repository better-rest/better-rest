---
"@better-rest/server": minor
---

Added `bodyLimit()` in `@better-rest/server/body-limit`, app middleware that refuses request bodies over a size, also chunked ones: `createApp(router, { middleware: [bodyLimit({ maxSize: 1024 * 1024 })] })`.
