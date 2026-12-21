# @better-rest/server

## 0.6.0

### Minor Changes

- 077dbc8: `BAD_REQUEST` (`BadRequest`) replaces `REQUEST_VALIDATION_FAILED` and `MALFORMED_REQUEST_BODY`, and `ROUTE_NOT_FOUND` (`RouteNotFound`) replaces `NOT_FOUND`, so the code says what wasn't found.
- 40c109e: Replace `isDefinedError()` with `isRouteError()`, which takes the codes to match. `isDefinedError(error) && error.code === "POST_NOT_FOUND"` becomes `isRouteError(error, "POST_NOT_FOUND")`. A caught error is `unknown`, so `isRouteError()` narrows its `code` but not its `data`, and there's no form that takes a client to type it. Use `safe()` for typed errors. `RouteError.isDefined` and the `defined` field of MCP tool errors are removed.
- 279f301: `REQUEST_VALIDATION_FAILED` no longer sends its issues, which are now its `cause` as a `RequestValidationIssues`, and has no `data`. `toSentIssues()` keeps only what can be sent, which MCP tools still send. Validation failures of responses and of error `data` have their issues by `body` and `headers` as the `cause` of `INTERNAL_SERVER_ERROR`, instead of `{ location, issues }`.

### Patch Changes

- 1ac549c: `createApp` serves a request synchronously when its `context` function returns synchronously, which makes such routes faster.
- ddaa451: An error whose body can't be encoded as JSON, such as with a bigint in its `data`, is sent as `INTERNAL_SERVER_ERROR` instead of dropping the connection or rejecting.

## 0.5.0

### Minor Changes

- 355b499: On Bun, event streams and other streamed bodies are sent faster, and so are requests to routes with a headers schema. A string sent with the `text/plain` content type now gets the runtime's own header, which includes the charset, also when the response has other headers or cookies. Bun sends an empty string without a content type.
- f565c81: Handlers and middleware no longer receive a `signal`, and `call()` and tool calls no longer take one. A stream's generator still ends when the client disconnects. To abort other work, put the request's signal in the context, as the server-sent events docs show:

```ts
createApp(router, {
	context: (request) => ({ signal: request.signal }),
});
```

### Patch Changes

- f565c81: Responses with headers, cookies or a custom content type, JSON responses on Node, encoded queries and event streams are handled faster. On Bun, the content type of a JSON response with headers now includes the charset, as other JSON responses do.
- f565c81: Requests create fewer objects, which makes most routes faster on Bun.

## 0.4.0

### Minor Changes

- f35e05f: Text responses are faster on Bun. A string sent with only the `text/plain` content type now gets the runtime's own header, which includes the charset, such as `text/plain;charset=utf-8`. The client reads a response without a content type as text.
- f35e05f: `next()` in middleware and server interceptors returns its response directly, instead of a promise, when everything after it is synchronous. Use `await next()` in a `try` instead of `next().catch()`, and `async () => next()` for a callback that must return a promise, such as a database transaction's.

Middleware can call `next()` more than once, such as to retry.

### Patch Changes

- f35e05f: Error responses without headers or cookies are sent faster on Bun. Their content type there now includes the charset, as other JSON responses do.
- f35e05f: Requests are handled faster, mostly on Node: query parsing, matching paths with params, validation, JSON bodies and routes with defined responses.

## 0.3.0

### Minor Changes

- 2a90d12: Removed codecs (`bodyCodecs`, `bodyCodec()`, `serializedBody()`, `BodySerializationError`) and `sseFormat()` with the `sse.format` option. Event data is always JSON. To send another body format, encode it in the handler and set its `content-type` header.

`Blob`, bytes, `URLSearchParams` and `ReadableStream` bodies are now sent as they are by default, instead of as JSON or an event stream. To stream events from a `ReadableStream`, `yield*` it from an async generator.

The client types response bodies, event data and error `data` as the JSON it receives, so a `Date` is now a `string`. `call()` keeps the handler's types.

## 0.2.0

### Patch Changes

- 547778f: A handler of a route with several defined responses can return the `200` body directly instead of `respond()`, as it can on a route with inferred responses. A route whose responses don't include `200` still returns `respond()` with a status.
- caad0eb: Add `"sideEffects": false` to package.json files
