---
"api": patch
---

A place can be started even when another organization already uses its handle. Starting a community still asks for an organization with the place's slug as its handle; when that handle is taken by an unrelated organization (for example someone's own org called "Lagos"), `activateCommunity` now tries `<place>-community` and then `<place>-` with a short random suffix instead of failing with "This community's name is already used by another community" every time. The community's link still comes from the place, so it stays `/n/<place>`. A conflict caused by a second start of the same place still returns the community that won.
