---
"@better-rest/server": minor
---

A route path with unsupported syntax, such as `/files/*`, `/posts/:id?` or `/café`, now throws when the app or handlers are created. A segment is a `:name` param, or ASCII letters, digits and `-._~@:`.
