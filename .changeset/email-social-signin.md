---
"ui": patch
---

Home now asks anyone signed in without a linked NEAR account (for example after email or Google/GitHub sign-in) to get one, and links to Sign-in methods, where they can add a passkey to create one or link a wallet they already have. The Home identity card shows only a linked NEAR account, not a wallet that happens to be connected in the browser. The staking page shows the same link under Connect wallet. The auth config sets the email sender so verification and invite emails go out once an email API key is set, and Google/GitHub sign-in turns on locally when a developer sets the client ids in `.env`.
