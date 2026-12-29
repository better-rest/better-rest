---
"@better-rest/server": minor
---

Added `cors()` in `@better-rest/server/cors`, app middleware that lets pages on other origins call the API: `createApp(router, { middleware: [cors({ origin: "https://app.example.com" })] })`. It takes the usual options: `origin`, `credentials`, `allowMethods`, `allowHeaders`, `exposeHeaders` and `maxAge`.
