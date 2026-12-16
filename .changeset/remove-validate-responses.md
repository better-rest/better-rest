---
"@better-rest/core": minor
---

Remove the `validateResponses` client option. Validate response bodies with an interceptor instead, as the fetch client docs show. Response and error headers are now typed as the strings the client receives.
