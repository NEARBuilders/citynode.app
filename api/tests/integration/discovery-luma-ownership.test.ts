import { Effect } from "effect";
import { afterAll, afterEach, expect, it, vi } from "vitest";
import { activateTestNode, daoContext, getPluginClient, orgContext, teardown } from "../setup";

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
        secrets: {
          ...original.default.config.secrets,
          LUMA_CALENDAR_API_KEYS: "chicago-key,malaysia-key",
        },
      },
    },
  };
});
afterEach(() => vi.unstubAllGlobals());
afterAll(teardown);

const calendars: Record<string, { id: string; name: string; eventId: string; url: string }> = {
  "chicago-key": {
    id: "cal-chicago",
    name: "NEAR Chicago",
    eventId: "evt-chicago",
    url: "https://luma.com/chicago-meetup",
  },
  "malaysia-key": {
    id: "cal-malaysia",
    name: "NEAR Malaysia",
    eventId: "evt-malaysia",
    url: "https://luma.com/malaysia-meetup",
  },
};

function stubLuma() {
  const realFetch = globalThis.fetch;
  vi.stubGlobal("fetch", async (input: Parameters<typeof fetch>[0], init?: RequestInit) => {
    const url = new URL(input instanceof Request ? input.url : String(input));
    if (url.origin !== "https://public-api.luma.com") return realFetch(input, init);
    const calendar = calendars[new Headers(init?.headers).get("x-luma-api-key") ?? ""];
    if (!calendar) return new Response("Unknown key", { status: 401 });
    if (url.pathname === "/v1/calendars/get")
      return Response.json({ id: calendar.id, name: calendar.name, url: "https://luma.com/x" });
    return Response.json({
      entries: [
        {
          id: calendar.eventId,
          platform: "luma",
          calendar_id: calendar.id,
          name: `${calendar.name} meetup`,
          url: calendar.url,
          start_at: "2027-01-01T12:00:00Z",
          end_at: "2027-01-01T14:00:00Z",
          created_at: "2026-09-01T12:00:00Z",
          timezone: "UTC",
          visibility: "public",
          location_visibility: "public",
          geo_address_json: { full_address: "Community hall", city_state: null },
        },
      ],
      has_more: false,
    });
  });
}

async function community(slug: string, orgId: string, accountId: string) {
  const provisioner = await getPluginClient(daoContext(`${slug}-owner`, orgId, accountId));
  const tenant = await provisioner.createTenant({ name: slug, accountId });
  const { node } = await activateTestNode({
    name: slug,
    slug,
    kind: "city",
    tenantId: tenant.id,
    orgId,
  });
  const organizer = await getPluginClient(orgContext(`${slug}-owner`, orgId));
  return { tenant, node, organizer };
}

it("keeps a Luma calendar with the community that connected it", async () => {
  stubLuma();
  const chicago = await community("ownership-chicago", "org-own-chicago", "own-chicago.near");
  const malaysia = await community("ownership-malaysia", "org-own-malaysia", "own-malaysia.near");

  const names = async (client: typeof chicago.organizer, nodeId: string) =>
    (await client.listDiscoveryLumaCalendars({ nodeId })).calendars.map((c) => c.id).sort();
  expect(await names(malaysia.organizer, malaysia.node.id)).toEqual([
    "cal-chicago",
    "cal-malaysia",
  ]);

  expect(
    await chicago.organizer.importDiscoveryLuma({
      nodeId: chicago.node.id,
      calendarId: "cal-chicago",
    }),
  ).toMatchObject({ imported: 1 });

  expect(await names(malaysia.organizer, malaysia.node.id)).toEqual(["cal-malaysia"]);
  expect(await names(chicago.organizer, chicago.node.id)).toEqual(["cal-chicago", "cal-malaysia"]);

  await expect(
    malaysia.organizer.importDiscoveryLuma({
      nodeId: malaysia.node.id,
      calendarId: "cal-chicago",
    }),
  ).rejects.toMatchObject({ code: "CONFLICT" });
  expect(
    (await malaysia.organizer.listDiscoveryActivities({ nodeId: malaysia.node.id })).filter(
      (activity) => activity.luma,
    ),
  ).toEqual([]);
  expect(
    await malaysia.organizer.listDiscoveryLumaCalendars({ nodeId: malaysia.node.id }),
  ).toMatchObject({ connection: null });

  expect(
    await chicago.organizer.importDiscoveryLuma({
      nodeId: chicago.node.id,
      calendarId: "cal-chicago",
    }),
  ).toMatchObject({ imported: 0, updated: 1 });

  const { node: secondChicagoNode } = await activateTestNode({
    name: "ownership-chicago-north",
    slug: "ownership-chicago-north",
    kind: "city",
    tenantId: chicago.tenant.id,
    orgId: "org-own-chicago",
  });
  expect(
    await chicago.organizer.importDiscoveryLuma({
      nodeId: secondChicagoNode.id,
      calendarId: "cal-chicago",
    }),
  ).toMatchObject({ imported: 1 });

  await chicago.organizer.disconnectDiscoveryLuma({ nodeId: chicago.node.id });
  await expect(
    malaysia.organizer.importDiscoveryLuma({
      nodeId: malaysia.node.id,
      calendarId: "cal-chicago",
    }),
  ).rejects.toMatchObject({ code: "CONFLICT" });
  await chicago.organizer.disconnectDiscoveryLuma({ nodeId: secondChicagoNode.id });

  expect(await names(malaysia.organizer, malaysia.node.id)).toEqual([
    "cal-chicago",
    "cal-malaysia",
  ]);
  expect(
    await malaysia.organizer.importDiscoveryLuma({
      nodeId: malaysia.node.id,
      calendarId: "cal-chicago",
    }),
  ).toMatchObject({ imported: 1 });
});
