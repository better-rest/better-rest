---
"@rest-rpc/server": minor
---

A tool call's options no longer take `headers`. They replaced headers the model sent, for credentials a route declares in its headers schema, which still asked the model for them. Pass what the MCP request carries, such as its headers, as `context` instead, so the routes' middleware authorizes tool calls as it does HTTP requests and credentials stay out of the tool's arguments.
