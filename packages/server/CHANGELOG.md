# @better-rest/server

## 0.9.0

### Minor Changes

- f9c2283: App middleware receives the app's initial `context`, typed by `DefaultContext`, so it can share values such as a request ID with routes. Await it, since the `context` function can be async.
- 4a98f74: Added `bodyLimit()` in `@better-rest/server/body-limit`, app middleware that refuses request bodies over a size, also chunked ones: `createApp(router, { middleware: [bodyLimit({ maxSize: 1024 * 1024 })] })`.
- 4a98f74: Added `cors()` in `@better-rest/server/cors`, app middleware that lets pages on other origins call the API: `createApp(router, { middleware: [cors({ origin: "https://app.example.com" })] })`. It takes the usual options: `origin`, `credentials`, `allowMethods`, `allowHeaders`, `exposeHeaders` and `maxAge`.
- 4a98f74: Added `csrf()` in `@better-rest/server/csrf`, app middleware that refuses unsafe requests that browsers send from other origins. It reads `Sec-Fetch-Site` and `Origin`, so it needs no tokens, and follows the rules of `CrossOriginProtection` in Go's standard library: `createApp(router, { middleware: [csrf()] })`. `trustedOrigins` allows other origins.
- e2293b6: App middleware receives `findRoute()`, which finds the route for another method or URL. Use it to answer `405` with an `allow` header, or to read the `meta` of the route that a CORS preflight asks about.
- 9c07b48: `form()` defines a request body sent as a form: `.body(form(z.object({ title: z.string(), cover: z.file() })))`. The client takes the object or `FormData`.

A request body is JSON by default. `multipart/form-data` now needs `form()` or a declared `content-type`.

- efbdc8f: The packages need Node 22 or later, and declare it in `engines`. They are also smaller: the client's bundle by about 0.5 KB gzipped, and the installed JavaScript by its comments, which are still in the type declarations.
- db6b34b: Removed the `NodeAppContext` type from `@better-rest/server/node`. Use the `context` field of `CreateNodeAppOptions` instead.
- 43ce09f: Query arrays are sent as repeated keys, such as `?tags=news&tags=release`, instead of `tags[]` keys, and need a query schema that implements Standard JSON Schema.
- d728fee: App middleware can read and change the response's `body`, such as to compress it or add an `etag`. It's now what's sent, after validation: a string of JSON, bytes, a `Blob` or a stream.
- 4a98f74: The `request` that app middleware, guards and handlers receive has the body, with the same `body`, `text()`, `json()`, `arrayBuffer()`, `blob()` and `formData()` as a Fetch `Request`. The route can still read a body that middleware or a guard read.
- d720be6: The `request` that guards, middleware and handlers receive has a `signal` that aborts when the client disconnects, on every runtime. It no longer has to be passed through `context`. `call()` takes one in its `request` option.
- 81c5dc1: Exported `Router`, the type of the routes that `createApp()` takes, and `RouterContext`, the initial context that they require, so a function can wrap `createApp()`: `<TRouter extends Router>(router: TRouter, context: RouterContext<TRouter>) => createApp(router, { context })`.
- 9c8f19e: Moved agent tools to `@better-rest/server/tools`. Import `createToolsFromRoutes()`, `mergeTools()` and their types from there. They no longer import `node:buffer`, so they also run where Node's modules aren't available.

### Patch Changes

- 8e73c5f: Responses are sent faster on Bun, which gets back most of the speed of 0.7.0. In apps without app middleware, the content type of JSON responses is `application/json;charset=utf-8` again.
- 9c50cce: Guards and middleware receive the `headers` passed to `call()` in the `request`, as over HTTP: `call(route, { headers: { authorization } })`. Before, only the handler's validated `headers` had them. They replace headers with the same name in the `request` option, so don't pass untrusted input as `headers`.
- db6b34b: On Node, cookies and a `Vary` header that a framework set are kept when the response has its own. Before, the response's replaced them.
- a265fd6: What a guard adds to the context on some paths only is optional in the handler, such as `User | undefined`. Reading it was a type error.
- df47b96: With Zod and Valibot, a field that JSON Schema can't describe, such as a `Date` or a file check, no longer leaves its whole schema unconverted. OpenAPI documents and tools describe the other fields, and arrays in the same query are read.
- b84a33d: The client types a response body as what it reads: bytes and streams as a `Blob`, and a body with a literal `content-type` header by that type, such as a `string` for `text/csv` and a `Blob` for `application/xml`.
- 10b2c32: A `__proto__` key in a query is an ordinary key again, as before 0.8.0. A `context` object passed to `createApp()` is now read-only at runtime too, as its type already was.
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
- d06ed14: Removed `createRouteHandlers()` and `createCatchAllHandler()`. `createApp()` is the only way to serve routes.

- Serve `app.fetch` under a path of its own in a framework that uses Fetch. In one that uses Node's request and response, call the app from `@better-rest/server/node` with them. A request that matches no route gets `ROUTE_NOT_FOUND`.
- Arguments after the request, or after the response on Node, are passed to the `context` function.
- On Node, a body that the framework already parsed, such as with `express.json()`, is read from `request.body`.
- c8d2aa4: Added `router()` to `implement()`, which completes a contract with a handler for each of its routes. A missing route is a type error.

```ts
export const router = implement(contract).router({
	posts: { get: ({ params }) => findPost(params.id) },
});
```

- The routes of an implemented contract moved to `routes`: `implement(contract).posts.get` is now `implement(contract).routes.posts.get`. A contract can now use any key, including `use`, `guard` and `$context`.
- `implement()` takes a contract, not one of its routes. Instead of `implement(contract.posts.get)`, use `implement(contract).routes.posts.get`.
- b9c5b8a: `mergeTools()` returns `searchTools`, `callReadTool` and `callWriteTool` instead of `findRoutes` and `callRoute`, so a host can run reads without asking the user. The call tools take `name` and `arguments`. A search that matches nothing lists every tool, and the new `search` option replaces it.
- 972816a: `createOpenApiDocument()` and its types moved from `@better-rest/core` and `@better-rest/server` to `@better-rest/openapi`.

### Patch Changes

- 6b1dde3: Await any thenable, not only instances of `Promise`.
- 6b1dde3: On Bun, a stream whose cleanup fails after the client disconnected no longer causes an unhandled rejection.
- d06ed14: Guards and middleware that `implement()` adds to a whole contract tree can throw `errors` that every route in it defines. They were typed as `unknown` before.
- 9186b5e: Invalid values, such as a malformed route path, throw a `TypeError`, and statuses outside their range a `RangeError`, instead of a plain `Error`.
- c9d5fcd: Errors thrown by synchronous handlers are sent faster in routes without middleware.
- bacb406: General performance improvements.
- d06ed14: Guards and middleware read `route.meta` typed by the shape from `$meta()`, not as the exact values set before it, since a later `.meta()` can replace them. The handler still sees the exact values.
- 6b1dde3: Named and recursive schemas, such as Zod schemas with an `id`, resolve in OpenAPI documents and tools. In documents, their definitions move to `components.schemas`.
- 6f5b9b2: `respond()` and `.response()` accept statuses from 200 to 599, so a redirect no longer needs a Fetch `Response`. The client still types only `2xx` responses.
- 6b1dde3: A handler that returns `respond()` with the same body but different options, such as `respond(post, { status: 201 })` or `respond(post)`, keeps every status in the inferred response type. Only one was kept before.
- 972816a: The client gets the type of the body when a handler picks the status of one `respond()`, such as `respond(post, { status: isNew ? 201 : 200 })`.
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
