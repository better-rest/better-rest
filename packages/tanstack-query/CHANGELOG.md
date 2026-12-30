# @better-rest/tanstack-query

## 0.9.0

### Minor Changes

- efbdc8f: The packages need Node 22 or later, and declare it in `engines`. They are also smaller: the client's bundle by about 0.5 KB gzipped, and the installed JavaScript by its comments, which are still in the type declarations.

### Patch Changes

- 6c4d799: TanStack Query 5.80.0 and later are supported, instead of 5.86.0 and later. The result of `queryOptions()` can be passed to `fetchQuery()` in every supported version. Before, it was a type error in older ones.

## 0.8.0

### Patch Changes

- 6b1dde3: `mutationOptions()` infers the `onMutate` result argument of `onError`, `onSuccess` and `onSettled` instead of typing it `unknown`.

## 0.7.0

No changes in this release.

## 0.6.0

No changes in this release.

## 0.5.0

No changes in this release.

## 0.4.0

No changes in this release.

## 0.3.0

No changes in this release.

## 0.2.0

### Minor Changes

- 522d2b7: Removed `streamedQueryOptions()` and `streamedQueryKey()`. They wrapped TanStack Query's experimental `streamedQuery`, which you can use directly with a route's response body.

### Patch Changes

- caad0eb: Add `"sideEffects": false` to package.json files
