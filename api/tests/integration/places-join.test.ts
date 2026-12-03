import { rmSync } from "node:fs";
import { ORPCError } from "@orpc/server";
import { eq, sql } from "drizzle-orm";
import { Effect } from "effect";
import { getMigrationStorage, pluginMigrationSlug } from "everything-dev/db";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { createDatabaseDriver } from "@/db/index";
import { loadMigrations, migrate } from "@/db/migrate";
import {
  nodes as nodesTable,
  placeAliases,
  places as placesTable,
  tenants as tenantsTable,
} from "@/db/schema";
import { buildPlacesCatalog, seedPlacesInto } from "@/seed/places-catalog";
import { nodesTestingDatabase } from "@/services/nodes";
import pluginDevConfig from "../../plugin.dev";
import { authedContext, getPluginClient, teardown } from "../setup";

const databaseUrl = await vi.hoisted(async () => {
  const external = process.env.JOIN_CODE_TEST_DATABASE_URL?.trim();
  if (external) {
    process.env.API_TEST_DATABASE_URL = external;
    process.env.API_DATABASE_URL = external;
    return external;
  }
  const { mkdtempSync } = await import("node:fs");
  const { tmpdir } = await import("node:os");
  const { join } = await import("node:path");
  const dir = mkdtempSync(join(tmpdir(), "places-join-"));
  const url = `pglite:${dir}`;
  process.env.API_TEST_DATABASE_URL = url;
  process.env.API_DATABASE_URL = url;
  return url;
});

const orgsBySlug = new Map<string, { id: string; name: string; slug: string }>();
const codesBySlug = new Map<string, string>();
const membersByOrg = new Map<string, Set<string>>();
const memberRoles = new Map<string, Map<string, string>>();
const redemptionCalls: Array<{ userId: string; code: string; threw: string | null }> = [];
const clientContexts: Array<Record<string, unknown>> = [];
const codeRequests: Array<{ organizationId: string; maxUses?: number; expiresAt?: Date }> = [];
const deletedOrganizations: string[] = [];
let failNextCodeCreation = false;
let beforeNextOrganization: (() => Promise<unknown>) | null = null;

function rememberMember(organizationId: string, userId: string, role: string) {
  const set = membersByOrg.get(organizationId) ?? new Set<string>();
  set.add(userId);
  membersByOrg.set(organizationId, set);
  const roles = memberRoles.get(organizationId) ?? new Map<string, string>();
  roles.set(userId, role);
  memberRoles.set(organizationId, roles);
}

function forgetMember(organizationId: string, userId: string) {
  membersByOrg.get(organizationId)?.delete(userId);
  memberRoles.get(organizationId)?.delete(userId);
}

