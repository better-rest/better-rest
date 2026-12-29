---
"@better-rest/server": patch
---

On Node, cookies that a framework set, such as a session cookie, are kept when the route sets its own. Before, the route's replaced them.
