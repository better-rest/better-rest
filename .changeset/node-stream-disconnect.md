---
"@better-rest/server": patch
---

On Node, `onError` no longer reports a stream that stops with an `AbortError` because the client disconnected. A stream that fails for another reason after the disconnect is reported with its own error instead of an `AggregateError`.
