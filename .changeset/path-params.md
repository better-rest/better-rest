---
"@better-rest/server": patch
---

A path param with a malformed percent escape, such as `/posts/50%`, is kept as it is instead of answered with `INTERNAL_SERVER_ERROR`. `createRouteHandlers` lists a route with a static segment before one with a param at that position, also when the routes name earlier params differently, so `/posts/:postId/comments` comes before `/posts/:id/:section`.
