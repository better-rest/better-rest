---
"@better-rest/server": patch
---

Guards and middleware receive the `headers` passed to `call()` in the `request`, as over HTTP: `call(route, { headers: { authorization } })`. Before, only the handler's validated `headers` had them. They replace headers with the same name in the `request` option, so don't pass untrusted input as `headers`.
