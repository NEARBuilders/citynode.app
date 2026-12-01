import { describe, expect, it } from "vitest";
import { organizationDeleteRefusal, organizationLinks } from "@/lib/admin-organizations";

const tenant = (id: string, status: string, deletedAt: string | null) => ({
  id,
  orgId: "org-1",
  accountId: `${id}.near`,
  status,
  deletedAt,
});

describe("organizationLinks", () => {
  it("counts a site pending deletion, since it can still be restored", () => {
    const links = organizationLinks(
      [],
      [tenant("old", "pending_deletion", "2026-11-01T00:00:00Z")],
    );
    expect(links.get("org-1")?.site).toMatchObject({ id: "old", status: "pending_deletion" });
  });

  it("prefers a live site over one pending deletion", () => {
    const links = organizationLinks(
      [],
      [tenant("old", "pending_deletion", "2026-11-01T00:00:00Z"), tenant("live", "active", null)],
    );
    expect(links.get("org-1")?.site).toMatchObject({ id: "live", status: "active" });
  });
});

describe("organizationDeleteRefusal", () => {
  it("names a site pending deletion as still using the organization", () => {
    const links = organizationLinks(
      [],
      [tenant("old", "pending_deletion", "2026-11-01T00:00:00Z")],
    );
    expect(organizationDeleteRefusal({ slug: "org-1" }, links.get("org-1"))).toContain(
      "pending deletion",
    );
  });
});
