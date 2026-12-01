import { ORPCError } from "@orpc/server";
import { Effect } from "effect";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import {
  activateTestNode,
  authedContext,
  daoContext,
  getPluginClient,
  orgContext,
  teardown,
} from "../setup";

vi.mock("@/services/dao", () => ({
  verifyDaoMembership: vi.fn(() =>
    Effect.succeed({ isSputnikContract: true, isMember: true, policy: { roles: [] } }),
  ),
  parsePolicyGroupMembers: vi.fn(() => []),
  isExplicitDaoMember: vi.fn(() => true),
}));

interface StubMember {
  userId: string;
  role: string;
  name: string;
  email: string;
}

interface StubOrganization {
  id: string;
  name: string;
  slug: string;
  metadata: Record<string, unknown> | null;
  members: StubMember[];
}

const organizations = new Map<string, StubOrganization>();
const calls: string[] = [];
const loaded: string[] = [];

function stubUsers() {
  const users = new Map<string, { id: string; name: string; email: string }>();
  for (const organization of organizations.values()) {
    for (const entry of organization.members) {
      users.set(entry.userId, { id: entry.userId, name: entry.name, email: entry.email });
    }
  }
  return [...users.values()];
}

function stubUser(user: { id: string; name: string; email: string }) {
  return {
    ...user,
    emailVerified: false,
    image: null,
    isAnonymous: false,
    locale: null,
    role: "user",
    banned: false,
    banReason: null,
    banExpires: null,
    createdAt: new Date(0),
    updatedAt: new Date(0),
  };
}

function addOrganization(
  id: string,
  members: StubMember[],
  metadata: Record<string, unknown> | null = null,
) {
  organizations.set(id, { id, name: id, slug: `${id}-slug`, metadata, members });
}

function member(
  accountId: string,
  role = "member",
  name = accountId === "stray-user.near" ? "Stray Person" : accountId,
): StubMember {
  return {
    userId: `uid-${accountId}`,
    role,
    name,
    email: `${accountId.replace(/\.near$/, "")}@near.email`,
  };
}

function isPersonal(organization: StubOrganization) {
  return organization.metadata?.isPersonal === true;
}

const authStubClient = {
  adminGetUser: async ({ userId }: { userId: string }) => {
    calls.push("adminGetUser");
    const user = stubUsers().find((entry) => entry.id === userId);
    if (!user) throw new ORPCError("NOT_FOUND");
    return stubUser(user);
  },
  adminListUsers: async ({
    searchValue = "",
    searchField = "email",
    limit = 100,
  }: {
    searchValue?: string;
    searchField?: "email" | "name";
    limit?: number;
  } = {}) => {
    calls.push("adminListUsers");
    const found = stubUsers().filter((user) => user[searchField].includes(searchValue));
    return { users: found.slice(0, limit).map(stubUser), total: found.length };
  },
  adminListOrganizations: async ({
    search,
    personal,
    limit = 100,
    offset = 0,
  }: {
    search?: string;
    personal?: boolean;
    limit?: number;
    offset?: number;
  } = {}) => {
    calls.push("adminListOrganizations");
    const all = [...organizations.values()]
      .filter((organization) => personal === undefined || isPersonal(organization) === personal)
      .filter(
        (organization) => !search || organization.name.toLowerCase().includes(search.toLowerCase()),
      );
    return {
      organizations: all.slice(offset, offset + limit).map((organization) => ({
        id: organization.id,
        name: organization.name,
        slug: organization.slug,
        logo: null,
        metadata: organization.metadata,
        status: "active",
        createdAt: new Date(0),
        memberCount: organization.members.length,
        teamCount: 0,
      })),
      total: all.length,
    };
  },
  adminGetOrganizationFull: async ({ organizationId }: { organizationId: string }) => {
    calls.push("adminGetOrganizationFull");
    loaded.push(organizationId);
    const organization = organizations.get(organizationId);
    if (!organization) throw new ORPCError("NOT_FOUND");
    return {
      id: organization.id,
      name: organization.name,
      slug: organization.slug,
      metadata: organization.metadata,
      status: "active",
      createdAt: new Date(0),
      members: organization.members.map((entry) => ({
        id: `${organizationId}:${entry.userId}`,
        userId: entry.userId,
        organizationId,
        role: entry.role,
        createdAt: new Date(0),
        user: { id: entry.userId, name: entry.name, email: entry.email, image: null },
      })),
      invitations: [],
      teams: [],
    };
  },
  adminRemoveMember: async ({
    organizationId,
    userId,
  }: {
    organizationId: string;
    userId: string;
  }) => {
    calls.push("adminRemoveMember");
    const organization = organizations.get(organizationId);
    const target = organization?.members.find((entry) => entry.userId === userId);
    if (!organization || !target) throw new ORPCError("NOT_FOUND");
    const owners = organization.members.filter((entry) => entry.role === "owner");
    if (target.role === "owner" && owners.length <= 1) {
      throw new ORPCError("BAD_REQUEST", {
        message: "Cannot remove the only owner of an organization",
      });
    }
    organization.members = organization.members.filter((entry) => entry.userId !== userId);
    return { success: true };
  },
  adminDeleteOrganization: async ({ organizationId }: { organizationId: string }) => {
    calls.push("adminDeleteOrganization");
    if (!organizations.delete(organizationId)) throw new ORPCError("NOT_FOUND");
    return { success: true };
  },
};

