---
"@better-rest/server": minor
---

Added `csrf()` in `@better-rest/server/csrf`, app middleware that refuses unsafe requests that browsers send from other origins. It reads `Sec-Fetch-Site` and `Origin`, so it needs no tokens, and follows the rules of `CrossOriginProtection` in Go's standard library: `createApp(router, { middleware: [csrf()] })`. `trustedOrigins` allows other origins.