function authStubFor(context: unknown) {
  const userId = (context as { userId?: string }).userId ?? "anonymous";
  return {
    client: (clientContext: Record<string, unknown> = {}) => {
      clientContexts.push(clientContext);
      return {
        createOrganization: async (input: { name: string; slug: string }) => {
          const pending = beforeNextOrganization;
          beforeNextOrganization = null;
          if (pending) await pending();
          const id = `org-${input.slug}`;
          if (orgsBySlug.has(id)) {
            throw new ORPCError("CONFLICT", { message: "Organization already exists" });
          }
          orgsBySlug.set(id, { id, name: input.name, slug: input.slug });
          return orgsBySlug.get(id)!;
        },
        deleteOrganization: async (input: { organizationId: string }) => {
          deletedOrganizations.push(input.organizationId);
          orgsBySlug.delete(input.organizationId);
          return { success: true };
        },
        addMember: async (input: { userId: string; role: string; organizationId: string }) => {
          rememberMember(input.organizationId, input.userId, input.role);
          const set = membersByOrg.get(input.organizationId) ?? new Set<string>();
          return {
            id: `member-${set.size}`,
            userId: input.userId,
            organizationId: input.organizationId,
            role: input.role,
            createdAt: new Date(),
          };
        },
        createOnboardingCode: async (input: {
          organizationId: string;
          eventId: string;
          eventName: string;
          maxUses?: number;
          expiresAt?: Date;
        }) => {
          codeRequests.push({
            organizationId: input.organizationId,
            maxUses: input.maxUses,
            expiresAt: input.expiresAt,
          });
          if (failNextCodeCreation) {
            failNextCodeCreation = false;
            throw new Error("code creation failed");
          }
          const org = [...orgsBySlug.values()].find((o) => o.id === input.organizationId);
          const code = `join-code-${org?.slug ?? input.organizationId}`;
          codesBySlug.set(org?.slug ?? organizationSlugOf(input.organizationId), code);
          return {
            id: `code-${input.organizationId}`,
            code,
            eventId: input.eventId,
            eventName: input.eventName,
            teamId: "join-team",
            role: "member",
            maxUses: 0,
            usedCount: 0,
            expiresAt: null,
            revokedAt: null,
            createdAt: new Date(),
          };
        },
        redeemOnboardingCode: async (input: { code: string }) => {
          const entry = [...codesBySlug.entries()].find(([, code]) => code === input.code);
          const orgSlug = entry?.[0];
          const org = orgSlug ? orgsBySlug.get(`org-${orgSlug}`) : undefined;
          if (!org) {
            redemptionCalls.push({ userId, code: input.code, threw: "org not found" });
            throw new Error("onboarding code not found");
          }
          const set = membersByOrg.get(org.id) ?? new Set<string>();
          if (set.has(userId)) {
            redemptionCalls.push({ userId, code: input.code, threw: "already member" });
            throw new Error(`user ${userId} is already a member of this organization`);
          }
          set.add(userId);
          membersByOrg.set(org.id, set);
          redemptionCalls.push({ userId, code: input.code, threw: null });
          return {
            organizationId: org.id,
            organizationName: org.name,
            eventName: `Join ${org.name}`,
          };
        },
        getSession: async () => {
          const user = (clientContext.user ?? {}) as {
            id?: string;
            role?: string;
            name?: string;
            email?: string;
          };
          const id =
            user.id ??
            (typeof clientContext.userId === "string" ? clientContext.userId : "anonymous");
          const role = user.role ?? null;
          return {
            session: null,
            user: {
              id,
              name: user.name ?? "Test User",
              email: user.email ?? `${id}@example.com`,
              emailVerified: true,
              image: null,
              role,
              isAnonymous: false,
              locale: null,
            },
          };
        },
        getActiveMemberRole: async (input: { organizationId?: string }) => {
          const organizationId = input.organizationId ?? "";
          const caller =
            ((clientContext.user ?? {}) as { id?: string }).id ??
            (typeof clientContext.userId === "string" ? clientContext.userId : "anonymous");
          if (!membersByOrg.get(organizationId)?.has(caller)) {
            throw new ORPCError("FORBIDDEN", { message: "Not a member" });
          }
          return { role: memberRoles.get(organizationId)?.get(caller) ?? "member" };
        },
        listMembers: async (input: { organizationId?: string }) => {
          const organizationId = input.organizationId ?? "";
          const members = [...(membersByOrg.get(organizationId) ?? [])];
          return {
            members: members.map((memberId) => ({
              userId: memberId,
              role: memberRoles.get(organizationId)?.get(memberId) ?? "member",
            })),
            total: members.length,
          };
        },
        adminAddMember: async (input: { organizationId: string; userId: string; role: string }) => {
          rememberMember(input.organizationId, input.userId, input.role);
          const set = membersByOrg.get(input.organizationId) ?? new Set<string>();
          return {
            id: `admin-member-${set.size}`,
            userId: input.userId,
            organizationId: input.organizationId,
            role: input.role,
            createdAt: new Date(),
          };
        },
        adminUpdateMemberRole: async (input: {
          organizationId: string;
          userId: string;
          role: string;
        }) => {
          rememberMember(input.organizationId, input.userId, input.role);
          return {
            id: `role-${input.userId}`,
            userId: input.userId,
            organizationId: input.organizationId,
            role: input.role,
            createdAt: new Date(),
          };
        },
        adminRemoveMember: async (input: { organizationId: string; userId: string }) => {
          forgetMember(input.organizationId, input.userId);
          return { success: true };
        },
        router: {},
      };
    },
  };
}

function organizationSlugOf(organizationId: string): string {
  return organizationId.replace(/^org-/, "");
}

