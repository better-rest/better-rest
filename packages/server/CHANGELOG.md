# @better-rest/server

## 0.8.0

### Minor Changes

- b9c5b8a: `mergeTools()` returns `searchTools`, `callReadTool` and `callWriteTool` instead of `findRoutes` and `callRoute`, so a host can run reads without asking the user. The call tools take `name` and `arguments`. A search that matches nothing lists every tool, and the new `search` option replaces it.

### Patch Changes

- 6b1dde3: Await any thenable, not only instances of `Promise`.
- 6b1dde3: On Bun, a stream whose cleanup fails after the client disconnected no longer causes an unhandled rejection.
- c9d5fcd: Errors thrown by synchronous handlers are sent faster in apps without interceptors.
- bacb406: General performance improvements.
- 6b1dde3: On Node, `onError` no longer reports a stream that stops with an `AbortError` because the client disconnected. A stream that fails for another reason after the disconnect is reported with its own error instead of an `AggregateError`.
- 6b1dde3: Named and recursive schemas, such as Zod schemas with an `id`, resolve in OpenAPI documents and tools. In documents, their definitions move to `components.schemas`.
- 6b1dde3: A handler that returns `respond()` with the same body but different options, such as `respond(post, { status: 201 })` or `respond(post)`, keeps every status in the inferred response type. Only one was kept before.
- 6b1dde3: An inferred response header that only some responses of a status send is typed as possibly `undefined` instead of always present.

## 0.7.0

### Minor Changes

- 7fe1c00: `InferClientError` now includes `Error`, so it matches the error type of `safe()` and TanStack Query. For a tree it returns one union of the errors of all its routes. `InferClientErrors` returns them as a tree of types.
- f3b869b: An error status outside 400 to 599, such as `new RouteError("FAILED", { status: 200 })`, is now a type error in `RouteError`, `routeError()` and `.error()`.
- 9b736c8: Add `noBody()` to define a response without a body: `.response(noBody())`. It replaces `.response()` and `.response({ status })`, and its status defaults to 204 instead of 200, so replace `.response()` with `.response(noBody(), { status: 200 })` to keep the status.

`undefined` now means no body everywhere. The client and `call()` type an inferred body as possibly `undefined` when the handler returns `undefined` only sometimes, such as `posts.find(...)`. A response schema that accepts `undefined`, such as `z.void()` or an `.optional()` one, sends no body instead of failing with a 500. A body on a 204 or 205 response is a type error, and fails on every runtime. `InferClientStreamData` includes the events of a handler that returns a stream only sometimes.

- f3b869b: `createOpenApiDocument()` supports OpenAPI 3.0, 3.1 and 3.2, and other `openapi` versions are a type error. Before, 3.0 and 3.1 documents were invalid without a description on every response, with a stream, and in 3.0 with a defined error.
- 9b736c8: `raw()` takes its description as a response option, like every other response: replace `.response(raw({ description }))` with `.response(raw(), { description })`.
- fa1c1cc: Routing is stricter, so a route matches the same requests on every runtime. `createApp()` and `createCatchAllHandler()` no longer ignore a trailing slash, and a route path that ends with one is a type error. Creating an app or handlers throws when two routes have the same method and path, such as `GET /posts/:id` and `GET /posts/:slug`, or when a path has unsupported syntax, such as `/files/*`, `/posts/:id?` or `/café`.
- a876036: Tools return bodies other than JSON by their content type: text as text, other text types such as CSV as a text resource, and images, audio and other binary bodies as base64 MCP content. Routes that return a raw `Response` become tools too. A tool has an `outputSchema` only when its body is always JSON.

### Patch Changes

- f3b869b: On Node, requests settle when the client leaves before the body is read, or while a `ReadableStream` body waits for its next chunk, which is now cancelled. Before, `next()` and `handle()` never settled, so whatever an interceptor released after them, such as a database connection, stayed open.
- f3b869b: An empty `text/plain` body served on Bun arrives as `""` instead of `undefined`, as on other runtimes.
- 3e629cc: Simplify the request pipeline. Routes with a body schema now always respond asynchronously, also when a framework passes a parsed body. On Bun, an async iterable returned for a defined response body is sent as a stream, as on Node. On Bun, JSON error responses have the content type `application/json` without `;charset=utf-8`, as on Node. A request for `//` no longer matches the `/` route, and `createRouteHandlers()` may list routes that never match the same request in a different order.
- 4d9e320: The server no longer runs `type<T>()` schemas without a function, so typing a request, response or stream event with one has no validation cost.
- f3b869b: An error whose status, headers or cookies the runtime rejects, such as a header with a character outside Latin-1, is now sent as `INTERNAL_SERVER_ERROR`. Before, Node closed the connection without a response, and on Fetch the app rejected.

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
