import { describe, expect, it } from "vitest";
import {
  type AdminOrganization,
  filterOrganizations,
  isUnusedOrganization,
  organizationActionErrorMessage,
  parseOrganizationsFilter,
  withoutMemberships,
} from "./-admin-organizations";

function organization(overrides: Partial<AdminOrganization>): AdminOrganization {
  return {
    id: overrides.name ?? "org",
    name: "Org",
    slug: "org",
    status: "active",
    createdAt: "2026-11-01T00:00:00.000Z",
    memberCount: 1,
    platform: false,
    community: null,
    site: null,
    ...overrides,
  };
}

const chicago = organization({
  name: "Chicago",
  slug: "chicago",
  community: { nodeId: "node-1", slug: "chicago", name: "Chicago" },
});
const acme = organization({ name: "Acme", slug: "acme" });
const site = organization({
  name: "Site",
  slug: "site",
  site: { id: "tenant-1", accountId: "site.near", status: "active" },
});
const platform = organization({ name: "Platform", slug: "platform", platform: true });
const malaysia = organization({ name: "Malaysia", slug: "malaysia" });

describe("admin organizations", () => {
  it("counts an organization as unused only when no community, site or platform uses it", () => {
    expect(isUnusedOrganization(acme)).toBe(true);
    expect(isUnusedOrganization(chicago)).toBe(false);
    expect(isUnusedOrganization(site)).toBe(false);
    expect(isUnusedOrganization(platform)).toBe(false);
  });

  it("lists unused organizations first, then by name", () => {
    expect(
      filterOrganizations([chicago, site, malaysia, platform, acme], { name: "" }).map(
        (row) => row.name,
      ),
    ).toEqual(["Acme", "Malaysia", "Chicago", "Platform", "Site"]);
  });

  it("filters by name or slug and by unused", () => {
    const all = [chicago, acme, malaysia, site];
    expect(filterOrganizations(all, { name: "ACM" }).map((row) => row.name)).toEqual(["Acme"]);
    expect(filterOrganizations(all, { name: "", show: "unused" }).map((row) => row.name)).toEqual([
      "Acme",
      "Malaysia",
    ]);
    expect(filterOrganizations(all, { name: "chic", show: "unused" })).toEqual([]);
  });

  it("only accepts the unused filter from the URL", () => {
    expect(parseOrganizationsFilter("unused")).toBe("unused");
    expect(parseOrganizationsFilter("all")).toBeUndefined();
    expect(parseOrganizationsFilter(undefined)).toBeUndefined();
  });
});

describe("organizationActionErrorMessage", () => {
  it("names the only-owner refusal when removing a member", () => {
    expect(organizationActionErrorMessage("remove", { code: "BAD_REQUEST", status: 400 })).toBe(
      "admin.orgs.onlyOwnerError",
    );
  });

  it("names the in-use refusal when deleting an organization", () => {
    expect(organizationActionErrorMessage("delete", { code: "CONFLICT", status: 409 })).toBe(
      "admin.orgs.inUseError",
    );
  });

  it("leaves other errors to the shared messages", () => {
    expect(organizationActionErrorMessage("remove", { code: "CONFLICT" })).toBeNull();
    expect(organizationActionErrorMessage("delete", { code: "BAD_REQUEST" })).toBeNull();
    expect(organizationActionErrorMessage("delete", new Error("boom"))).toBeNull();
  });
});

describe("withoutMemberships", () => {
  const memberships = {
    memberships: [
      { role: "owner", user: { id: "u1" }, organization: { id: "o1" } },
      { role: "member", user: { id: "u1" }, organization: { id: "o2" } },
      { role: "member", user: { id: "u2" }, organization: { id: "o2" } },
    ],
  };

  it("drops one removed membership", () => {
    expect(
      withoutMemberships(memberships, { organizationId: "o2", userId: "u1" })?.memberships.map(
        (entry) => `${entry.organization.id}:${entry.user.id}`,
      ),
    ).toEqual(["o1:u1", "o2:u2"]);
  });

  it("drops every membership of a deleted organization", () => {
    expect(
      withoutMemberships(memberships, { organizationId: "o2" })?.memberships.map(
        (entry) => entry.organization.id,
      ),
    ).toEqual(["o1"]);
  });

  it("leaves an empty cache alone", () => {
    expect(withoutMemberships(undefined, { organizationId: "o1" })).toBeUndefined();
  });
});
