import type { ApiClient } from "@/app";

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
