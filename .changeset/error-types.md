---
"@better-rest/core": patch
"@better-rest/server": patch
---

Invalid values, such as a malformed route path, throw a `TypeError`, and statuses outside their range a `RangeError`, instead of a plain `Error`.
