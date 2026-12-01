import type { ApiClient } from "@/app";
import type { AppMessageId } from "@/i18n/catalogs";

export type AdminOrganization = Awaited<
  ReturnType<ApiClient["getAdminOrganizations"]>
>["organizations"][number];

export type OrganizationsFilter = "unused";

export function parseOrganizationsFilter(value: unknown): OrganizationsFilter | undefined {
  return value === "unused" ? value : undefined;
}

export function isUnusedOrganization(
  organization: Pick<AdminOrganization, "platform" | "community" | "site">,
): boolean {
  return !organization.platform && !organization.community && !organization.site;
}

export function filterOrganizations(
  organizations: AdminOrganization[],
  { name, show }: { name: string; show?: OrganizationsFilter },
): AdminOrganization[] {
  const wanted = name.trim().toLowerCase();
  return organizations
    .filter((organization) => show !== "unused" || isUnusedOrganization(organization))
    .filter(
      (organization) =>
        !wanted ||
        organization.name.toLowerCase().includes(wanted) ||
        organization.slug.toLowerCase().includes(wanted),
    )
    .sort(
      (a, b) =>
        Number(isUnusedOrganization(b)) - Number(isUnusedOrganization(a)) ||
        a.name.localeCompare(b.name),
    );
}

export type OrganizationActionError = { messageId: AppMessageId } | { text: string };

export function organizationActionError(
  action: "delete" | "remove",
  error: unknown,
): OrganizationActionError | null {
  if (!error || typeof error !== "object") return null;
  const code = Reflect.get(error, "code");
  if (action === "remove" && code === "BAD_REQUEST") {
    return { messageId: "admin.orgs.onlyOwnerError" };
  }
  if (action === "delete" && code === "CONFLICT") {
    const message = Reflect.get(error, "message");
    return typeof message === "string" && message.trim()
      ? { text: message }
      : { messageId: "admin.orgs.inUseError" };
  }
  return null;
}

export function withoutMemberships<
  T extends { memberships: { user: { id: string }; organization: { id: string } }[] },
>(data: T | undefined, removed: { organizationId: string; userId?: string }): T | undefined {
  if (!data) return data;
  return {
    ...data,
    memberships: data.memberships.filter(
      (entry) =>
        entry.organization.id !== removed.organizationId ||
        (removed.userId !== undefined && entry.user.id !== removed.userId),
    ),
  };
}
