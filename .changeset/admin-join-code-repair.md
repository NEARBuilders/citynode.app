---
"ui": patch
"api": patch
---

Platform admins can see and fix communities that members can't join. The admin community list has a Join column (Has code or Missing), and a community without a join code shows a Repair button on its admin page. Repair links an older node to its site's organization when the node has none, mints the standing join code and attaches it, and shows the real reason when it can't (for example, no organization on the node or its site). New admin procedures: `listCommunityJoinCodes` and `repairCommunityJoin`. Automatic join-code repairs now log each failure with the node id and cause, plus how many communities a backfill left without a code.
