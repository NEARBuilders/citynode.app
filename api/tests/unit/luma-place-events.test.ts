import { createHmac } from "node:crypto";
import type { ORPCError } from "@orpc/server";
import { eq } from "drizzle-orm";
import { Effect, Layer } from "effect";
import { PluginIdTag } from "every-plugin";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { Database, DatabaseError } from "@/db";
import { DatabaseLive, DatabaseTag } from "@/db/layer";
import {
  discoveryActivities,
  discoveryProfiles,
  nodes,
  type PlaceBoundary,
  placeAliases,
  places,
  tenants,
} from "@/db/schema";
import { publicActivitySchema } from "@/discovery-contract";
import { DiscoveryLive, type DiscoveryService, DiscoveryTag } from "@/services/discovery";
import { GeocodeTag } from "@/services/discovery-geocode";
import { createServiceHarness, createTempDb } from "./test-harness";

const SECRET = "whsec_fixture";
const MAIN_CALENDAR = "cal-main";

let cleanup: (() => void) | null = null;
const lumaEvents = new Map<string, Record<string, unknown>>();
let listEntries: Record<string, unknown>[] = [];
let lumaRequests: string[] = [];
beforeEach(() => {
  lumaEvents.clear();
  listEntries = [];
  lumaRequests = [];
  const realFetch = globalThis.fetch;
  vi.stubGlobal("fetch", async (input: Parameters<typeof fetch>[0], init?: RequestInit) => {
    const url = new URL(input instanceof Request ? input.url : String(input));
    if (url.origin !== "https://public-api.luma.com") return realFetch(input, init);
    expect(new Headers(init?.headers).get("x-luma-api-key")).toBe("main-key");
    lumaRequests.push(`${url.pathname}${url.search}`);
    if (url.pathname === "/v1/calendars/get")
      return Response.json({ id: MAIN_CALENDAR, name: "Main", url: "https://luma.com/main" });
    if (url.pathname === "/v1/events/get") {
      const event = lumaEvents.get(url.searchParams.get("event_id") ?? "");
      return event ? Response.json(event) : new Response("Not found", { status: 404 });
    }
    return Response.json({ entries: listEntries, has_more: false });
  });
});
afterEach(() => {
  cleanup?.();
  cleanup = null;
  vi.unstubAllGlobals();
});

function freshLayer() {
  const temp = createTempDb("api-luma-places-");
  cleanup = temp.cleanup;
  const database = DatabaseLive(temp.url);
  const geocode = Layer.succeed(GeocodeTag, {
    geocode: () => Effect.succeed({ ok: false as const, reason: "unavailable" as const }),
    resetForTests: Effect.void,
  });
  return Layer.mergeAll(
    DiscoveryLive({
      lumaKeys: "main-key",
      lumaMainCalendarId: MAIN_CALENDAR,
      lumaWebhookSecrets: SECRET,
    }).pipe(Layer.provide(database), Layer.provide(geocode)),
    database,
  ).pipe(Layer.provide(Layer.succeed(PluginIdTag, "api"))) as Layer.Layer<
    DiscoveryTag | DatabaseTag,
    DatabaseError,
    never
  >;
}

const { run, squashError } = createServiceHarness<
  { discovery: DiscoveryService; db: Database },
  DiscoveryTag | DatabaseTag,
  DatabaseError,
  ORPCError<string, unknown>
>(
  Effect.gen(function* () {
    return { discovery: yield* DiscoveryTag, db: yield* DatabaseTag };
  }),
);

function box(minLng: number, minLat: number, maxLng: number, maxLat: number): PlaceBoundary {
  return {
    type: "Polygon",
    coordinates: [
      [
        [minLng, minLat],
        [maxLng, minLat],
        [maxLng, maxLat],
        [minLng, maxLat],
        [minLng, minLat],
      ],
    ],
  };
}

async function seed(db: Database) {
  const insertPlace = async (
    slug: string,
    name: string,
    label: string,
    parentId: string | null,
    boundary: PlaceBoundary | null,
  ) => {
    const [row] = await db
      .insert(places)
      .values({ slug, name, label, parentId, boundary })
      .returning();
    return row!.id;
  };
  const usa = await insertPlace(
    "united-states",
    "United States of America",
    "country",
    null,
    box(-125, 24, -66, 50),
  );
  await db.insert(placeAliases).values({ value: "US", kind: "iso", placeId: usa });
  const illinois = await insertPlace(
    "illinois",
    "Illinois",
    "subdivision",
    usa,
    box(-91.5, 37, -87.5, 42.5),
  );
  const chicago = await insertPlace("chicago", "Chicago", "city", illinois, null);
  const newYork = await insertPlace(
    "new-york",
    "New York",
    "subdivision",
    usa,
    box(-79.8, 40.5, -71.8, 45),
  );
  const nyc = await insertPlace("new-york-city", "New York", "city", newYork, null);
  const community = async (slug: string, placeId: string) => {
    const [tenant] = await db
      .insert(tenants)
      .values({ accountId: `${slug}.near`, name: slug })
      .returning();
    const [node] = await db.insert(nodes).values({ tenantId: tenant!.id, placeId }).returning();
    await db.insert(discoveryProfiles).values({
      nodeId: node!.id,
      data: {
        nodeId: node!.id,
        summary: "",
        location: slug,
        region: "",
        latitude: null,
        longitude: null,
        channels: [],
        published: true,
      },
    });
    return node!.id;
  };
  return {
    places: { usa, illinois, chicago, nyc },
    nodes: {
      usa: await community("usa", usa),
      chicago: await community("chicago", chicago),
      nyc: await community("nyc", nyc),
    },
  };
}

