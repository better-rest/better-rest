---
"@rest-rpc/core": minor
---

`textCodec` and `binaryCodec` send any body Fetch can send, and async iterables, instead of throwing a `BodySerializationError`. A `Blob`, bytes or a stream can be sent as `text/csv` or `text/html`, and a string or an `ArrayBuffer` as `image/svg+xml` or `application/octet-stream`. The receiving side still gets a string for `text/*` and a `Blob` for other media types, whatever was sent. `textCodec.serialize()` is now typed as returning a `BodyValue` instead of a `string`.
