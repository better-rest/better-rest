---
"@better-rest/server": minor
---

Added `router()` to `implement()`, which completes a contract with a handler for each of its routes. A missing route is a type error.

```ts
export const router = implement(contract).router({
	posts: { get: ({ params }) => findPost(params.id) },
});
```

- The routes of an implemented contract moved to `routes`: `implement(contract).posts.get` is now `implement(contract).routes.posts.get`. A contract can now use any key, including `use`, `guard` and `$context`.
- `implement()` takes a contract, not one of its routes. Instead of `implement(contract.posts.get)`, use `implement(contract).routes.posts.get`.
