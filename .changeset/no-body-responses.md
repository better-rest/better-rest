---
"@better-rest/core": minor
"@better-rest/server": minor
---

Add `noBody()` to define a response without a body: `.response(noBody())`. It replaces `.response()` and `.response({ status })`, and its status defaults to 204 instead of 200, so replace `.response()` with `.response(noBody(), { status: 200 })` to keep the status.

`undefined` now means no body everywhere. The client and `call()` type an inferred body as possibly `undefined` when the handler returns `undefined` only sometimes, such as `posts.find(...)`. A response schema that accepts `undefined`, such as `z.void()` or an `.optional()` one, sends no body instead of failing with a 500. A body on a 204 or 205 response is a type error, and fails on every runtime. `InferClientStreamData` includes the events of a handler that returns a stream only sometimes.
