---
"@better-rest/server": minor
---

Added `router()` to `implement()`, which takes a handler for each route of a contract. A missing route is a type error.

```ts
export const router = implement(contract).router({
	posts: { get: ({ params }) => findPost(params.id) },
});
```

The routes of an implemented contract tree moved to `routes`: `implement(contract).posts.get` is now `implement(contract).routes.posts.get`. A contract can now use any key, including `use`, `guard` and `$context`.
