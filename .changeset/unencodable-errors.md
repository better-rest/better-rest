---
"@better-rest/server": patch
---

An error whose body can't be encoded as JSON, such as with a bigint in its `data`, is sent as `INTERNAL_SERVER_ERROR` instead of dropping the connection or rejecting.
