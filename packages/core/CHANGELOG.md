# @better-rest/core

## 0.9.0

### Minor Changes

- 9c07b48: `form()` defines a request body sent as a form: `.body(form(z.object({ title: z.string(), cover: z.file() })))`. The client takes the object or `FormData`.

A request body is JSON by default. `multipart/form-data` now needs `form()` or a declared `content-type`.

- efbdc8f: The packages need Node 22 or later, and declare it in `engines`. They are also smaller: the client's bundle by about 0.5 KB gzipped, and the installed JavaScript by its comments, which are still in the type declarations.
- 43ce09f: Query arrays are sent as repeated keys, such as `?tags=news&tags=release`, instead of `tags[]` keys, and need a query schema that implements Standard JSON Schema.

### Patch Changes

- 5e630c4: An error without a `headers` schema can be thrown with `headers`, as the docs say. They were already sent, but it was a type error.
- df47b96: With Zod and Valibot, a field that JSON Schema can't describe, such as a `Date` or a file check, no longer leaves its whole schema unconverted. OpenAPI documents and tools describe the other fields, and arrays in the same query are read.
- b84a33d: The client types a response body as what it reads: bytes and streams as a `Blob`, and a body with a literal `content-type` header by that type, such as a `string` for `text/csv` and a `Blob` for `application/xml`.
- 122b043: After a call with a `last-event-id` header, events have that `id` until the server sends another. Before, resuming a stream could lose the ID.
- d9bd7a7: Responses and errors defined with `type<T>()` now skip validation entirely, like request schemas do.

## 0.8.0

### Minor Changes

- d06ed14: Replaced interceptors with app middleware, and added `.guard()`.

- `createApp({ middleware })` takes app middleware, defined with `defineAppMiddleware()`. It runs around every request, also when no route matches. `next()` can be called once and always returns a response, which is an error response when something failed, so its order no longer decides whether it sees an error. The response's `error` is the `RouteError` it was made from, such as to report it or to send another. The same middleware works on Fetch runtimes and Node.
- `.defineGuard()` and `.defineMiddleware()` on a builder define a guard or middleware to add to several routes, typed by what the builder declares. They replace `.middleware()`. A route must now declare the context that it reads, which was added to the initial context before.
- `.guard()` adds a check that runs before the request's input is read, wherever the schemas are defined. It throws to reject, and can return `{ context }` to add values.
- Guards, middleware and handlers receive a `request` with the method, URL and headers as they were sent. `call()` and tools take one, or only a part of it, such as its headers.
- Removed `interceptor()`, the `onError()` interceptor, `errorResponse()`, `writeErrorResponse()` and the `interceptors` option.
- Removed `.static()`. Use `.handler()`, or on Bun, add a `Response` next to `app.routes`.
- d06ed14: Removed `clientInterceptor()`, `ClientInterceptor` and the client's `interceptors` option. Pass a custom `fetch` instead, which now receives the called route as its third argument.
- 972816a: `createOpenApiDocument()` and its types moved from `@better-rest/core` and `@better-rest/server` to `@better-rest/openapi`.

### Patch Changes

- 6b1dde3: Await any thenable, not only instances of `Promise`.
- 9186b5e: Invalid values, such as a malformed route path, throw a `TypeError`, and statuses outside their range a `RangeError`, instead of a plain `Error`.
- bacb406: General performance improvements.
- 6b1dde3: Named and recursive schemas, such as Zod schemas with an `id`, resolve in OpenAPI documents and tools. In documents, their definitions move to `components.schemas`.
- 6f5b9b2: `respond()` and `.response()` accept statuses from 200 to 599, so a redirect no longer needs a Fetch `Response`. The client still types only `2xx` responses.

## 0.7.0

### Minor Changes

- 7fe1c00: `InferClientError` now includes `Error`, so it matches the error type of `safe()` and TanStack Query. For a tree it returns one union of the errors of all its routes. `InferClientErrors` returns them as a tree of types.
- f3b869b: An error status outside 400 to 599, such as `new RouteError("FAILED", { status: 200 })`, is now a type error in `RouteError`, `routeError()` and `.error()`.
- 9b736c8: Add `noBody()` to define a response without a body: `.response(noBody())`. It replaces `.response()` and `.response({ status })`, and its status defaults to 204 instead of 200, so replace `.response()` with `.response(noBody(), { status: 200 })` to keep the status.

`undefined` now means no body everywhere. The client and `call()` type an inferred body as possibly `undefined` when the handler returns `undefined` only sometimes, such as `posts.find(...)`. A response schema that accepts `undefined`, such as `z.void()` or an `.optional()` one, sends no body instead of failing with a 500. A body on a 204 or 205 response is a type error, and fails on every runtime. `InferClientStreamData` includes the events of a handler that returns a stream only sometimes.

- f3b869b: `createOpenApiDocument()` supports OpenAPI 3.0, 3.1 and 3.2, and other `openapi` versions are a type error. Before, 3.0 and 3.1 documents were invalid without a description on every response, with a stream, and in 3.0 with a defined error.
- 9b736c8: `raw()` takes its description as a response option, like every other response: replace `.response(raw({ description }))` with `.response(raw(), { description })`.
- fa1c1cc: Routing is stricter, so a route matches the same requests on every runtime. `createApp()` and `createCatchAllHandler()` no longer ignore a trailing slash, and a route path that ends with one is a type error. Creating an app or handlers throws when two routes have the same method and path, such as `GET /posts/:id` and `GET /posts/:slug`, or when a path has unsupported syntax, such as `/files/*`, `/posts/:id?` or `/café`.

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