function lumaEvent(overrides: Record<string, unknown> = {}) {
  const id = typeof overrides.id === "string" ? overrides.id : "evt-chicago";
  return {
    platform: "luma",
    id: "evt-chicago",
    calendar_id: MAIN_CALENDAR,
    name: "Chicago builders night",
    url: id === "evt-chicago" ? "https://lu.ma/chicago-builders" : `https://luma.com/${id}`,
    start_at: "2099-01-10T23:00:00Z",
    end_at: "2099-01-11T01:00:00Z",
    created_at: "2026-11-01T12:00:00Z",
    timezone: "America/Chicago",
    visibility: "public",
    location_visibility: "public",
    location_type: "offline",
    meeting_url: null,
    coordinate: { latitude: 41.88, longitude: -87.63 },
    geo_address_json: {
      city: "Chicago",
      region: "Illinois",
      country: "United States",
      full_address: "1 Builder Way, Chicago, IL",
      city_state: "Chicago, Illinois",
    },
    geo_latitude: "41.88",
    geo_longitude: "-87.63",
    ...overrides,
  };
}

function signed(
  payload: { type: string; data: Record<string, unknown> },
  secret = SECRET,
  timestamp = Math.floor(Date.now() / 1000),
) {
  if (["event.created", "event.updated"].includes(payload.type))
    lumaEvents.set(String(payload.data.id), payload.data);
  const rawBody = JSON.stringify(payload);
  const signature = createHmac("sha256", secret).update(`${timestamp}.${rawBody}`).digest("hex");
  return { rawBody, signature: `t=${timestamp},v1=${signature}` };
}

async function eventIdsFor(discovery: DiscoveryService, nodeId: string) {
  const node = await Effect.runPromise(discovery.get(nodeId));
  return (node?.events ?? []).map((event) => event.title);
}

