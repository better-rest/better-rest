---
"@better-rest/server": minor
---

The `request` that guards, middleware and handlers receive has a `signal` that aborts when the client disconnects, on every runtime. It no longer has to be passed through `context`. `call()` takes one in its `request` option.
