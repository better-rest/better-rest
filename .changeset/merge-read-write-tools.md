---
"@better-rest/server": minor
---

`mergeTools()` returns `searchTools`, `callReadTool` and `callWriteTool` instead of `findRoutes` and `callRoute`, so a host can run reads without asking the user. The call tools take `name` and `arguments`. A search that matches nothing lists every tool, and the new `search` option replaces it.
