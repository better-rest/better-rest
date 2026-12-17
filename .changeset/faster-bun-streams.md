---
"@better-rest/server": minor
---

On Bun, event streams and other streamed bodies are sent faster, and so are requests to routes with a headers schema. A string sent with the `text/plain` content type now gets the runtime's own header, which includes the charset, also when the response has other headers or cookies. Bun sends an empty string without a content type.
