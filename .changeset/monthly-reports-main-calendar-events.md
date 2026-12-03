---
"api": patch
---

Monthly reports and the admin Reports page now count events from the main Luma calendar for the community that reports them, as the admin Events list already did. A community whose events come from the main calendar no longer reports 0 events held, and its ended, reported and to-review counts on `/admin/reports` include those events. An event the community owns and the main calendar also lists counts once. Monthly reports saved before this change keep their old event count until they are saved again.
