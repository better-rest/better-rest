---
"@better-rest/server": patch
---

Guards and middleware that `implement()` adds to a whole contract tree can throw `errors` that every route in it defines. They were typed as `unknown` before.
