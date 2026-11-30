---
"ui": patch
"api": patch
---

Platform admins get an Organizations page under Platform in the admin dashboard. It lists every non-personal sign-in organization with its member count and the community, site or platform role that uses it, so stray ones (a test org, an org whose community never started) stand out. An unused organization can be deleted from there; the API refuses to delete one that still backs a community, a live site, the platform or a person's own account, and says what to delete first. A lookup by NEAR account, user id, name or email lists every organization a person belongs to, with a remove action per membership. The same actions are API procedures (`getAdminOrganizations`, `getAdminUserOrganizations`, `removeAdminOrganizationMember`, `deleteAdminOrganization`), so operators can run them over MCP. They call the auth plugin's existing admin organization routes.
