# @better-rest/server

## 0.2.0

### Patch Changes

- 547778f: A handler of a route with several defined responses can return the `200` body directly instead of `respond()`, as it can on a route with inferred responses. A route whose responses don't include `200` still returns `respond()` with a status.
- caad0eb: Add `"sideEffects": false` to package.json files
