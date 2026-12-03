---
"api": patch
"ui": patch
---

A Luma calendar now stays with the community that connected it. The import dialog no longer lists calendars connected to another community, and `importDiscoveryLuma` refuses them with `CONFLICT`, which the dialog explains. Nodes in the same community can still share a calendar, and a community can keep refreshing a calendar it is already connected to.
