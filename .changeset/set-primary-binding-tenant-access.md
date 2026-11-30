---
"api": patch
---

`setPrimaryBinding` now uses the same tenant access check as the other domain routes. A platform admin with no active community, and a community owner, can make a domain primary. Before, it also required the caller to be exactly an `admin` of the active community.
