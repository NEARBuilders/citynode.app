import { rmSync } from "node:fs";
import { ORPCError } from "@orpc/server";
import { Effect } from "effect";
import { getMigrationStorage, pluginMigrationSlug } from "everything-dev/db";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { createDatabaseDriver } from "@/db/index";
import { loadMigrations, migrate } from "@/db/migrate";
import { discoveryActivities, nodes, tenants } from "@/db/schema";
import pluginDevConfig from "../../plugin.dev";
import { activateTestNode, daoContext, getPluginClient, orgContext, teardown } from "../setup";

const databaseDir = await vi.hoisted(async () => {
  const { mkdtempSync } = await import("node:fs");
  const { tmpdir } = await import("node:os");
  const { join } = await import("node:path");
  const dir = mkdtempSync(join(tmpdir(), "event-onboarding-"));
  process.env.API_TEST_DATABASE_URL = `pglite:${dir}`;
  process.env.API_DATABASE_URL = `pglite:${dir}`;
  return dir;
});

vi.mock("@/services/dao", () => ({
  verifyDaoMembership: vi.fn(() =>
    Effect.succeed({ isSputnikContract: true, isMember: true, policy: { roles: [] } }),
  ),
  parsePolicyGroupMembers: vi.fn(() => []),
  isExplicitDaoMember: vi.fn(() => true),
}));

type ForwardedCall = { context: unknown; input: Record<string, unknown> };

type StoredCode = {
  id: string;
  organizationId: string;
  eventId: string | null;
  eventName: string | null;
  teamId: string;
  role: string;
  maxUses: number;
  usedCount: number;
  expiresAt: Date | null;
  revokedAt: Date | null;
  createdAt: Date;
};

const forwarded: ForwardedCall[] = [];
let upstreamOverrides: Record<string, unknown> = {};
const storedCodes = new Map<string, StoredCode>();
const managers = new Map<string, Set<string>>();
const membershipCalls: Array<{ action: "add" | "remove"; organizationId: string }> = [];
let codeAccess: "open" | "managers" | "down" = "open";
let duringCodeCreation: (() => Promise<unknown>) | null = null;

function seedCode(organizationId: string, overrides: Partial<StoredCode> = {}) {
  const code: StoredCode = {
    id: `seeded-${crypto.randomUUID()}`,
    organizationId,
    eventId: crypto.randomUUID(),
    eventName: "Seeded",
    teamId: "event-team",
    role: "member",
    maxUses: 300,
    usedCount: 0,
    expiresAt: new Date(Date.now() + 24 * 3_600_000),
    revokedAt: null,
    createdAt: new Date(),
    ...overrides,
  };
  storedCodes.set(code.id, code);
  return code;
}

function checkCodeAccess(context: unknown, organizationId: string) {
  if (codeAccess === "down") throw new Error("auth plugin unavailable");
  if (codeAccess === "open") return;
  const userId = (context as { userId?: string }).userId ?? "";
  if (!managers.get(organizationId)?.has(userId)) {
    throw new ORPCError("FORBIDDEN", { message: "Forbidden" });
  }
}

function redeem(codeId: string) {
  const code = storedCodes.get(codeId);
  if (!code || code.revokedAt) return false;
  code.usedCount += 1;
  return true;
}

