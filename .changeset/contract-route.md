---
"@better-rest/core": minor
---

Renamed `route` to `contractRoute`, so it isn't mistaken for the `route` of `@better-rest/server`, which has handlers.

```ts
import { contractRoute } from "@better-rest/core";
```
