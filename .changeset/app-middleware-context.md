---
"@better-rest/server": minor
---

App middleware receives the app's initial `context`, typed by `DefaultContext`, so it can share values such as a request ID with routes. Await it, since the `context` function can be async.
