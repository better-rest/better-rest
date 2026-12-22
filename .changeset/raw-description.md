---
"@better-rest/core": minor
"@better-rest/server": minor
---

`raw()` takes its description as a response option, like every other response: replace `.response(raw({ description }))` with `.response(raw(), { description })`.
