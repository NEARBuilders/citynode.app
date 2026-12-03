---
"api": patch
"ui": patch
---

Organizers can start a check-in station for main-calendar Luma events attributed to their community. `createEventOnboardingCode` resolves such an event to the community that reports it instead of failing with "Event not found", check-ins at it count as attendance for that event, and the station actions show for these events everywhere events are listed.
