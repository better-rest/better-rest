---
"@better-rest/server": minor
---

Exported `Router`, the type of the routes that `createApp()` takes, and `RouterContext`, the initial context that they require, so a function can wrap `createApp()`: `<TRouter extends Router>(router: TRouter, context: RouterContext<TRouter>) => createApp(router, { context })`.