const authStub = {
  client: (context: unknown) => ({
    createOnboardingCode: async (input: Record<string, unknown>) => {
      const interleaved = duringCodeCreation;
      duringCodeCreation = null;
      if (interleaved) await interleaved();
      forwarded.push({ context, input });
      const now = new Date();
      const created = {
        id: `code-${forwarded.length}`,
        code: "raw-onboarding-code",
        eventId: input.eventId,
        eventName: input.eventName,
        teamId: "event-team",
        role: "member",
        maxUses: input.maxUses ?? 300,
        usedCount: 0,
        expiresAt: input.expiresAt,
        revokedAt: null,
        createdAt: now,
        ...upstreamOverrides,
      };
      storedCodes.set(created.id, {
        id: created.id,
        organizationId: String(input.organizationId),
        eventId: typeof input.eventId === "string" ? input.eventId : null,
        eventName: typeof input.eventName === "string" ? input.eventName : null,
        teamId: created.teamId,
        role: created.role,
        maxUses: typeof input.maxUses === "number" ? input.maxUses : 300,
        usedCount: 0,
        expiresAt: input.expiresAt instanceof Date ? input.expiresAt : null,
        revokedAt: null,
        createdAt: now,
      });
      return created;
    },
    listOnboardingCodes: async ({
      organizationId,
      eventId,
    }: {
      organizationId: string;
      eventId?: string;
    }) => {
      checkCodeAccess(context, organizationId);
      return [...storedCodes.values()]
        .filter((code) => code.organizationId === organizationId)
        .filter((code) => !eventId || code.eventId === eventId)
        .sort((a, b) => b.createdAt.getTime() - a.createdAt.getTime())
        .slice(0, 20)
        .map(({ organizationId: _, ...code }) => ({ ...code }));
    },
    revokeOnboardingCode: async ({
      codeId,
      organizationId,
    }: {
      codeId: string;
      organizationId: string;
    }) => {
      checkCodeAccess(context, organizationId);
      const code = storedCodes.get(codeId);
      if (code) code.revokedAt = new Date();
      return { success: true };
    },
    getSession: async () => {
      const user = (context as { user?: { id?: string; role?: string } }).user ?? {};
      return { session: null, user: { id: user.id, role: user.role ?? null } };
    },
    getActiveMemberRole: async () => {
      throw new ORPCError("NOT_FOUND", { message: "Not a member" });
    },
    adminAddMember: async ({
      organizationId,
      userId,
    }: {
      organizationId: string;
      userId: string;
    }) => {
      membershipCalls.push({ action: "add", organizationId });
      const set = managers.get(organizationId) ?? new Set<string>();
      set.add(userId);
      managers.set(organizationId, set);
      return {};
    },
    adminRemoveMember: async ({
      organizationId,
      userId,
    }: {
      organizationId: string;
      userId: string;
    }) => {
      membershipCalls.push({ action: "remove", organizationId });
      managers.get(organizationId)?.delete(userId);
      return {};
    },
  }),
  router: {},
};

const HOUR = 3_600_000;

function eventInput(ownerNodeId: string, overrides: Record<string, unknown> = {}) {
  const now = Date.now();
  return {
    ownerNodeId,
    nodeIds: [ownerNodeId],
    kind: "event" as const,
    title: "Builders Night",
    summary: "Meet the builders",
    url: `https://example.com/events/${crypto.randomUUID()}`,
    source: "Community",
    publishedAt: new Date(now).toISOString(),
    startsAt: new Date(now + 24 * HOUR).toISOString(),
    endsAt: new Date(now + 27 * HOUR).toISOString(),
    timezone: "UTC",
    venue: "Town Hall",
    status: "published" as const,
    ...overrides,
  };
}

async function organizationNode() {
  const id = crypto.randomUUID().slice(0, 8);
  const org = `event-onboarding-${id}`;
  const provisioner = await getPluginClient(daoContext(`prov-${id}`, org, `eo-${id}.near`));
  const tenant = await provisioner.createTenant({ name: "Event city", accountId: `eo-${id}.near` });
  const { node } = await activateTestNode({
    name: "Event city",
    slug: `event-city-${id}`,
    kind: "city",
    tenantId: tenant.id,
    orgId: org,
  });
  return {
    org,
    node,
    tenant,
    platformAdmin: await getPluginClient(
      daoContext(`platform-${id}`, org, `eo-${id}.near`, "admin"),
    ),
    editor: await getPluginClient(orgContext(`editor-${id}`, org)),
  };
}

function organizerClient(org: string) {
  return getPluginClient({
    ...orgContext("organizer", org, "member"),
    reqHeaders: { cookie: "better-auth.session_token=organizer" },
  });
}

