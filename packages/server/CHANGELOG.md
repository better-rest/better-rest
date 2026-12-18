# @better-rest/server

## 0.5.1

### Patch Changes

- 1ac549c: `createApp` serves a request synchronously when its `context` function returns synchronously, which makes such routes faster.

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