const authStub = {
  client: () => authStubClient,
  router: {},
};

const adminContext = {
  ...authedContext("platform-admin", "admin"),
  user: { id: "platform-admin", email: "admin@example.com", name: "Admin", role: "admin" },
};

let tenantOrgNodeless = "";
let pendingTenant = "";

beforeAll(async () => {
  await getPluginClient(undefined, { auth: authStub } as never);
  await activateTestNode({ slug: "chicago-audit", name: "Chicago", orgId: "org-chicago" });
  const owner = await getPluginClient(
    daoContext("tenant-owner", "org-site-only", "audit-site-owner.near"),
  );
  const tenant = await owner.createTenant({ name: "Site only", accountId: "audit-site.near" });
  tenantOrgNodeless = tenant.id;
  const pendingOwner = await getPluginClient(
    daoContext("pending-owner", "org-site-pending", "audit-pending-owner.near"),
  );
  const pending = await pendingOwner.createTenant({
    name: "Pending site",
    accountId: "audit-pending.near",
  });
  pendingTenant = pending.id;
  await pendingOwner.deleteTenant({ tenantId: pending.id });
}, 60_000);
afterAll(teardown);

beforeEach(() => {
  organizations.clear();
  calls.length = 0;
  loaded.length = 0;
  addOrganization("org-acme", [member("stray-user.near", "owner"), member("other.near")]);
  addOrganization("org-malaysia", [member("stray-user.near", "owner")]);
  addOrganization("org-chicago", [
    member("chicago-owner.near", "owner"),
    member("stray-user.near", "member"),
  ]);
  addOrganization("org-site-only", [member("tenant-owner", "owner")]);
  addOrganization("org-gone", [member("gone-owner", "owner")]);
  addOrganization("org-site-pending", [
    member("pending-owner", "owner"),
    member("pending-helper", "member"),
  ]);
  addOrganization("org-platform", [member("platform-admin", "owner")], {
    platformStations: "true",
  });
  addOrganization("org-personal", [member("stray-user.near", "owner")], { isPersonal: true });
  addOrganization("uid-legacy.near", [member("legacy.near", "owner")]);
  const legacy = organizations.get("uid-legacy.near");
  if (legacy) legacy.slug = "uid-legacy.near";
});