const orphanEventId = crypto.randomUUID();

async function seedEventOnNodeWithoutOrganization() {
  const slug = pluginMigrationSlug(pluginDevConfig.pluginId);
  const schemaName = `plugin_${slug}`;
  const driver = await createDatabaseDriver(`pglite:${databaseDir}`, schemaName);
  try {
    const { migrations } = await Effect.runPromise(loadMigrations);
    await Effect.runPromise(migrate(driver.db, migrations, getMigrationStorage(slug), schemaName));
    const [tenant] = await driver.db
      .insert(tenants)
      .values({ name: "Solo app", accountId: "solo-app.near", orgId: null, ownerKind: "user" })
      .returning();
    const [node] = await driver.db
      .insert(nodes)
      .values({
        tenantId: tenant!.id,
        metadata: { kind: "city" },
      })
      .returning();
    const event = { ...eventInput(node!.id), id: orphanEventId };
    await driver.db.insert(discoveryActivities).values({
      id: orphanEventId,
      ownerNodeId: node!.id,
      canonicalUrl: event.url,
      data: event,
    });
  } finally {
    await driver.close();
  }
}

beforeAll(async () => {
  await seedEventOnNodeWithoutOrganization();
  await getPluginClient(undefined, { auth: authStub } as never);
}, 60_000);

afterAll(async () => {
  await teardown();
  rmSync(databaseDir, { recursive: true, force: true });
});

describe("creating an onboarding code for a Node Event", () => {
  it("forwards the event's organization, id, title and a default expiry of end + 48h", async () => {
    const { org, node, editor } = await organizationNode();
    const event = await editor.saveDiscoveryActivity(eventInput(node.id));
    const organizer = await organizerClient(org);

    const created = await organizer.createEventOnboardingCode({ eventId: event.id, maxUses: 120 });

    expect(created.code).toBe("raw-onboarding-code");
    expect(forwarded.at(-1)).toEqual({
      context: { reqHeaders: { cookie: "better-auth.session_token=organizer" } },
      input: {
        organizationId: org,
        eventId: event.id,
        eventName: "Builders Night",
        maxUses: 120,
        expiresAt: new Date(Date.parse(event.endsAt!) + 48 * HOUR),
      },
    });
  });

  it("forwards an explicit expiry instead of the default", async () => {
    const { org, node, editor } = await organizationNode();
    const event = await editor.saveDiscoveryActivity(eventInput(node.id));
    const organizer = await organizerClient(org);
    const expiresAt = new Date(Date.now() + 6 * HOUR).toISOString();

    await organizer.createEventOnboardingCode({ eventId: event.id, expiresAt });

    expect(forwarded.at(-1)?.input.expiresAt).toEqual(new Date(expiresAt));
  });

  it("passes on a code without an expiry and names it after the event", async () => {
    const { org, node, editor } = await organizationNode();
    const event = await editor.saveDiscoveryActivity(eventInput(node.id));
    const organizer = await organizerClient(org);
    upstreamOverrides = { eventName: null, expiresAt: null };

    try {
      const created = await organizer.createEventOnboardingCode({ eventId: event.id });
      expect(created.expiresAt).toBeNull();
      expect(created.eventName).toBe("Builders Night");
    } finally {
      upstreamOverrides = {};
    }
  });

  it("refuses an activity that is not an event", async () => {
    const { org, node, editor } = await organizationNode();
    const post = await editor.saveDiscoveryActivity(
      eventInput(node.id, { kind: "social", startsAt: null, endsAt: null, title: "An update" }),
    );
    const organizer = await organizerClient(org);

    await expect(organizer.createEventOnboardingCode({ eventId: post.id })).rejects.toMatchObject({
      code: "BAD_REQUEST",
      message: expect.stringMatching(/only events/i),
    });
  });

  it("refuses an unknown event", async () => {
    const { org } = await organizationNode();
    const organizer = await organizerClient(org);

    await expect(
      organizer.createEventOnboardingCode({ eventId: crypto.randomUUID() }),
    ).rejects.toMatchObject({ code: "NOT_FOUND" });
  });

  it("refuses an event whose node has no organization", async () => {
    const organizer = await organizerClient(`some-org-${crypto.randomUUID().slice(0, 8)}`);

    await expect(
      organizer.createEventOnboardingCode({ eventId: orphanEventId }),
    ).rejects.toMatchObject({
      code: "BAD_REQUEST",
      message: expect.stringMatching(/no community/i),
    });
  });

  it("refuses an event that belongs to another organization than the active one", async () => {
    const { node, editor } = await organizationNode();
    const event = await editor.saveDiscoveryActivity(eventInput(node.id));
    const outsider = await organizerClient(`other-org-${crypto.randomUUID().slice(0, 8)}`);
    const before = forwarded.length;

    await expect(outsider.createEventOnboardingCode({ eventId: event.id })).rejects.toMatchObject({
      code: "FORBIDDEN",
      message: expect.stringMatching(/another community/i),
    });
    expect(forwarded).toHaveLength(before);
  });
});

