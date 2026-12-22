---
"@better-rest/core": minor
"@better-rest/server": minor
---

A route path that ends with a slash, such as `route.get("/posts/")`, is now a type error, as it already was for `.prefix()`. The root path `/` is still allowed.
