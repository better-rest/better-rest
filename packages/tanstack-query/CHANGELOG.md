# @better-rest/tanstack-query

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