function citySources() {
  const city = (id: string, name: string, admin1: string, population: number) =>
    [
      id,
      name,
      name,
      "",
      "41.85",
      "-87.65",
      "P",
      "PPL",
      "US",
      "",
      admin1,
      "",
      "",
      "",
      String(population),
    ]
      .concat(["", "", "UTC", "2026-01-01"])
      .join("\t");
  return {
    countryInfo:
      "US\tUSA\t.us\tUSA\tUnited States\tWashington\t9629091\t331000000\tNA\t.us\tUSD\tDollar\t1\t\t\ten-US\t6252001\tCA\t",
    admin1Codes: ["US.IL\tIllinois\tIllinois\t4896861", "US.NY\tNew York\tNew York\t5128638"].join(
      "\n",
    ),
    admin0Geojson: JSON.stringify({ type: "FeatureCollection", features: [] }),
    admin1Geojson: JSON.stringify({ type: "FeatureCollection", features: [] }),
    cities: [
      city("4887398", "Chicago", "IL", 2720546),
      city("5128581", "New York City", "NY", 8804190),
    ].join("\n"),
    supranationals: [],
    curatedAliases: [{ value: "nyc", geonameid: "5128581" }],
  };
}

let driver: Awaited<ReturnType<typeof createDatabaseDriver>>;

beforeAll(async () => {
  const slug = pluginMigrationSlug(pluginDevConfig.pluginId);
  const schemaName = `plugin_${slug}`;
  driver = await createDatabaseDriver(databaseUrl, schemaName);
  try {
    const { migrations } = await Effect.runPromise(loadMigrations);
    await Effect.runPromise(migrate(driver.db, migrations, getMigrationStorage(slug), schemaName));
    await driver.db
      .insert(placesTable)
      .values({ slug: "nigeria", name: "Nigeria", label: "country" });
    await driver.db.insert(placesTable).values({ slug: "ghana", name: "Ghana", label: "country" });
    await driver.db.insert(placesTable).values({ slug: "togo", name: "Togo", label: "country" });
    await driver.db.insert(placeAliases).values({
      value: "2328926",
      kind: "geonames",
      placeId: (await driver.db.select({ id: placesTable.id }).from(placesTable).limit(1))[0]!.id,
    });
    await seedPlacesInto(driver.db, buildPlacesCatalog(citySources()));
  } finally {
    await driver.close();
  }
  await getPluginClient(undefined, { auth: authStubFor({ userId: "boot" }) } as never);
}, 30_000);

afterAll(async () => {
  await teardown();
  if (databaseUrl.startsWith("pglite:")) {
    rmSync(databaseUrl.slice("pglite:".length), { recursive: true, force: true });
  }
});

function testingDb() {
  const db = nodesTestingDatabase.current;
  if (!db) throw new Error("nodes database is not ready");
  return db;
}

async function storedJoinCode(nodeId: string) {
  const [row] = await testingDb()
    .select({ metadata: nodesTable.metadata })
    .from(nodesTable)
    .where(eq(nodesTable.id, nodeId));
  return (row?.metadata as { joinCodeId?: unknown } | undefined)?.joinCodeId;
}

async function ensurePlace(slug: string, name: string) {
  const db = testingDb();
  await db
    .insert(placesTable)
    .values({ slug, name, label: "country" })
    .onConflictDoNothing({ target: placesTable.slug });
  const [place] = await db
    .select({ id: placesTable.id })
    .from(placesTable)
    .where(eq(placesTable.slug, slug));
  if (!place) throw new Error(`missing place ${slug}`);
  return place.id;
}

async function forgetJoinCode(slug: string) {
  const db = testingDb();
  const placeId = await ensurePlace(slug, slug);
  await db
    .update(nodesTable)
    .set({ metadata: sql`${nodesTable.metadata} - 'joinCodeId'` })
    .where(eq(nodesTable.placeId, placeId));
}

