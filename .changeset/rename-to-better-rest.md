---
"@better-rest/core": minor
"@better-rest/server": minor
"@better-rest/tanstack-query": minor
---

rest-rpc is now better-rest. Install `@better-rest/core`, `@better-rest/server` and `@better-rest/tanstack-query` in place of the `@rest-rpc/*` packages, and import from `@better-rest/` instead of `@rest-rpc/`. The API is the same. A contract written to a JSON file needs extracting again, since its routes are now marked `~betterrest`.
