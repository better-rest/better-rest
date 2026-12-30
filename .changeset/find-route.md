---
"@better-rest/server": minor
---

App middleware receives `findRoute()`, which finds the route for another method or URL. Use it to answer `405` with an `allow` header, or to read the `meta` of the route that a CORS preflight asks about.
