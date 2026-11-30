---
"api": patch
"ui": patch
---

Saving a monthly report after its deadline now says "This report closed at the end of {month}." instead of "This action could not be completed. Try again.", and the page switches to its read-only closed state instead of leaving the form up. Notes typed since the last save stay on the closed page under "Your unsaved changes" so the leader can copy them. `saveMonthlyReport` marks the refusal with a `REPORT_CLOSED` validation error on `month`, following the staking-pool pattern, so the UI can tell it apart from other bad requests.