describe("places activation + join flow", () => {
  let nigeriaPlaceId = "";
  let nigeriaSlug = "nigeria";

  it("activates a place into a community with a standing join code", async () => {
    const caller = await getPluginClient(authedContext("activator-1"), {
      auth: authStubFor(authedContext("activator-1")),
    } as never);

    const result = await caller.activateCommunity({ place: "nigeria" });
    expect(result).toMatchObject({
      slug: "nigeria",
      placeId: expect.any(String),
      organizationId: "org-nigeria",
      joinCode: "join-code-nigeria",
      alreadyActivated: false,
    });
    nigeriaPlaceId = result.placeId;
    nigeriaSlug = result.slug;

    const activatorClient = clientContexts.at(-1);
    expect(activatorClient).toMatchObject({ userId: "activator-1", reqHeaders: {} });
    const request = codeRequests.at(-1);
    expect(request?.maxUses).toBe(500);
    expect(request?.expiresAt?.getTime()).toBeGreaterThan(Date.now() + 365 * 24 * 60 * 60 * 1000);
  });

  it("removes the new organization when activation fails so a retry succeeds", async () => {
    const caller = await getPluginClient(authedContext("activator-4"), {
      auth: authStubFor(authedContext("activator-4")),
    } as never);

    failNextCodeCreation = true;
    await expect(caller.activateCommunity({ place: "ghana" })).rejects.toBeDefined();
    expect(deletedOrganizations).toContain("org-ghana");

    const retried = await caller.activateCommunity({ place: "ghana" });
    expect(retried).toMatchObject({
      slug: "ghana",
      organizationId: "org-ghana",
      alreadyActivated: false,
    });
  });

  it("joins the community as a second user", async () => {
    const joinerContext = { ...authedContext("joiner-1"), session: { id: "session-joiner-1" } };
    const joiner = await getPluginClient(joinerContext, {
      auth: authStubFor(joinerContext),
    } as never);

    const result = await joiner.joinCommunity({ placeId: nigeriaPlaceId });
    expect(clientContexts.at(-1)).toMatchObject({
      userId: "joiner-1",
      session: { id: "session-joiner-1" },
    });
    expect(result).toMatchObject({
      organizationId: "org-nigeria",
      alreadyMember: false,
    });

    const again = await joiner.joinCommunity({ placeId: nigeriaPlaceId });
    expect(
      again.alreadyMember,
      "DUMP " +
        JSON.stringify({
          redemptionCalls,
          members: [...membersByOrg.entries()].map(([org, set]) => [org, [...set]]),
          codes: [...codesBySlug.entries()],
        }),
    ).toBe(true);
  });

  it("re-activating an activated place is idempotent", async () => {
    const caller = await getPluginClient(authedContext("activator-2"), {
      auth: authStubFor(authedContext("activator-2")),
    } as never);

    const result = await caller.activateCommunity({ place: "nigeria" });
    expect(result.alreadyActivated).toBe(true);
    expect(result.organizationId).toBe("org-nigeria");
    expect(result.slug).toBe(nigeriaSlug);
  });

  it("returns the existing community when a concurrent activation wins the slug", async () => {
    const first = await getPluginClient(authedContext("racer-1"), {
      auth: authStubFor(authedContext("racer-1")),
    } as never);
    const second = await getPluginClient(authedContext("racer-2"), {
      auth: authStubFor(authedContext("racer-2")),
    } as never);

    beforeNextOrganization = () => second.activateCommunity({ place: "togo" });
    const result = await first.activateCommunity({ place: "togo" });
    expect(result).toMatchObject({
      slug: "togo",
      organizationId: "org-togo",
      alreadyActivated: true,
    });
  });

  it("activates and joins a seeded city through its short form", async () => {
    const activator = await getPluginClient(authedContext("city-activator"), {
      auth: authStubFor(authedContext("city-activator")),
    } as never);
    const activated = await activator.activateCommunity({ place: "nyc" });
    expect(activated).toMatchObject({
      slug: "new-york-city",
      organizationId: "org-new-york-city",
      alreadyActivated: false,
    });

    const joinerContext = { ...authedContext("city-joiner"), session: { id: "session-city" } };
    const joiner = await getPluginClient(joinerContext, {
      auth: authStubFor(joinerContext),
    } as never);
    const joined = await joiner.joinCommunity({ placeId: activated.placeId });
    expect(joined).toMatchObject({ organizationId: "org-new-york-city", alreadyMember: false });

    const chicago = await activator.activateCommunity({ place: "chicago" });
    expect(chicago).toMatchObject({ slug: "chicago", alreadyActivated: false });
  });

  it("reports whether a community can be joined and whether the caller belongs", async () => {
    await ensurePlace("india", "India");
    await ensurePlace("malaysia", "Malaysia");
    const activator = await getPluginClient(authedContext("state-activator"), {
      auth: authStubFor(authedContext("state-activator")),
    } as never);
    const communities = [];
    for (const place of ["chicago", "india", "nyc", "malaysia"]) {
      communities.push(await activator.activateCommunity({ place }));
    }
    const [chicago, india] = communities;

    const anonymous = await getPluginClient();
    for (const community of communities) {
      await expect(anonymous.getCommunityJoinState({ nodeId: community.nodeId })).resolves.toEqual({
        joinable: true,
        member: false,
      });
    }

    const member = await getPluginClient({
      ...authedContext("state-member"),
      organizations: [{ id: chicago!.organizationId, role: "member" }],
    });
    await expect(member.getCommunityJoinState({ nodeId: chicago!.nodeId })).resolves.toEqual({
      joinable: true,
      member: true,
    });
    await expect(member.getCommunityJoinState({ nodeId: india!.nodeId })).resolves.toEqual({
      joinable: true,
      member: false,
    });

    await testingDb()
      .update(tenantsTable)
      .set({ orgId: "org-india-official" })
      .where(
        sql`${tenantsTable.id} = (select ${nodesTable.tenantId} from ${nodesTable} where ${nodesTable.id} = ${india!.nodeId})`,
      );
    const official = await getPluginClient({
      ...authedContext("state-official"),
      organizations: [{ id: "org-india-official", role: "member" }],
    });
    await expect(official.getCommunityJoinState({ nodeId: india!.nodeId })).resolves.toEqual({
      joinable: true,
      member: true,
    });

    await testingDb()
      .update(tenantsTable)
      .set({ status: "suspended" })
      .where(eq(tenantsTable.orgId, "org-india-official"));
    await expect(official.getCommunityJoinState({ nodeId: india!.nodeId })).resolves.toEqual({
      joinable: false,
      member: true,
    });
    await testingDb()
      .update(tenantsTable)
      .set({ status: "active" })
      .where(eq(tenantsTable.orgId, "org-india-official"));

    await expect(
      anonymous.getCommunityJoinState({ nodeId: "00000000-0000-4000-8000-000000000000" }),
    ).resolves.toEqual({ joinable: false, member: false });
  });

  it("keeps a community without a join code unjoinable instead of minting one on read", async () => {
    await ensurePlace("senegal", "Senegal");
    const activator = await getPluginClient(authedContext("senegal-activator"), {
      auth: authStubFor(authedContext("senegal-activator")),
    } as never);
    const senegal = await activator.activateCommunity({ place: "senegal" });
    await forgetJoinCode("senegal");
    const mintedBefore = codeRequests.length;

    const anonymous = await getPluginClient();
    const admin = await getPluginClient(authedContext("health-admin", "admin"), {
      auth: authStubFor(authedContext("health-admin", "admin")),
    } as never);
    for (const caller of [anonymous, admin]) {
      await expect(caller.getCommunityJoinState({ nodeId: senegal.nodeId })).resolves.toEqual({
        joinable: false,
        member: false,
      });
    }
    await admin.listDiscovery({});
    await admin.listNodes({});
    await admin.getNode({ nodeId: senegal.nodeId });

    const joiner = await getPluginClient(authedContext("senegal-joiner"), {
      auth: authStubFor(authedContext("senegal-joiner")),
    } as never);
    await expect(joiner.joinCommunity({ placeId: senegal.placeId })).rejects.toMatchObject({
      code: "CONFLICT",
      message: "This community is missing its join code",
    });
    await expect(activator.activateCommunity({ place: "senegal" })).rejects.toMatchObject({
      code: "CONFLICT",
      message: "This community is missing its join code",
    });
    expect(codeRequests.length).toBe(mintedBefore);
    expect(await storedJoinCode(senegal.nodeId)).toBeUndefined();
  });

  it("shows platform admins which communities have a join code", async () => {
    await ensurePlace("mali", "Mali");
    const activator = await getPluginClient(authedContext("mali-activator"), {
      auth: authStubFor(authedContext("mali-activator")),
    } as never);
    const mali = await activator.activateCommunity({ place: "mali" });
    const admin = await getPluginClient(authedContext("health-admin", "admin"), {
      auth: authStubFor(authedContext("health-admin", "admin")),
    } as never);
    const listed = await admin.listCommunityJoinCodes();
    expect(listed.communities.find((row) => row.nodeId === mali.nodeId)).toEqual({
      nodeId: mali.nodeId,
      hasJoinCode: true,
    });
    await forgetJoinCode("mali");
    const after = await admin.listCommunityJoinCodes();
    expect(after.communities.find((row) => row.nodeId === mali.nodeId)?.hasJoinCode).toBe(false);

    const member = await getPluginClient(authedContext("plain-user"), {
      auth: authStubFor(authedContext("plain-user")),
    } as never);
    await expect(member.listCommunityJoinCodes()).rejects.toMatchObject({ code: "FORBIDDEN" });
  });

  it("rejects unknown places", async () => {
    const caller = await getPluginClient(authedContext("activator-3"), {
      auth: authStubFor(authedContext("activator-3")),
    } as never);
    await expect(caller.activateCommunity({ place: "atlantis" })).rejects.toMatchObject({
      code: "NOT_FOUND",
    });
  });
});