describe("Luma place association", () => {
  it("associates webhook events with the deepest place and rolls them up the tree", async () => {
    const layer = freshLayer();
    const ids = await run(layer, ({ db }) => seed(db));

    expect(
      await run(layer, ({ discovery }) =>
        discovery.receiveLumaWebhook(signed({ type: "event.created", data: lumaEvent() })),
      ),
    ).toEqual({ result: "associated" });

    await run(layer, async ({ discovery, db }) => {
      const [row] = await db.select().from(discoveryActivities);
      expect(row).toMatchObject({ ownerNodeId: null, placeId: ids.places.chicago });
      expect(row?.data.luma).toMatchObject({ eventId: "evt-chicago", placeMatch: "coordinate" });
      expect(row?.data.url).toBe("https://luma.com/chicago-builders");
      expect(await eventIdsFor(discovery, ids.nodes.chicago)).toEqual(["Chicago builders night"]);
      expect(await eventIdsFor(discovery, ids.nodes.usa)).toEqual(["Chicago builders night"]);
      expect(await eventIdsFor(discovery, ids.nodes.nyc)).toEqual([]);
      const detail = await Effect.runPromise(discovery.activity(row!.id));
      expect(detail?.nodeIds).toEqual([ids.nodes.chicago, ids.nodes.usa]);
    });

    expect(
      await run(layer, ({ discovery }) =>
        discovery.receiveLumaWebhook(
          signed({
            type: "event.updated",
            data: lumaEvent({
              coordinate: { latitude: 40.71, longitude: -74 },
              geo_address_json: { city: "New York", region: "New York", country: "United States" },
            }),
          }),
        ),
      ),
    ).toEqual({ result: "associated" });

    await run(layer, async ({ discovery, db }) => {
      const rows = await db.select().from(discoveryActivities);
      expect(rows).toHaveLength(1);
      expect(rows[0]?.placeId).toBe(ids.places.nyc);
      expect(await eventIdsFor(discovery, ids.nodes.chicago)).toEqual([]);
      expect(await eventIdsFor(discovery, ids.nodes.nyc)).toEqual(["Chicago builders night"]);
      expect(await eventIdsFor(discovery, ids.nodes.usa)).toEqual(["Chicago builders night"]);
    });

    expect(
      await run(layer, ({ discovery }) =>
        discovery.receiveLumaWebhook(signed({ type: "event.canceled", data: lumaEvent() })),
      ),
    ).toEqual({ result: "removed" });
    await run(layer, async ({ discovery, db }) => {
      const [row] = await db.select().from(discoveryActivities);
      expect(row?.data.status).toBe("cancelled");
      expect(await eventIdsFor(discovery, ids.nodes.usa)).toEqual([]);
    });

    lumaEvents.set("evt-chicago", lumaEvent());
    await run(layer, async ({ discovery, db }) => {
      await Effect.runPromise(
        discovery.receiveLumaWebhook(
          signed({ type: "calendar.event.added", data: { id: "evt-chicago", platform: "luma" } }),
        ),
      );
      const [row] = await db.select().from(discoveryActivities);
      expect(row?.data.status).toBe("cancelled");
      expect(await eventIdsFor(discovery, ids.nodes.chicago)).toEqual([]);
    });
  });

  it("reads the current event from Luma instead of trusting a stale delivery", async () => {
    const layer = freshLayer();
    const ids = await run(layer, ({ db }) => seed(db));
    await run(layer, async ({ discovery, db }) => {
      const stale = signed({ type: "event.updated", data: lumaEvent() });
      lumaEvents.set(
        "evt-chicago",
        lumaEvent({
          coordinate: { latitude: 40.71, longitude: -74 },
          geo_address_json: { city: "New York", region: "New York", country: "United States" },
        }),
      );
      await Effect.runPromise(discovery.receiveLumaWebhook(stale));
      const [row] = await db.select().from(discoveryActivities);
      expect(row?.placeId).toBe(ids.places.nyc);
      expect(lumaRequests).toContain("/v1/events/get?event_id=evt-chicago");
      lumaEvents.delete("evt-chicago");
      expect(
        await Effect.runPromise(
          discovery.receiveLumaWebhook(
            signed({ type: "calendar.event.added", data: { id: "evt-chicago", platform: "luma" } }),
          ),
        ),
      ).toEqual({ result: "removed" });
      expect(await db.select().from(discoveryActivities)).toHaveLength(0);
    });
  });

  it("matches by address without coordinates and keeps online events off public feeds", async () => {
    const layer = freshLayer();
    const ids = await run(layer, ({ db }) => seed(db));
    const addressOnly = lumaEvent({
      id: "evt-address",
      name: "Address only",
      url: "https://luma.com/address-only",
      coordinate: null,
    });
    const online = lumaEvent({
      id: "evt-online",
      name: "Online call",
      url: "https://luma.com/online-call",
      location_type: "zoom",
      coordinate: null,
      geo_address_json: null,
    });

    await run(layer, async ({ discovery, db }) => {
      expect(
        await Effect.runPromise(
          discovery.receiveLumaWebhook(signed({ type: "event.created", data: addressOnly })),
        ),
      ).toEqual({ result: "associated" });
      expect(
        await Effect.runPromise(
          discovery.receiveLumaWebhook(signed({ type: "event.created", data: online })),
        ),
      ).toEqual({ result: "unmatched" });
      const rows = await db.select().from(discoveryActivities);
      expect(rows.find((row) => row.data.title === "Address only")).toMatchObject({
        placeId: ids.places.chicago,
        data: { luma: { placeMatch: "address" } },
      });
      const unmatched = rows.find((row) => row.data.title === "Online call");
      expect(unmatched).toMatchObject({ placeId: null, data: { luma: { placeMatch: "none" } } });
      expect(await Effect.runPromise(discovery.activity(unmatched!.id))).toBeNull();
      expect(await eventIdsFor(discovery, ids.nodes.usa)).toEqual(["Address only"]);
    });
  });

  it("never stores private events and removes events that become private", async () => {
    const layer = freshLayer();
    await run(layer, ({ db }) => seed(db));
    await run(layer, async ({ discovery, db }) => {
      await Effect.runPromise(
        discovery.receiveLumaWebhook(signed({ type: "event.created", data: lumaEvent() })),
      );
      expect(
        await Effect.runPromise(
          discovery.receiveLumaWebhook(
            signed({ type: "event.updated", data: lumaEvent({ visibility: "members-only" }) }),
          ),
        ),
      ).toEqual({ result: "removed" });
      expect(await db.select().from(discoveryActivities)).toHaveLength(0);
      await Effect.runPromise(
        discovery.receiveLumaWebhook(
          signed({ type: "event.created", data: lumaEvent({ visibility: "private" }) }),
        ),
      );
      expect(await db.select().from(discoveryActivities)).toHaveLength(0);
    });
  });

  it("rejects unsigned, mis-signed and stale deliveries", async () => {
    const layer = freshLayer();
    const payload = { type: "event.created", data: lumaEvent() };
    const stale = Math.floor(Date.now() / 1000) - 3600;
    for (const delivery of [
      { ...signed(payload), signature: null },
      signed(payload, "whsec_wrong"),
      signed(payload, SECRET, stale),
      { ...signed(payload), rawBody: JSON.stringify({ ...payload, type: "event.canceled" }) },
    ])
      expect(
        await squashError(layer, ({ discovery }) => discovery.receiveLumaWebhook(delivery)),
      ).toMatchObject({ code: "UNAUTHORIZED" });
    expect(
      await run(layer, ({ discovery }) =>
        discovery.receiveLumaWebhook(signed({ type: "guest.registered", data: {} })),
      ),
    ).toEqual({ result: "ignored" });
  });

  it("fetches events added to the calendar and backfills the main calendar", async () => {
    const layer = freshLayer();
    const ids = await run(layer, ({ db }) => seed(db));
    lumaEvents.set(
      "evt-added",
      lumaEvent({ id: "evt-added", name: "Added event", access: "view" }),
    );
    listEntries = [
      lumaEvent({
        id: "evt-past",
        name: "Past meetup",
        start_at: "2026-01-01T00:00:00Z",
        end_at: "2026-01-01T02:00:00Z",
      }),
      lumaEvent({ id: "evt-added", name: "Added event" }),
      lumaEvent({ id: "evt-private", visibility: "private" }),
      lumaEvent({ id: "evt-remote", name: "Remote", coordinate: null, geo_address_json: null }),
      { id: "evt-broken", platform: "luma", visibility: "public" },
    ];

    await run(layer, async ({ discovery }) => {
      expect(
        await Effect.runPromise(
          discovery.receiveLumaWebhook(
            signed({ type: "calendar.event.added", data: { id: "evt-added", platform: "luma" } }),
          ),
        ),
      ).toEqual({ result: "associated" });
      expect(lumaRequests).toContain("/v1/events/get?event_id=evt-added");
      expect(
        await Effect.runPromise(
          discovery.receiveLumaWebhook(
            signed({ type: "calendar.event.added", data: { id: "cev-x", platform: "external" } }),
          ),
        ),
      ).toEqual({ result: "ignored" });
    });

    expect(
      await squashError(layer, ({ discovery }) =>
        discovery.backfillLumaPlaceEvents({ userId: "member", user: { role: "user" } } as never),
      ),
    ).toMatchObject({ code: "FORBIDDEN" });
    expect(
      await run(layer, ({ discovery }) =>
        discovery.backfillLumaPlaceEvents({ userId: "admin", user: { role: "admin" } } as never),
      ),
    ).toEqual({ imported: 2, updated: 1, unmatched: 1, skipped: 1 });

    await run(layer, async ({ discovery, db }) => {
      const rows = await db.select().from(discoveryActivities);
      expect(rows.map((row) => row.data.title).sort()).toEqual([
        "Added event",
        "Past meetup",
        "Remote",
      ]);
      expect(rows.find((row) => row.data.title === "Past meetup")?.placeId).toBe(
        ids.places.chicago,
      );
      expect(await eventIdsFor(discovery, ids.nodes.usa)).toEqual(["Added event"]);
    });
  });

  it("shows a community's own import once when the main calendar lists the same event", async () => {
    const layer = freshLayer();
    const ids = await run(layer, ({ db }) => seed(db));
    await run(layer, async ({ discovery, db }) => {
      const own = crypto.randomUUID();
      await db.insert(discoveryActivities).values({
        id: own,
        ownerNodeId: ids.nodes.chicago,
        canonicalUrl: "https://luma.com/chicago-builders",
        data: {
          id: own,
          ownerNodeId: ids.nodes.chicago,
          nodeIds: [ids.nodes.chicago],
          kind: "event",
          title: "Chicago builders night (community calendar)",
          summary: "",
          url: "https://luma.com/chicago-builders",
          source: "Luma · Chicago",
          publishedAt: "2026-11-01T12:00:00.000Z",
          startsAt: "2099-01-10T23:00:00.000Z",
          endsAt: "2099-01-11T01:00:00.000Z",
          timezone: "America/Chicago",
          venue: "Chicago",
          status: "published",
          luma: {
            calendarId: "cal-chicago",
            eventId: "evt-chicago",
          },
        },
      });
      await Effect.runPromise(
        discovery.receiveLumaWebhook(signed({ type: "event.created", data: lumaEvent() })),
      );
      const expected = ["Chicago builders night (community calendar)"];
      expect(await eventIdsFor(discovery, ids.nodes.chicago)).toEqual(expected);
      expect(await eventIdsFor(discovery, ids.nodes.usa)).toEqual(expected);
      expect(await eventIdsFor(discovery, ids.nodes.nyc)).toEqual([]);
      await db.delete(discoveryActivities).where(eq(discoveryActivities.id, own));
    });
  });

  it("keeps a cancellation that arrives before the event is stored", async () => {
    const layer = freshLayer();
    const ids = await run(layer, ({ db }) => seed(db));
    lumaEvents.set("evt-chicago", lumaEvent());
    expect(
      await run(layer, ({ discovery }) =>
        discovery.receiveLumaWebhook(signed({ type: "event.canceled", data: lumaEvent() })),
      ),
    ).toEqual({ result: "removed" });
    await run(layer, async ({ discovery, db }) => {
      await Effect.runPromise(
        discovery.receiveLumaWebhook(signed({ type: "event.created", data: lumaEvent() })),
      );
      const rows = await db.select().from(discoveryActivities);
      expect(rows).toHaveLength(1);
      expect(rows[0]?.data.status).toBe("cancelled");
      expect(await eventIdsFor(discovery, ids.nodes.chicago)).toEqual([]);
      expect(await eventIdsFor(discovery, ids.nodes.usa)).toEqual([]);
    });
  });

  it("lets communities use a link the main calendar already has", async () => {
    const layer = freshLayer();
    const ids = await run(layer, ({ db }) => seed(db));
    const admin = { userId: "admin", user: { role: "admin" } } as never;
    const event = (ownerNodeId: string, title: string) => ({
      ownerNodeId,
      nodeIds: [ownerNodeId],
      kind: "event" as const,
      title,
      summary: "",
      url: "https://lu.ma/chicago-builders",
      source: "Luma",
      publishedAt: "2026-11-01T12:00:00.000Z",
      startsAt: "2099-01-10T23:00:00.000Z",
      endsAt: "2099-01-11T01:00:00.000Z",
      timezone: "America/Chicago",
      venue: "Chicago",
      status: "published" as const,
    });
    await run(layer, ({ discovery }) =>
      discovery.receiveLumaWebhook(signed({ type: "event.created", data: lumaEvent() })),
    );
    const saved = await run(layer, ({ discovery }) =>
      discovery.saveActivity(event(ids.nodes.chicago, "Chicago night"), admin),
    );
    expect(
      await run(layer, ({ discovery }) =>
        discovery.saveActivity(
          { ...event(ids.nodes.chicago, "Chicago night"), id: saved.id, status: "cancelled" },
          admin,
        ),
      ),
    ).toMatchObject({ id: saved.id, status: "cancelled" });
    expect(
      await squashError(layer, ({ discovery }) =>
        discovery.saveActivity(event(ids.nodes.nyc, "Copy"), admin),
      ),
    ).toMatchObject({ code: "BAD_REQUEST" });
  });

  it("keeps the main calendar out of community calendar pickers", async () => {
    const layer = freshLayer();
    const ids = await run(layer, ({ db }) => seed(db));
    const admin = { userId: "admin", user: { role: "admin" } } as never;
    expect(
      await run(layer, ({ discovery }) => discovery.lumaCalendars(ids.nodes.chicago, admin)),
    ).toMatchObject({ calendars: [] });
    expect(
      await squashError(layer, ({ discovery }) =>
        discovery.importLuma({ nodeId: ids.nodes.chicago, calendarId: MAIN_CALENDAR }, admin),
      ),
    ).toMatchObject({ code: "BAD_REQUEST" });
  });

  it("returns events whose rolled-up communities pass 30", () => {
    const nodeIds = Array.from({ length: 32 }, () => crypto.randomUUID());
    const parsed = publicActivitySchema.safeParse({
      id: crypto.randomUUID(),
      ownerNodeId: nodeIds[0],
      nodeIds,
      kind: "event",
      title: "Shared everywhere",
      summary: "",
      url: "https://luma.com/shared",
      source: "Luma",
      publishedAt: "2026-11-01T12:00:00.000Z",
      startsAt: "2099-01-10T23:00:00.000Z",
      endsAt: "2099-01-11T01:00:00.000Z",
      timezone: "UTC",
      venue: "Online",
      status: "published",
    });
    expect(parsed.success).toBe(true);
  });

  it("is unavailable until a main calendar and webhook secret are configured", async () => {
    const temp = createTempDb("api-luma-unconfigured-");
    const database = DatabaseLive(temp.url);
    const layer = DiscoveryLive({}).pipe(
      Layer.provide(database),
      Layer.provide(
        Layer.succeed(GeocodeTag, {
          geocode: () => Effect.succeed({ ok: false as const, reason: "unavailable" as const }),
          resetForTests: Effect.void,
        }),
      ),
      Layer.provideMerge(database),
      Layer.provide(Layer.succeed(PluginIdTag, "api")),
    ) as Layer.Layer<DiscoveryTag | DatabaseTag, DatabaseError, never>;
    try {
      expect(
        await squashError(layer, ({ discovery }) =>
          discovery.receiveLumaWebhook(signed({ type: "event.created", data: lumaEvent() })),
        ),
      ).toMatchObject({ code: "NOT_FOUND" });
    } finally {
      temp.cleanup();
    }
  });
});

