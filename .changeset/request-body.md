---
"@better-rest/server": minor
---

The `request` that app middleware, guards and handlers receive has the body, with the same `body`, `text()`, `json()`, `arrayBuffer()`, `blob()` and `formData()` as a Fetch `Request`. The route can still read a body that middleware or a guard read.