describe("admin organization audit", () => {
  it("is platform-admin only", async () => {
    const anonymous = await getPluginClient();
    const member = await getPluginClient(orgContext("someone", "org-chicago", "owner"));
    await expect(anonymous.getAdminOrganizations({})).rejects.toMatchObject({
      code: "UNAUTHORIZED",
    });
    await expect(member.getAdminOrganizations({})).rejects.toMatchObject({ code: "FORBIDDEN" });
    await expect(
      member.getAdminUserOrganizations({ query: "stray-user.near" }),
    ).rejects.toMatchObject({ code: "FORBIDDEN" });
    await expect(
      member.removeAdminOrganizationMember({
        organizationId: "org-acme",
        userId: "uid-other.near",
      }),
    ).rejects.toMatchObject({ code: "FORBIDDEN" });
    await expect(
      member.deleteAdminOrganization({ organizationId: "org-acme" }),
    ).rejects.toMatchObject({ code: "FORBIDDEN" });
    expect(calls).toEqual([]);
    expect(organizations.has("org-acme")).toBe(true);
  });

  it("lists organizations with member counts and the community or site that uses each", async () => {
    const admin = await getPluginClient(adminContext);
    const { organizations: listed, total } = await admin.getAdminOrganizations({});

    expect(total).toBe(7);
    expect(listed.map((organization) => organization.id)).not.toContain("org-personal");
    expect(listed.map((organization) => organization.id)).not.toContain("uid-legacy.near");
    const byId = new Map(listed.map((organization) => [organization.id, organization]));
    expect(byId.get("org-acme")).toMatchObject({
      name: "org-acme",
      slug: "org-acme-slug",
      memberCount: 2,
      platform: false,
      community: null,
      site: null,
    });
    expect(byId.get("org-chicago")).toMatchObject({
      memberCount: 2,
      community: { slug: "chicago-audit", name: "Chicago" },
    });
    expect(byId.get("org-site-only")).toMatchObject({
      community: null,
      site: { id: tenantOrgNodeless, accountId: "audit-site.near" },
    });
    expect(byId.get("org-platform")).toMatchObject({ platform: true });
    expect(byId.get("org-site-pending")).toMatchObject({
      community: null,
      site: { id: pendingTenant, accountId: "audit-pending.near", status: "pending_deletion" },
    });
  });

  it("passes the search through to the auth plugin", async () => {
    const admin = await getPluginClient(adminContext);
    const { organizations: listed } = await admin.getAdminOrganizations({ search: "acme" });
    expect(listed.map((organization) => organization.id)).toEqual(["org-acme"]);
  });

  it("finds every non-personal organization a user belongs to by NEAR account, name, email or id", async () => {
    const admin = await getPluginClient(adminContext);
    const { memberships } = await admin.getAdminUserOrganizations({ query: "Stray-User.near" });

    expect(memberships.map((entry) => entry.organization.id).sort()).toEqual([
      "org-acme",
      "org-chicago",
      "org-malaysia",
    ]);
    expect(memberships.find((entry) => entry.organization.id === "org-chicago")).toMatchObject({
      role: "member",
      user: { id: "uid-stray-user.near", name: "Stray Person", email: "stray-user@near.email" },
      organization: { community: { slug: "chicago-audit" } },
    });
    expect(
      (await admin.getAdminUserOrganizations({ query: "uid-stray-user.near" })).memberships,
    ).toHaveLength(3);
    expect(
      (await admin.getAdminUserOrganizations({ query: "Stray Person" })).memberships,
    ).toHaveLength(3);
    expect(
      (await admin.getAdminUserOrganizations({ query: "stray-user@near.email" })).memberships,
    ).toHaveLength(3);
  });

  it("finds the person before loading any organization, and stops when nobody matches", async () => {
    const admin = await getPluginClient(adminContext);
    expect(
      (await admin.getAdminUserOrganizations({ query: "nobody-here.near" })).memberships,
    ).toEqual([]);
    expect(calls).not.toContain("adminListOrganizations");
    expect(calls).not.toContain("adminGetOrganizationFull");
  });

  it("only loads organizations that can hold the person", async () => {
    const admin = await getPluginClient(adminContext);
    addOrganization("org-empty", []);
    await admin.getAdminUserOrganizations({ query: "stray-user.near" });
    expect(loaded).not.toContain("org-empty");
    expect(loaded).not.toContain("org-personal");
    expect(new Set(loaded).size).toBe(loaded.length);
  });

  it("still lists an organization whose members could not be checked", async () => {
    const admin = await getPluginClient(adminContext);
    const original = authStub.client().adminGetOrganizationFull;
    const spy = vi.spyOn(authStub, "client").mockImplementation(() => ({
      ...authStubClient,
      adminGetOrganizationFull: async (input: { organizationId: string }) => {
        if (input.organizationId === "org-malaysia") throw new ORPCError("INTERNAL_SERVER_ERROR");
        return original(input);
      },
    }));
    try {
      const { organizations: listed } = await admin.getAdminOrganizations({});
      expect(listed.map((organization) => organization.id)).toContain("org-malaysia");
      expect(listed.map((organization) => organization.id)).not.toContain("uid-legacy.near");
    } finally {
      spy.mockRestore();
    }
  });

  it("leaves a legacy personal organization out of the lookup", async () => {
    const admin = await getPluginClient(adminContext);
    expect((await admin.getAdminUserOrganizations({ query: "legacy.near" })).memberships).toEqual(
      [],
    );
  });

  it("skips an organization deleted while the lookup runs", async () => {
    const admin = await getPluginClient(adminContext);
    const original = authStub.client().adminGetOrganizationFull;
    const spy = vi.spyOn(authStub, "client").mockImplementation(() => ({
      ...authStubClient,
      adminGetOrganizationFull: async (input: { organizationId: string }) => {
        if (input.organizationId === "org-acme") throw new ORPCError("NOT_FOUND");
        return original(input);
      },
    }));
    try {
      const { memberships } = await admin.getAdminUserOrganizations({ query: "stray-user.near" });
      expect(memberships.map((entry) => entry.organization.id).sort()).toEqual([
        "org-chicago",
        "org-malaysia",
      ]);
    } finally {
      spy.mockRestore();
    }
  });

  it("removes a member from an organization", async () => {
    const admin = await getPluginClient(adminContext);
    await admin.removeAdminOrganizationMember({
      organizationId: "org-chicago",
      userId: "uid-stray-user.near",
    });
    expect(organizations.get("org-chicago")?.members.map((entry) => entry.userId)).toEqual([
      "uid-chicago-owner.near",
    ]);
  });

  it("passes the auth plugin's refusal through when removing the only owner", async () => {
    const admin = await getPluginClient(adminContext);
    await expect(
      admin.removeAdminOrganizationMember({
        organizationId: "org-malaysia",
        userId: "uid-stray-user.near",
      }),
    ).rejects.toMatchObject({
      code: "BAD_REQUEST",
      message: "Cannot remove the only owner of an organization",
    });
  });

  it("deletes an organization nothing uses", async () => {
    const admin = await getPluginClient(adminContext);
    expect(await admin.deleteAdminOrganization({ organizationId: "org-acme" })).toEqual({
      success: true,
    });
    expect(organizations.has("org-acme")).toBe(false);
  });

  it("refuses to delete an organization that still backs a community, a site or the platform", async () => {
    const admin = await getPluginClient(adminContext);
    await expect(
      admin.deleteAdminOrganization({ organizationId: "org-chicago" }),
    ).rejects.toMatchObject({
      code: "CONFLICT",
      message: expect.stringContaining("Delete the community first"),
    });
    await expect(
      admin.deleteAdminOrganization({ organizationId: "org-site-only" }),
    ).rejects.toMatchObject({
      code: "CONFLICT",
      message: expect.stringContaining("site"),
    });
    await expect(
      admin.deleteAdminOrganization({ organizationId: "org-site-pending" }),
    ).rejects.toMatchObject({
      code: "CONFLICT",
      message: expect.stringContaining("pending deletion"),
    });
    await expect(
      admin.deleteAdminOrganization({ organizationId: "org-platform" }),
    ).rejects.toMatchObject({ code: "CONFLICT" });
    await expect(
      admin.deleteAdminOrganization({ organizationId: "org-personal" }),
    ).rejects.toMatchObject({ code: "CONFLICT" });
    await expect(
      admin.deleteAdminOrganization({ organizationId: "uid-legacy.near" }),
    ).rejects.toMatchObject({ code: "CONFLICT" });
    expect(calls).not.toContain("adminDeleteOrganization");
    expect([...organizations.keys()]).toEqual(
      expect.arrayContaining([
        "org-chicago",
        "org-site-only",
        "org-site-pending",
        "org-platform",
        "org-personal",
        "uid-legacy.near",
      ]),
    );
  });

  it("deletes the organization of a community that was deleted", async () => {
    const admin = await getPluginClient(adminContext);
    const { node } = await activateTestNode({
      slug: "gone-audit",
      name: "Gone",
      orgId: "org-gone",
    });
    await expect(
      admin.deleteAdminOrganization({ organizationId: "org-gone" }),
    ).rejects.toMatchObject({ code: "CONFLICT" });
    const communityAdmin = await getPluginClient(
      orgContext("gone-admin", "org-gone", "admin", "admin"),
    );
    await communityAdmin.deleteNode({ nodeId: node.id });
    const { organizations: listed } = await admin.getAdminOrganizations({});
    expect(listed.find((organization) => organization.id === "org-gone")).toMatchObject({
      community: null,
      site: null,
    });
    expect(await admin.deleteAdminOrganization({ organizationId: "org-gone" })).toEqual({
      success: true,
    });
  });

  it("returns not found for an unknown organization", async () => {
    const admin = await getPluginClient(adminContext);
    await expect(
      admin.deleteAdminOrganization({ organizationId: "org-missing" }),
    ).rejects.toMatchObject({ code: "NOT_FOUND" });
  });
});
