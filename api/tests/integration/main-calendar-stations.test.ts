import { createHmac } from "node:crypto";
import { Effect } from "effect";
import { afterAll, afterEach, beforeAll, expect, it, vi } from "vitest";
import {
  activateTestNode,
  authedContext,
  daoContext,
  getPluginBaseUrl,
  getPluginClient,
  orgContext,
  teardown,
} from "../setup";

const SECRET = "whsec_station_fixture";

vi.mock("@/services/dao", () => ({
  verifyDaoMembership: vi.fn(() =>
    Effect.succeed({ isSputnikContract: true, isMember: true, policy: { roles: [] } }),
  ),
  parsePolicyGroupMembers: vi.fn(() => []),
  isExplicitDaoMember: vi.fn(() => true),
}));
vi.mock("../../plugin.dev", async (importOriginal) => {
  const original = await importOriginal<typeof import("../../plugin.dev")>();
  return {
    default: {
      ...original.default,
      config: {
        ...original.default.config,
        variables: { ...original.default.config.variables, lumaMainCalendarId: "cal-main" },
        secrets: {
          ...original.default.config.secrets,
          LUMA_WEBHOOK_SECRETS: "whsec_station_fixture",
          LUMA_CALENDAR_API_KEYS: "station-key",
        },
      },
    },
  };
});

type Code = { id: string; eventId: string; joined: Array<{ userId: string; createdAt: Date }> };
const codes: Code[] = [];
const created: Array<Record<string, unknown>> = [];
const ORG = "org-station-chicago";

function codeOutput(code: Code) {
  return {
    id: code.id,
    eventId: code.eventId,
    eventName: "Chicago meetup",
    teamId: "event-team",
    role: "member",
    maxUses: 300,
    usedCount: code.joined.length,
    expiresAt: null,
    revokedAt: null,
    createdAt: new Date(),
  };
}

const authStub = {
  client: (context: unknown) => ({
    createOnboardingCode: async (input: Record<string, unknown>) => {
      created.push(input);
      const code = { id: `code-${created.length}`, eventId: String(input.eventId), joined: [] };
      codes.push(code);
      return { ...codeOutput(code), code: "raw-code", expiresAt: input.expiresAt };
    },
    listOnboardingCodes: async (input: { eventId?: string }) =>
      codes.filter((code) => !input.eventId || code.eventId === input.eventId).map(codeOutput),
    getOnboardingStatus: async (input: { codeId: string }) => {
      const code = codes.find((candidate) => candidate.id === input.codeId)!;
      return {
        ...codeOutput(code),
        joined: code.joined.map((join) => ({ ...join, userName: null, accountId: null })),
      };
    },
    listOrganizations: async () =>
      (context as { userId?: string }).userId === "attendee"
        ? [{ id: ORG, name: "Station Chicago", slug: ORG, status: "active" }]
        : [],
  }),
  router: {},
};

const mainCalendarEvent = {
  platform: "luma",
  id: "evt-station-main",
  calendar_id: "cal-main",
  name: "Chicago meetup",
  url: "https://luma.com/station-chicago",
  start_at: "2099-02-01T18:00:00Z",
  end_at: "2099-02-01T21:00:00Z",
  created_at: "2026-11-01T12:00:00Z",
  timezone: "UTC",
  visibility: "public",
  location_visibility: "public",
  location_type: "zoom",
  meeting_url: "https://example.com/meeting",
  coordinate: null,
  geo_address_json: null,
};

async function deliver(payload: unknown) {
  const rawBody = JSON.stringify(payload);
  const timestamp = Math.floor(Date.now() / 1000);
  const signature = createHmac("sha256", SECRET).update(`${timestamp}.${rawBody}`).digest("hex");
  const response = await fetch(`${getPluginBaseUrl()}/api/webhooks/luma`, {
    method: "POST",
    headers: {
      "content-type": "application/json",
      "webhook-signature": `t=${timestamp},v1=${signature}`,
    },
    body: rawBody,
  });
  expect(response.status).toBe(200);
  return response.json();
}

beforeAll(async () => {
  await getPluginClient(undefined, { auth: authStub } as never);
}, 60_000);
afterEach(() => vi.unstubAllGlobals());
afterAll(teardown);

function organizer(org: string) {
  return getPluginClient({
    ...orgContext("station-organizer", org, "member"),
    reqHeaders: { cookie: "better-auth.session_token=organizer" },
  });
}

it("runs a station and counts its check-ins for a main-calendar event attributed to the community", async () => {
  const realFetch = globalThis.fetch;
  vi.stubGlobal("fetch", async (input: Parameters<typeof fetch>[0], init?: RequestInit) => {
    const url = new URL(input instanceof Request ? input.url : String(input));
    if (url.origin !== "https://public-api.luma.com") return realFetch(input, init);
    return Response.json(
      url.pathname === "/v1/calendars/get"
        ? { id: "cal-main", name: "Main", url: "https://luma.com/main" }
        : mainCalendarEvent,
    );
  });
  const provisioner = await getPluginClient(daoContext("station-owner", ORG, "station.near"));
  const tenant = await provisioner.createTenant({
    name: "Station Chicago",
    accountId: "station.near",
  });
  const { node, place } = await activateTestNode({
    name: "Station Chicago",
    slug: "station-chicago",
    kind: "city",
    tenantId: tenant.id,
    orgId: ORG,
  });

  expect(await deliver({ type: "event.created", data: mainCalendarEvent })).toEqual({
    result: "unmatched",
  });
  const admin = await getPluginClient(authedContext("station-admin", "admin"));
  const triaged = (await admin.listDiscoveryLumaTriage()).events.find(
    (event) => event.url === mainCalendarEvent.url,
  )!;
  await admin.associateDiscoveryLumaEvent({ activityId: triaged.id, placeId: place.id });

  const chicago = await organizer(ORG);
  const listed = (await chicago.listDiscoveryActivities({ nodeId: node.id })).find(
    (activity) => activity.id === triaged.id,
  );
  expect(listed).toMatchObject({ ownerNodeId: null, kind: "event" });

  const code = await chicago.createEventOnboardingCode({ eventId: triaged.id });
  expect(code.code).toBe("raw-code");
  expect(created.at(-1)).toMatchObject({
    organizationId: ORG,
    eventId: triaged.id,
    eventName: "Chicago meetup",
  });

  const outsider = await organizer("org-station-elsewhere");
  await expect(outsider.createEventOnboardingCode({ eventId: triaged.id })).rejects.toMatchObject({
    code: "FORBIDDEN",
  });

  codes
    .find((candidate) => candidate.eventId === triaged.id)!
    .joined.push({
      userId: "attendee",
      createdAt: new Date(),
    });
  await chicago.reconcileAttendance({ organizationId: ORG });
  const attendee = await getPluginClient(authedContext("attendee"));
  const record = await attendee.getMyAttendance({ organizationId: ORG });
  expect(record.events).toEqual([
    expect.objectContaining({ organizationId: ORG, eventId: triaged.id }),
  ]);
  expect(record.unclassified).toEqual([]);

  const drops = await admin.getShardDogDrops({ organizationId: ORG });
  expect(drops.events.map((event) => event.eventId)).not.toContain(triaged.id);
});
