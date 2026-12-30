# @better-rest/openapi

## 0.9.0

### Minor Changes

- 9c07b48: `form()` defines a request body sent as a form: `.body(form(z.object({ title: z.string(), cover: z.file() })))`. The client takes the object or `FormData`.

A request body is JSON by default. `multipart/form-data` now needs `form()` or a declared `content-type`.

- efbdc8f: The packages need Node 22 or later, and declare it in `engines`. They are also smaller: the client's bundle by about 0.5 KB gzipped, and the installed JavaScript by its comments, which are still in the type declarations.
- 43ce09f: Query arrays are sent as repeated keys, such as `?tags=news&tags=release`, instead of `tags[]` keys, and need a query schema that implements Standard JSON Schema.

### Patch Changes

- df47b96: With Zod and Valibot, a field that JSON Schema can't describe, such as a `Date` or a file check, no longer leaves its whole schema unconverted. OpenAPI documents and tools describe the other fields, and arrays in the same query are read.

## 0.8.0

### Minor Changes

- 972816a: `generateOpenApiDocument()` from `@better-rest/openapi/infer` generates a document from the file that exports the router, and documents the responses that routes don't define from their TypeScript types. It needs TypeScript 7.1 or later.
- 972816a: `createOpenApiDocument()` and its types moved from `@better-rest/core` and `@better-rest/server` to `@better-rest/openapi`.