describe("check-in stations of a suspended or deleted community", () => {
  it("refuses to start a station while the community is suspended and allows it again once reactivated", async () => {
    const { org, node, editor, tenant, platformAdmin } = await organizationNode();
    const event = await editor.saveDiscoveryActivity(eventInput(node.id));
    const organizer = await organizerClient(org);
    await platformAdmin.suspendTenant({ tenantId: tenant.id });
    const before = forwarded.length;

    await expect(organizer.createEventOnboardingCode({ eventId: event.id })).rejects.toMatchObject({
      code: "CONFLICT",
      message: "This community isn't taking new members right now",
    });
    expect(forwarded).toHaveLength(before);

    await platformAdmin.reactivateTenant({ tenantId: tenant.id });
    await expect(organizer.createEventOnboardingCode({ eventId: event.id })).resolves.toMatchObject(
      { code: "raw-onboarding-code" },
    );
  });

  it("refuses to start a station while the community is pending deletion", async () => {
    const { org, node, editor, tenant } = await organizationNode();
    const event = await editor.saveDiscoveryActivity(eventInput(node.id));
    const owner = await getPluginClient(orgContext(`owner-${org}`, org, "owner"));
    await owner.deleteTenant({ tenantId: tenant.id });
    const before = forwarded.length;

    await expect(
      (await organizerClient(org)).createEventOnboardingCode({ eventId: event.id }),
    ).rejects.toMatchObject({ code: "CONFLICT" });
    expect(forwarded).toHaveLength(before);
  });

  it("closes open event stations on suspension so their codes stop adding members", async () => {
    const { org, node, editor, tenant, platformAdmin } = await organizationNode();
    const event = await editor.saveDiscoveryActivity(eventInput(node.id));
    const station = await (await organizerClient(org)).createEventOnboardingCode({
      eventId: event.id,
    });
    const standing = seedCode(org, { eventId: `join:${node.slug}`, expiresAt: null });
    const expired = seedCode(org, { expiresAt: new Date(Date.now() - 3_600_000) });
    const usedUp = seedCode(org, { maxUses: 2, usedCount: 2 });
    const otherOrg = seedCode(`other-${org}`);
    expect(redeem(station.id)).toBe(true);

    await platformAdmin.suspendTenant({ tenantId: tenant.id });

    expect(storedCodes.get(station.id)?.revokedAt).toBeInstanceOf(Date);
    expect(redeem(station.id)).toBe(false);
    expect(storedCodes.get(station.id)?.usedCount).toBe(1);
    for (const untouched of [standing, expired, usedUp, otherOrg]) {
      expect(storedCodes.get(untouched.id)?.revokedAt).toBeNull();
    }
  });

  it("closes an older event station hidden behind more than 20 newer codes", async () => {
    const { org, node, editor, tenant, platformAdmin } = await organizationNode();
    const event = await editor.saveDiscoveryActivity(eventInput(node.id));
    const older = seedCode(org, {
      eventId: event.id,
      createdAt: new Date(Date.now() - 86_400_000),
    });
    for (let index = 0; index < 25; index += 1) {
      seedCode(org, { revokedAt: new Date(), createdAt: new Date(Date.now() - index * 1_000) });
    }

    await platformAdmin.suspendTenant({ tenantId: tenant.id });

    expect(storedCodes.get(older.id)?.revokedAt).toBeInstanceOf(Date);
    expect(redeem(older.id)).toBe(false);
  });

  it("closes open event stations when the owner deletes the community", async () => {
    const { org, tenant } = await organizationNode();
    const station = seedCode(org);
    const owner = await getPluginClient(orgContext(`owner-${org}`, org, "owner"));

    await owner.deleteTenant({ tenantId: tenant.id });

    expect(storedCodes.get(station.id)?.revokedAt).toBeInstanceOf(Date);
    expect(redeem(station.id)).toBe(false);
  });

  it("closes the stations as a platform admin who is not a member of the community", async () => {
    const { org, tenant, platformAdmin } = await organizationNode();
    const station = seedCode(org);
    codeAccess = "managers";
    try {
      await platformAdmin.suspendTenant({ tenantId: tenant.id });
    } finally {
      codeAccess = "open";
    }

    expect(storedCodes.get(station.id)?.revokedAt).toBeInstanceOf(Date);
    expect(membershipCalls.filter((call) => call.organizationId === org)).toEqual([
      { action: "add", organizationId: org },
      { action: "remove", organizationId: org },
    ]);
    expect(managers.get(org)?.size ?? 0).toBe(0);
  });

  it("still suspends the community when its stations cannot be reached", async () => {
    const { org, tenant, platformAdmin } = await organizationNode();
    const station = seedCode(org);
    codeAccess = "down";
    try {
      await expect(platformAdmin.suspendTenant({ tenantId: tenant.id })).resolves.toMatchObject({
        status: "suspended",
      });
    } finally {
      codeAccess = "open";
    }
    expect(storedCodes.get(station.id)?.revokedAt).toBeNull();

    await platformAdmin.suspendTenant({ tenantId: tenant.id });
    expect(storedCodes.get(station.id)?.revokedAt).toBeInstanceOf(Date);
  });

  it("revokes a station whose community was suspended while it was being created", async () => {
    const { org, node, editor, tenant, platformAdmin } = await organizationNode();
    const event = await editor.saveDiscoveryActivity(eventInput(node.id));
    const organizer = await organizerClient(org);
    duringCodeCreation = () => platformAdmin.suspendTenant({ tenantId: tenant.id });
    const before = new Set(storedCodes.keys());

    await expect(organizer.createEventOnboardingCode({ eventId: event.id })).rejects.toMatchObject({
      code: "CONFLICT",
      message: "This community isn't taking new members right now",
    });

    const created = [...storedCodes.values()].filter((code) => !before.has(code.id));
    expect(created).toHaveLength(1);
    expect(created[0]?.revokedAt).toBeInstanceOf(Date);
    expect(redeem(created[0]!.id)).toBe(false);
  });

  it("closes open stations when deleting a community's last node archives its site", async () => {
    const id = crypto.randomUUID().slice(0, 8);
    const org = `archived-${id}`;
    const { node } = await activateTestNode({
      slug: `archived-city-${id}`,
      kind: "city",
      orgId: org,
    });
    const station = seedCode(org);
    const standing = seedCode(org, { eventId: `join:${node.slug}`, expiresAt: null });
    const platformAdmin = await getPluginClient(
      daoContext(`platform-${id}`, org, `archived-${id}.near`, "admin"),
    );

    await platformAdmin.deleteNode({ nodeId: node.id });

    expect(storedCodes.get(station.id)?.revokedAt).toBeInstanceOf(Date);
    expect(redeem(station.id)).toBe(false);
    expect(storedCodes.get(standing.id)?.revokedAt).toBeNull();
  });
});
