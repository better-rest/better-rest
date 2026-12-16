# @better-rest/server

## 0.3.0

### Minor Changes

- 2a90d12: Removed codecs (`bodyCodecs`, `bodyCodec()`, `serializedBody()`, `BodySerializationError`) and `sseFormat()` with the `sse.format` option. Event data is always JSON. To send another body format, encode it in the handler and set its `content-type` header.

`Blob`, bytes, `URLSearchParams` and `ReadableStream` bodies are now sent as they are by default, instead of as JSON or an event stream. To stream events from a `ReadableStream`, `yield*` it from an async generator.

The client types response bodies, event data and error `data` as the JSON it receives, so a `Date` is now a `string`. `call()` keeps the handler's types.

## 0.2.0

### Patch Changes

- 547778f: A handler of a route with several defined responses can return the `200` body directly instead of `respond()`, as it can on a route with inferred responses. A route whose responses don't include `200` still returns `respond()` with a status.
- caad0eb: Add `"sideEffects": false` to package.json files
