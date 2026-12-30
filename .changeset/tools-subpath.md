---
"@better-rest/server": minor
---

Moved agent tools to `@better-rest/server/tools`. Import `createToolsFromRoutes()`, `mergeTools()` and their types from there. They no longer import `node:buffer`, so they also run where Node's modules aren't available.
