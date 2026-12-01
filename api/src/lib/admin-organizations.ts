import { isCommunityPlaceholderTenant } from "../services/nodes";
import { isPlatformOrganization } from "./platform-stations";

export interface OrganizationCommunityLink {
  nodeId: string;
  slug: string;
  name: string;
}

export interface OrganizationSiteLink {
  id: string;
  accountId: string;
  status: string;
}

export interface OrganizationLink {
  community: OrganizationCommunityLink | null;
  site: OrganizationSiteLink | null;
}

interface AuthOrganization {
  id: string;
  name: string;
  slug: string;
  status?: string;
  createdAt: Date | string;
  memberCount?: number;
  metadata?: Record<string, unknown> | null;
}

export function organizationLinks(
  nodes: ReadonlyArray<{ id: string; orgId: string | null; slug: string; name: string }>,
  tenants: ReadonlyArray<{
    id: string;
    orgId: string | null;
    accountId: string;
    status: string;
    ownerKind: string;
    deletedAt: string | null;
  }>,
): Map<string, OrganizationLink> {
  const links = new Map<string, OrganizationLink>();
  const linkOf = (orgId: string) => {
    const existing = links.get(orgId);
    if (existing) return existing;
    const created: OrganizationLink = { community: null, site: null };
    links.set(orgId, created);
    return created;
  };
  for (const node of nodes) {
    if (!node.orgId) continue;
    const link = linkOf(node.orgId);
    link.community ??= { nodeId: node.id, slug: node.slug, name: node.name };
  }
  const liveFirst = [...tenants].sort(
    (a, b) => Number(Boolean(a.deletedAt)) - Number(Boolean(b.deletedAt)),
  );
  for (const tenant of liveFirst) {
    if (!tenant.orgId) continue;
    if (tenant.status === "pending_deletion" && isCommunityPlaceholderTenant(tenant)) continue;
    const link = linkOf(tenant.orgId);
    link.site ??= { id: tenant.id, accountId: tenant.accountId, status: tenant.status };
  }
  return links;
}

export function isPersonalOrganization(organization: {
  slug: string;
  metadata?: Record<string, unknown> | null;
  members?: ReadonlyArray<{ userId: string }>;
}): boolean {
  if (organization.metadata?.isPersonal === true) return true;
  return organization.members?.some((member) => member.userId === organization.slug) ?? false;
}

export function presentAdminOrganization(
  organization: AuthOrganization,
  link: OrganizationLink | undefined,
  memberCount = organization.memberCount ?? 0,
) {
  return {
    id: organization.id,
    name: organization.name,
    slug: organization.slug,
    status: organization.status ?? "active",
    createdAt: new Date(organization.createdAt).toISOString(),
    memberCount,
    platform: isPlatformOrganization(organization),
    community: link?.community ?? null,
    site: link?.site ?? null,
  };
}

export function organizationDeleteRefusal(
  organization: {
    slug: string;
    metadata?: Record<string, unknown> | null;
    members?: ReadonlyArray<{ userId: string }>;
  },
  link: OrganizationLink | undefined,
): string | null {
  if (isPersonalOrganization(organization)) {
    return "This is a person's own organization. It goes away with their account.";
  }
  if (isPlatformOrganization(organization)) {
    return "This is the platform organization, which runs the platform stations.";
  }
  if (link?.community) {
    return `The ${link.community.name} community still uses this organization. Delete the community first.`;
  }
  if (link?.site?.status === "pending_deletion") {
    return `The site ${link.site.accountId} is pending deletion but can still be restored, so it still uses this organization.`;
  }
  if (link?.site) {
    return `The site ${link.site.accountId} still uses this organization. Delete the site first.`;
  }
  return null;
}

export function mightBeLegacyPersonal(
  organization: { memberCount?: number; metadata?: Record<string, unknown> | null },
  link: OrganizationLink | undefined,
): boolean {
  if (link?.community || link?.site || isPlatformOrganization(organization)) return false;
  return organization.memberCount === 1;
}

export function lookupEmail(query: string): string | null {
  const wanted = query.trim().toLowerCase();
  if (!wanted) return null;
  return wanted.includes("@") ? wanted : nearAccountEmail(wanted);
}

export function nearAccountEmail(accountId: string): string | null {
  if (!accountId.endsWith(".near")) return null;
  const localPart = accountId.slice(0, -".near".length);
  return localPart && !localPart.includes(".") ? `${localPart}@near.email` : null;
}
