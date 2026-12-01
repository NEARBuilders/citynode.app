---
"ui": patch
"api": patch
---

Retire the temporary join-code repair now that every community has an organization and a join code. The admin Repair button and `repairCommunityJoin` are gone, and so is the tenant-to-organization fallback, the background backfill with its cooldown, and the step where a platform admin briefly joined an organization to mint its code. Join codes are no longer minted on read: activating a community refuses to store a node without an organization or a join code, and a community found without one is logged as an error and reported as not joinable. The admin Join column (Has code or Missing) stays as a health signal.
