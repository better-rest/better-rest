---
"@better-rest/server": patch
---

What a guard adds to the context on some paths only is optional in the handler, such as `User | undefined`. Reading it was a type error.
