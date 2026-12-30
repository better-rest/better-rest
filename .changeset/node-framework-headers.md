---
"@better-rest/server": patch
---

On Node, cookies and a `Vary` header that a framework set are kept when the response has its own. Before, the response's replaced them.
