---
"@rest-rpc/server": patch
---

Requests do less work. A route without a body schema whose schemas, middleware and handler are synchronous responds without creating promises. Request headers are copied for body decoding only when the app has custom body codecs, and queries without encoded characters are parsed without `URLSearchParams`.
