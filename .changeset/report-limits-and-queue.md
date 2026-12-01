---
"ui": patch
"api": patch
---

Content reports are now limited per sender instead of per target: 20 an hour from one network or signed-in account, 3 of them on one target, so one sender can no longer block everyone else from reporting something. Platform admins see every open report, grouped by community or event with a count, longest waiting first, and can load the rest page by page; before, only the newest 200 reports were shown. `getDiscoveryStudio` returns `openReports` in place of `reports`, and two new routes, `listDiscoveryReportQueue` and `listDiscoveryReports`, list them. The Send report and Resolve buttons now submit their forms; before, clicking them did nothing. Migration 0027 adds two nullable sender columns, which hold hashes keyed with `BETTER_AUTH_SECRET` (a random key per process when it is empty) and are cleared by the first report that arrives after they leave the one-hour window.
