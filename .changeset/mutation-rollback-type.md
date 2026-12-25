---
"@better-rest/tanstack-query": patch
---

`mutationOptions()` infers the `onMutate` result argument of `onError`, `onSuccess` and `onSettled` instead of typing it `unknown`.