describe("Luma triage and place-event reports", () => {
  const admin = { userId: "admin", user: { role: "admin" } } as never;
  const owner = (organizationId: string) =>
    ({
      userId: "chicago-owner",
      user: { role: "user" },
      organization: { activeOrganizationId: organizationId, member: { role: "owner" } },
    }) as never;
  const report = {
    format: "irl" as const,
    socialLinks: ["https://example.com/post"],
    focus: "crypto" as const,
    audiences: ["developers" as const],
    audienceOther: "",
    theme: "A hands-on build night",
    attendees: 42,
    slideLinks: [],
    kpis: ["40 attendees", "12 new members", ""] as [string, string, string],
    wentWell: "Great energy",
    improvements: "Start on time",
    talentAfter: "Follow-up office hours",
    talentDuring: "Mentors at each table",
    materialsNeeded: "",
    hadPartners: false,
    partners: "",
    nextActions: "Plan the next meetup",
    insights: "",
    mediaLinks: [],
  };
  const online = (overrides: Record<string, unknown> = {}) =>
    lumaEvent({
      id: "evt-online",
      name: "Online call",
      url: "https://luma.com/online-call",
      location_type: "zoom",
      coordinate: null,
      geo_address_json: null,
      ...overrides,
    });

  it("lists unmatched events for admins and keeps a manual place until the venue changes", async () => {
    const layer = freshLayer();
    const ids = await run(layer, ({ db }) => seed(db));
    await run(layer, async ({ discovery, db }) => {
      await Effect.runPromise(
        discovery.receiveLumaWebhook(signed({ type: "event.created", data: online() })),
      );
      await Effect.runPromise(
        discovery.receiveLumaWebhook(signed({ type: "event.created", data: lumaEvent() })),
      );
      await expect(
        Effect.runPromise(
          discovery.lumaTriage({ userId: "someone", user: { role: "user" } } as never),
        ),
      ).rejects.toMatchObject({ code: "FORBIDDEN" });
      const triage = await Effect.runPromise(discovery.lumaTriage(admin));
      expect(triage.events.map((event) => event.title)).toEqual(["Online call"]);
      const [unmatched] = triage.events;

      await expect(
        Effect.runPromise(
          discovery.associateLumaEvent(
            { activityId: unmatched!.id, placeId: ids.places.chicago },
            owner("org-x"),
          ),
        ),
      ).rejects.toMatchObject({ code: "FORBIDDEN" });
      await expect(
        Effect.runPromise(
          discovery.associateLumaEvent(
            { activityId: unmatched!.id, placeId: crypto.randomUUID() },
            admin,
          ),
        ),
      ).rejects.toMatchObject({ code: "NOT_FOUND" });
      expect(
        await Effect.runPromise(
          discovery.associateLumaEvent(
            { activityId: unmatched!.id, placeId: ids.places.chicago },
            admin,
          ),
        ),
      ).toMatchObject({ placeId: ids.places.chicago, luma: { placeMatch: "manual" } });
      expect((await Effect.runPromise(discovery.lumaTriage(admin))).events).toEqual([]);
      expect((await eventIdsFor(discovery, ids.nodes.chicago)).sort()).toEqual([
        "Chicago builders night",
        "Online call",
      ]);
      expect(await eventIdsFor(discovery, ids.nodes.usa)).toContain("Online call");
      expect(await eventIdsFor(discovery, ids.nodes.nyc)).toEqual([]);

      await Effect.runPromise(
        discovery.receiveLumaWebhook(
          signed({ type: "event.updated", data: online({ name: "Online call (renamed)" }) }),
        ),
      );
      const [kept] = await db
        .select()
        .from(discoveryActivities)
        .where(eq(discoveryActivities.id, unmatched!.id));
      expect(kept).toMatchObject({
        placeId: ids.places.chicago,
        data: { title: "Online call (renamed)", luma: { placeMatch: "manual" } },
      });

      await Effect.runPromise(
        discovery.receiveLumaWebhook(
          signed({
            type: "event.updated",
            data: online({
              location_type: "offline",
              coordinate: { latitude: 40.71, longitude: -74 },
              geo_address_json: { city: "New York", region: "New York", country: "United States" },
            }),
          }),
        ),
      );
      const [moved] = await db
        .select()
        .from(discoveryActivities)
        .where(eq(discoveryActivities.id, unmatched!.id));
      expect(moved).toMatchObject({
        placeId: ids.places.nyc,
        data: { luma: { placeMatch: "coordinate" } },
      });

      await Effect.runPromise(
        discovery.receiveLumaWebhook(signed({ type: "event.updated", data: online() })),
      );
      expect((await Effect.runPromise(discovery.lumaTriage(admin))).events).toHaveLength(1);
      await Effect.runPromise(
        discovery.receiveLumaWebhook(signed({ type: "event.canceled", data: online() })),
      );
      expect((await Effect.runPromise(discovery.lumaTriage(admin))).events).toEqual([]);
    });
  });

  it("lets the place's community report a main-calendar event and keeps the report", async () => {
    const layer = freshLayer();
    const ids = await run(layer, ({ db }) => seed(db));
    const past = lumaEvent({
      id: "evt-past",
      name: "Past Chicago meetup",
      start_at: "2026-01-10T23:00:00Z",
      end_at: "2026-01-11T01:00:00Z",
      created_at: "2025-12-01T12:00:00Z",
    });
    await run(layer, async ({ discovery, db }) => {
      await db.update(tenants).set({ orgId: "org-chicago" }).where(eq(tenants.name, "chicago"));
      await db.update(tenants).set({ orgId: "org-usa" }).where(eq(tenants.name, "usa"));
      await Effect.runPromise(
        discovery.receiveLumaWebhook(signed({ type: "event.created", data: past })),
      );
      const [row] = await db.select().from(discoveryActivities);
      const chicagoEvents = await Effect.runPromise(
        discovery.activities(ids.nodes.chicago, owner("org-chicago")),
      );
      expect(chicagoEvents).toEqual([
        expect.objectContaining({ id: row!.id, ownerNodeId: null, nodeIds: [ids.nodes.chicago] }),
      ]);
      expect(
        await Effect.runPromise(discovery.activities(ids.nodes.usa, owner("org-usa"))),
      ).toEqual([]);

      await expect(
        Effect.runPromise(
          discovery.saveEventReport({ activityId: row!.id, report }, owner("org-usa")),
        ),
      ).rejects.toMatchObject({ code: "FORBIDDEN" });
      const saved = await Effect.runPromise(
        discovery.saveEventReport({ activityId: row!.id, report }, owner("org-chicago")),
      );
      expect(saved).toMatchObject({ activityId: row!.id, report: { attendees: 42 } });
      expect(
        await Effect.runPromise(discovery.eventReport(row!.id, owner("org-chicago"))),
      ).toMatchObject({ canEdit: true, report: { activityId: row!.id } });
      expect(
        await Effect.runPromise(
          discovery.eventReportStatuses(ids.nodes.chicago, owner("org-chicago")),
        ),
      ).toEqual([expect.objectContaining({ activityId: row!.id })]);
      const adminEvents = await Effect.runPromise(discovery.adminEvents(admin));
      expect(adminEvents).toEqual([
        expect.objectContaining({
          id: row!.id,
          nodeId: ids.nodes.chicago,
          nodeName: "Chicago",
          organizationId: "org-chicago",
          reportSubmittedAt: saved.submittedAt,
        }),
      ]);

      await Effect.runPromise(
        discovery.receiveLumaWebhook(
          signed({ type: "event.updated", data: { ...past, visibility: "private" } }),
        ),
      );
      const [kept] = await db.select().from(discoveryActivities);
      expect(kept).toMatchObject({ id: row!.id, data: { status: "draft" } });
      expect(await Effect.runPromise(discovery.activity(row!.id))).toBeNull();
      expect(await Effect.runPromise(discovery.adminEvents(admin))).toEqual([]);
      expect(
        await Effect.runPromise(discovery.activities(ids.nodes.chicago, owner("org-chicago"))),
      ).toEqual([expect.objectContaining({ id: row!.id, status: "draft" })]);

      await Effect.runPromise(
        discovery.receiveLumaWebhook(
          signed({
            type: "event.updated",
            data: {
              ...past,
              coordinate: { latitude: 40.71, longitude: -74 },
              geo_address_json: { city: "New York", region: "New York", country: "United States" },
            },
          }),
        ),
      );
      const [back] = await db.select().from(discoveryActivities);
      expect(back).toMatchObject({ placeId: ids.places.nyc, data: { status: "published" } });
      expect(
        await Effect.runPromise(discovery.activities(ids.nodes.chicago, owner("org-chicago"))),
      ).toEqual([expect.objectContaining({ id: row!.id, status: "published" })]);
      expect(
        await Effect.runPromise(discovery.eventReport(row!.id, owner("org-chicago"))),
      ).toMatchObject({ canEdit: true });
      expect(await Effect.runPromise(discovery.adminEvents(admin))).toEqual([
        expect.objectContaining({ id: row!.id, nodeId: ids.nodes.chicago }),
      ]);
    });
  });

  it("skips inactive communities when choosing who reports a main-calendar event", async () => {
    const layer = freshLayer();
    const ids = await run(layer, ({ db }) => seed(db));
    const past = lumaEvent({
      id: "evt-suspended",
      name: "Past meetup under a suspended city",
      start_at: "2026-01-10T23:00:00Z",
      end_at: "2026-01-11T01:00:00Z",
      created_at: "2025-12-01T12:00:00Z",
    });
    await run(layer, async ({ discovery, db }) => {
      await db.update(tenants).set({ status: "suspended" }).where(eq(tenants.name, "chicago"));
      await db.update(tenants).set({ orgId: "org-usa" }).where(eq(tenants.name, "usa"));
      await Effect.runPromise(
        discovery.receiveLumaWebhook(signed({ type: "event.created", data: past })),
      );
      const [row] = await db.select().from(discoveryActivities);
      expect(
        await Effect.runPromise(discovery.activities(ids.nodes.usa, owner("org-usa"))),
      ).toEqual([expect.objectContaining({ id: row!.id })]);
      expect(await Effect.runPromise(discovery.adminEvents(admin))).toEqual([
        expect.objectContaining({ id: row!.id, nodeId: ids.nodes.usa }),
      ]);
    });
  });
});

