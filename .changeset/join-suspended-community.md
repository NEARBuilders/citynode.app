---
"api": patch
---

A suspended or deleting community no longer takes new members through an old `/join?place=` link. `joinCommunity` now applies the same rule as `getCommunityJoinState` (no tenant, or an active one) before it touches the join code, and refuses with `CONFLICT` "This community isn't taking new members right now", which the join page shows as "You can't join this community right now".
