# @better-rest/core

## 0.6.0

### Minor Changes

- 40c109e: Replace `isDefinedError()` with `isRouteError()`, which takes the codes to match. `isDefinedError(error) && error.code === "POST_NOT_FOUND"` becomes `isRouteError(error, "POST_NOT_FOUND")`. A caught error is `unknown`, so `isRouteError()` narrows its `code` but not its `data`, and there's no form that takes a client to type it. Use `safe()` for typed errors. `RouteError.isDefined` and the `defined` field of MCP tool errors are removed.
- 279f301: `REQUEST_VALIDATION_FAILED` no longer sends its issues, which are now its `cause` as a `RequestValidationIssues`, and has no `data`. `toSentIssues()` keeps only what can be sent, which MCP tools still send. Validation failures of responses and of error `data` have their issues by `body` and `headers` as the `cause` of `INTERNAL_SERVER_ERROR`, instead of `{ location, issues }`.
- 40c109e: Extracted contracts hold only each route's method and path. The client no longer rejects a 2xx status, an event stream or an error status that the route doesn't define. The `route` of a client interceptor is typed with only `method` and `path` as required.

## 0.5.0

### Patch Changes

- f565c81: Responses with headers, cookies or a custom content type, JSON responses on Node, encoded queries and event streams are handled faster. On Bun, the content type of a JSON response with headers now includes the charset, as other JSON responses do.

## 0.4.0

### Minor Changes

- f35e05f: Text responses are faster on Bun. A string sent with only the `text/plain` content type now gets the runtime's own header, which includes the charset, such as `text/plain;charset=utf-8`. The client reads a response without a content type as text.
- 4fbdec4: Remove the `validateResponses` client option. Validate response bodies with an interceptor instead, as the fetch client docs show. Response and error headers are now typed as the strings the client receives.

### Patch Changes

- f35e05f: Requests are handled faster, mostly on Node: query parsing, matching paths with params, validation, JSON bodies and routes with defined responses.

## 0.3.0

### Minor Changes

- 2a90d12: Removed codecs (`bodyCodecs`, `bodyCodec()`, `serializedBody()`, `BodySerializationError`) and `sseFormat()` with the `sse.format` option. Event data is always JSON. To send another body format, encode it in the handler and set its `content-type` header.

`Blob`, bytes, `URLSearchParams` and `ReadableStream` bodies are now sent as they are by default, instead of as JSON or an event stream. To stream events from a `ReadableStream`, `yield*` it from an async generator.

The client types response bodies, event data and error `data` as the JSON it receives, so a `Date` is now a `string`. `call()` keeps the handler's types.

### Patch Changes

- 77e6f92: Errors defined with a 4xx status have no stack trace, which makes them faster to create.

## 0.2.0

### Patch Changes

- caad0eb: Add `"sideEffects": false` to package.json files
