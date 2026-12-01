---
"api": patch
---

A place whose community was removed can be started again. `deleteNode` now moves the community's organization to the handle `archived-<node id>` before it removes the node, so `activateCommunity` can create a fresh organization under the place's slug. The old organization, its members and its archived tenant and reports are kept. If the handle can't be changed, the community is left in place and `deleteNode` fails so it can be retried. Nodes without a place, platform stations, and nodes whose organization also backs another node are removed as before.
