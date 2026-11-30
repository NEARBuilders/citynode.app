---
"api": patch
---

An unverified domain binding no longer reserves its hostname. Several tenants can bind the same custom domain, and the one that proves ownership with the DNS TXT record keeps it: the other unverified bindings are deleted, and a tenant that loses its primary domain this way gets its oldest remaining one, verified first, as primary. `bindingPreflight` and `resolveBindingByHostname` only count the binding that holds a hostname, and `verifyCustomDomain` can now answer `CONFLICT`. Platform hostnames and aliases stay with whoever bound them first. Migration 0027 replaces the unique constraint on `domain_bindings.hostname`.
