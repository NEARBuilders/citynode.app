---
"ui": patch
---

Home now asks anyone signed in without a NEAR account (for example after email or Google/GitHub sign-in) to get one, and links to Sign-in methods, where they can create one from a passkey or link a wallet they already have. The staking page shows the same link under Connect wallet. The auth config sets the email sender so verification and invite emails go out once an email API key is set, and Google/GitHub sign-in turns on locally when a developer sets the client ids in `.env`.