describe("main-calendar events in monthly reports", () => {
  const admin = { userId: "admin", user: { id: "admin", role: "admin" } } as never;
  const owner = (organizationId: string) =>
    ({
      userId: "chicago-owner",
      user: { id: "chicago-owner", role: "user", name: "Owner" },
      organization: { activeOrganizationId: organizationId, member: { role: "owner" } },
    }) as never;
  const noExternal = () => Effect.succeed({ checkIns: 0, joins: 0, newMembers: 0 });
  const report = {
    format: "irl" as const,
    socialLinks: ["https://example.com/post"],
    focus: "crypto" as const,
    audiences: ["developers" as const],
    audienceOther: "",
    theme: "A hands-on build night",
    attendees: 42,
    slideLinks: [],
    kpis: ["40 attendees", "12 new members", ""] as [string, string, string],
    wentWell: "Great energy",
    improvements: "Start on time",
    talentAfter: "Follow-up office hours",
    talentDuring: "Mentors at each table",
    materialsNeeded: "",
    hadPartners: false,
    partners: "",
    nextActions: "Plan the next meetup",
    insights: "",
    mediaLinks: [],
  };
  const november = (overrides: Record<string, unknown> = {}) =>
    lumaEvent({
      id: "evt-nov",
      name: "November Chicago meetup",
      start_at: "2026-11-10T23:00:00Z",
      end_at: "2026-11-11T01:00:00Z",
      created_at: "2026-10-20T12:00:00Z",
      ...overrides,
    });

  async function activate(db: Database) {
    await db.update(tenants).set({ orgId: "org-chicago" }).where(eq(tenants.name, "chicago"));
    await db.update(tenants).set({ orgId: "org-usa" }).where(eq(tenants.name, "usa"));
    await db.update(tenants).set({ orgId: "org-nyc" }).where(eq(tenants.name, "nyc"));
    await db.update(nodes).set({ activatedAt: new Date("2026-10-01T00:00:00Z") });
  }

  async function inDecember(work: () => Promise<void>) {
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(new Date("2026-12-10T12:00:00Z"));
    try {
      await work();
    } finally {
      vi.useRealTimers();
    }
  }

  async function novemberNumbers(discovery: DiscoveryService, nodeId: string, org: string) {
    const monthly = await Effect.runPromise(
      discovery.monthlyReport({ nodeId, month: "2026-11" }, owner(org), noExternal),
    );
    const rows = await Effect.runPromise(discovery.adminMonthlyReports("2026-11", admin));
    return {
      eventsHeld: monthly.stats?.eventsHeld,
      events: rows.find((row) => row.organizationId === org)?.events,
    };
  }

  it("counts a main-calendar event the community reported in its monthly numbers", async () => {
    const layer = freshLayer();
    const ids = await run(layer, ({ db }) => seed(db));
    await run(layer, async ({ discovery, db }) => {
      await activate(db);
      await Effect.runPromise(
        discovery.receiveLumaWebhook(signed({ type: "event.created", data: november() })),
      );
      await inDecember(async () => {
        const [row] = await db.select().from(discoveryActivities);
        await Effect.runPromise(
          discovery.saveEventReport({ activityId: row!.id, report }, owner("org-chicago")),
        );
        expect(await Effect.runPromise(discovery.adminEvents(admin))).toEqual([
          expect.objectContaining({ id: row!.id, organizationId: "org-chicago" }),
        ]);
        expect(await novemberNumbers(discovery, ids.nodes.chicago, "org-chicago")).toEqual({
          eventsHeld: 1,
          events: { ended: 1, reported: 1, toReview: 1 },
        });
        const saved = await Effect.runPromise(
          discovery.saveMonthlyReport(
            { nodeId: ids.nodes.chicago, month: "2026-11", notes: "A good month" },
            owner("org-chicago"),
            noExternal,
          ),
        );
        expect(saved.stats).toMatchObject({ eventsHeld: 1 });
        expect(await novemberNumbers(discovery, ids.nodes.usa, "org-usa")).toEqual({
          eventsHeld: 0,
          events: { ended: 0, reported: 0, toReview: 0 },
        });
      });
    });
  });

  it("counts an event once when the community owns it and the main calendar lists it", async () => {
    const layer = freshLayer();
    const ids = await run(layer, ({ db }) => seed(db));
    await run(layer, async ({ discovery, db }) => {
      await activate(db);
      const own = crypto.randomUUID();
      await db.insert(discoveryActivities).values({
        id: own,
        ownerNodeId: ids.nodes.chicago,
        canonicalUrl: "https://luma.com/evt-nov",
        data: {
          id: own,
          ownerNodeId: ids.nodes.chicago,
          nodeIds: [ids.nodes.chicago],
          kind: "event",
          title: "November Chicago meetup (community calendar)",
          summary: "",
          url: "https://luma.com/evt-nov",
          source: "Luma · Chicago",
          publishedAt: "2026-10-20T12:00:00.000Z",
          startsAt: "2026-11-10T23:00:00.000Z",
          endsAt: "2026-11-11T01:00:00.000Z",
          timezone: "America/Chicago",
          venue: "Chicago",
          status: "published",
          luma: { calendarId: "cal-chicago", eventId: "evt-nov" },
        },
      });
      await Effect.runPromise(
        discovery.receiveLumaWebhook(signed({ type: "event.created", data: november() })),
      );
      expect(await db.select().from(discoveryActivities)).toHaveLength(2);
      await inDecember(async () => {
        await Effect.runPromise(
          discovery.saveEventReport({ activityId: own, report }, owner("org-chicago")),
        );
        expect(await novemberNumbers(discovery, ids.nodes.chicago, "org-chicago")).toEqual({
          eventsHeld: 1,
          events: { ended: 1, reported: 1, toReview: 1 },
        });
      });
    });
  });

  it("leaves another community's main-calendar event out of the monthly numbers", async () => {
    const layer = freshLayer();
    const ids = await run(layer, ({ db }) => seed(db));
    await run(layer, async ({ discovery, db }) => {
      await activate(db);
      await Effect.runPromise(
        discovery.receiveLumaWebhook(
          signed({
            type: "event.created",
            data: november({
              id: "evt-nyc",
              name: "November New York meetup",
              coordinate: { latitude: 40.71, longitude: -74 },
              geo_address_json: { city: "New York", region: "New York", country: "United States" },
            }),
          }),
        ),
      );
      const [row] = await db.select().from(discoveryActivities);
      expect(row).toMatchObject({ placeId: ids.places.nyc });
      await inDecember(async () => {
        expect(await novemberNumbers(discovery, ids.nodes.chicago, "org-chicago")).toEqual({
          eventsHeld: 0,
          events: { ended: 0, reported: 0, toReview: 0 },
        });
        expect(await novemberNumbers(discovery, ids.nodes.nyc, "org-nyc")).toEqual({
          eventsHeld: 1,
          events: { ended: 1, reported: 0, toReview: 0 },
        });
      });
    });
  });
});
