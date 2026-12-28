# @better-rest/openapi

## 0.8.0

### Minor Changes

- 972816a: `generateOpenApiDocument()` from `@better-rest/openapi/infer` generates a document from the file that exports the router, and documents the responses that routes don't define from their TypeScript types. It needs TypeScript 7.1 or later.
- 972816a: `createOpenApiDocument()` and its types moved from `@better-rest/core` and `@better-rest/server` to `@better-rest/openapi`.
