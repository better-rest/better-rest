---
"@better-rest/server": minor
---

Tools return bodies other than JSON by their content type: text as text, other text types such as CSV as a text resource, and images, audio and other binary bodies as base64 MCP content. Routes that return a raw `Response` become tools too. A tool has an `outputSchema` only when its body is always JSON.
