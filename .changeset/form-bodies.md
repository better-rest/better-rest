---
"@better-rest/core": minor
"@better-rest/server": minor
"@better-rest/openapi": minor
---

`form()` defines a request body sent as a form: `.body(form(z.object({ title: z.string(), cover: z.file() })))`. The client takes the object or `FormData`.

A request body is JSON by default. `multipart/form-data` now needs `form()` or a declared `content-type`.
