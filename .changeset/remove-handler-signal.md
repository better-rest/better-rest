---
"@better-rest/server": minor
---

Handlers and middleware no longer receive a `signal`, and `call()` and tool calls no longer take one. A stream's generator still ends when the client disconnects. To abort other work, put the request's signal in the context, as the server-sent events docs show:

```ts
createApp(router, {
	context: (request) => ({ signal: request.signal }),
});
```
