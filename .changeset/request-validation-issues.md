---
"@better-rest/server": minor
"@better-rest/core": minor
---

`REQUEST_VALIDATION_FAILED` no longer sends its issues, which are now its `cause` as a `RequestValidationIssues`, and has no `data`. `toSentIssues()` keeps only what can be sent, which MCP tools still send. Validation failures of responses and of error `data` have their issues by `body` and `headers` as the `cause` of `INTERNAL_SERVER_ERROR`, instead of `{ location, issues }`.
