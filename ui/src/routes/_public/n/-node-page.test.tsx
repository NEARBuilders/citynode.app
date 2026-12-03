// @vitest-environment jsdom
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import {
  createMemoryHistory,
  createRootRouteWithContext,
  createRoute,
  createRouter,
  Outlet,
  RouterProvider,
  redirect,
} from "@tanstack/react-router";
import { cleanup, fireEvent, screen } from "@testing-library/react";
import { Near } from "near-kit";
import { afterEach, expect, it, vi } from "vitest";
import { TooltipProvider } from "@/components/ui/tooltip";
import { render } from "@/i18n/test-render";
import { createApiClient } from "@/lib/api";
import { createAuthClient, type SessionData, sessionQueryOptions } from "@/lib/auth";
import { teamWorkspaceQueryKey } from "@/lib/team-workspace";
import { Route as StakeRoute } from "../stake";
import { Route } from "./$slug";

const parent = {
  id: "00000000-0000-4000-8000-000000000001",
  parentId: null,
  tenantId: "tenant",
  slug: "illinois",
  name: "Illinois",
  kind: "state",
  metadata: {},
  createdAt: "2026-01-01T00:00:00.000Z",
  updatedAt: "2026-01-01T00:00:00.000Z",
};
const child = {
  ...parent,
  id: "00000000-0000-4000-8000-000000000002",
  parentId: parent.id,
  slug: "chicago",
  name: "Chicago",
  kind: "city",
};
const validator = {
  id: "pool",
  nodeId: parent.id,
  accountId: "illinois.poolv1.near",
  protocol: "near",
  network: "mainnet",
  role: "official",
  isDefault: true,
  metadata: {},
  createdAt: parent.createdAt,
  updatedAt: parent.updatedAt,
};
const clients: QueryClient[] = [];
const memberCounts = new Map<string, { count: number | null; observedAt: string | null }>();
const listings = new Map<string, Record<string, unknown> | "fail">();
const nodeDaos = new Map<string, string>();
const collectibles = new Map<string, Record<string, unknown>[] | "fail">();
const joinStates = new Map<string, { joinable: boolean; member: boolean }>();

afterEach(() => {
  cleanup();
  for (const client of clients.splice(0)) client.clear();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  memberCounts.clear();
  listings.clear();
  nodeDaos.clear();
  collectibles.clear();
  joinStates.clear();
});

function communityBuilders(path: string, overrides: Record<string, unknown> = {}) {
  return {
    path,
    baseUrl: "https://nearbuilders.example",
    status: "ok",
    builders: { items: [], total: 0, url: "https://nearbuilders.example/builders" },
    projects: { items: [], total: 0, url: "https://nearbuilders.example/projects" },
    ...overrides,
  };
}

function mockApi(
  nodes = [parent, child],
  ownPoolNodeId?: string,
  nearbuilders: (nodeId: string) => unknown = () => null,
) {
  vi.stubGlobal("scrollTo", vi.fn());
  vi.spyOn(Near.prototype, "view").mockImplementation((_contractId, method) => {
    const values: Record<string, unknown> = {
      get_total_staked_balance: "1000000000000000000000000",
      get_reward_fee_fraction: { numerator: 5, denominator: 100 },
      get_number_of_accounts: 1,
      get_accounts: [{ account_id: "staker.near", staked_balance: "1000000000000000000000000" }],
    };
    return Promise.resolve(values[method] ?? null);
  });
  vi.stubGlobal(
    "fetch",
    vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = new URL(input instanceof Request ? input.url : String(input));
      const requestBody =
        init?.body ?? (input instanceof Request ? await input.clone().text() : undefined);
      const body = JSON.parse(
        typeof requestBody === "string" ? requestBody : (url.searchParams.get("data") ?? "{}"),
      );
      if (url.pathname === "/api/auth/get-session") return Response.json(null);
      const args = body.json ?? {};
      const method = url.pathname.split("/").at(-1);
      switch (method) {
        case "resolveNodeBySlug": {
          const node = nodes.find((entry) => entry.slug === args.slug);
          return Response.json({ json: node ?? null });
        }
        case "listChildren":
          return Response.json({ json: nodes.filter((entry) => entry.parentId === args.nodeId) });
        case "listValidatorsByNode": {
          const node = nodes.find((entry) => entry.id === args.nodeId);
          const ownsPool = !!node && (node.id === ownPoolNodeId || node.parentId === null);
          return Response.json({ json: ownsPool ? [{ ...validator, nodeId: node.id }] : [] });
        }
        case "listNodeAncestors": {
          const chain = [];
          let current = nodes.find((entry) => entry.id === args.nodeId);
          while (current?.parentId) {
            const parentId: string = current.parentId;
            current = nodes.find((entry) => entry.id === parentId);
            if (current) chain.push(current);
          }
          return Response.json({ json: chain });
        }
        case "getNodeMemberCount":
          return Response.json({
            json: memberCounts.get(args.nodeId) ?? { count: null, observedAt: null },
          });
        case "getNodeDao": {
          const daoAccountId = nodeDaos.get(args.nodeId) ?? null;
          return Response.json({
            json: { daoAccountId, network: daoAccountId ? "mainnet" : null },
          });
        }
        case "getDiscoveryNode": {
          const listing = listings.get(args.nodeId);
          if (listing === "fail") return Response.json({ json: null }, { status: 500 });
          return Response.json({ json: listing ?? null });
        }
        case "getNodeCollectibles": {
          const items = collectibles.get(args.nodeId);
          if (items === "fail") return Response.json({ json: null }, { status: 500 });
          return Response.json({ json: { collectibles: items ?? [] } });
        }
        case "getCommunityJoinState":
          return Response.json({
            json: joinStates.get(args.nodeId) ?? { joinable: false, member: false },
          });
        case "listOrganizations":
          return Response.json({ json: [] });
        case "getCommunityBuilders":
          return Response.json({ json: nearbuilders(args.nodeId) });
        case "getNode":
          return Response.json({ json: nodes.find((entry) => entry.id === args.nodeId) ?? null });
        case "getSubtree":
          return Response.json({
            json: nodes
              .filter((entry) => entry.id === args.nodeId)
              .map((entry) => ({ ...entry, validators: [] })),
          });
        default:
          throw new Error(`Unexpected API call: ${method}`);
      }
    }),
  );
}

async function showNode(url: string, signedIn = false, allowedAreas: string[] | null = null) {
  const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  clients.push(queryClient);
  if (allowedAreas)
    queryClient.setQueryData(teamWorkspaceQueryKey, {
      teams: [],
      activeTeam: { id: "team", name: "Team", areas: allowedAreas },
      allowedAreas,
    });
  if (signedIn)
    queryClient.setQueryData(["session"], {
      user: { id: "preview-user" },
      session: { id: "preview-session" },
    });
  const context = {
    apiClient: createApiClient({ hostUrl: "http://localhost", rpcBase: "/api/rpc" }, new Headers()),
    queryClient,
    runtimeConfig: {
      env: "development",
      account: "base.near",
      networkId: "mainnet",
      assetsUrl: "http://localhost/assets",
      apiBase: "/api",
      rpcBase: "/api/rpc",
      hostUrl: "http://localhost",
      runtime: {
        accountId: "base.near",
        gatewayId: "citynode.app",
        runtimeBasePath: "/",
        title: "City Nodes",
        description: "",
        hostUrl: "http://localhost",
      },
    },
    authClient: createAuthClient({
      runtimeConfig: {
        hostUrl: "http://localhost",
        auth: {
          name: "auth",
          url: "http://localhost",
          entry: "remoteEntry.js",
          variables: { siwn: { recipient: "citynode.app" } },
        },
      },
    }),
  };
  const root = createRootRouteWithContext<typeof context>()({ component: Outlet });
  const routeOptions = {
    ...Route.options,
    getParentRoute: () => root,
    path: "/n/$slug",
    id: undefined,
  };
  const stakeOptions = {
    ...StakeRoute.options,
    getParentRoute: () => root,
    path: "/stake",
    id: undefined,
  };
  const route = Route.update(routeOptions);
  const stakeRoute = StakeRoute.update(stakeOptions);
  const loginRoute = createRoute({
    getParentRoute: () => root,
    path: "/login",
    beforeLoad: ({ context: ctx, search }) => {
      const target = (search as { redirect?: string }).redirect ?? "/dashboard";
      const session = ctx.queryClient.getQueryData<SessionData>(
        sessionQueryOptions(ctx.authClient).queryKey,
      );
      if (session?.user) {
        throw redirect({ to: target });
      }
    },
  });
  const dashboardRoute = createRoute({ getParentRoute: () => root, path: "/dashboard" });
  const router = createRouter({
    routeTree: root.addChildren([route, stakeRoute, loginRoute, dashboardRoute]),
    history: createMemoryHistory({ initialEntries: [url] }),
    context,
    defaultPendingMinMs: 0,
  });
  await router.load();
  render(
    <QueryClientProvider client={queryClient}>
      <TooltipProvider>
        <RouterProvider router={router} />
      </TooltipProvider>
    </QueryClientProvider>,
  );
  return router;
}

it("opens a child node directly and renders its inherited pool and live metrics", async () => {
  mockApi();
  await showNode("/n/chicago");
  expect(await screen.findByRole("heading", { name: "Chicago", level: 1 })).toBeTruthy();
  expect(await screen.findByText("Chicago uses the validator from Illinois.")).toBeTruthy();
  expect(await screen.findAllByText("1 NEAR")).toHaveLength(2);
  expect(screen.getByRole("heading", { name: "illinois.poolv1.near" })).toBeTruthy();
  expect(screen.queryByText("Node not found.")).toBeNull();
});

it("preserves the selected node when returning from sign-in", async () => {
  mockApi([parent, child], child.id);
  await showNode(`/login?redirect=${encodeURIComponent(`/stake?nodeId=${child.id}`)}`, true);
  expect(await screen.findByRole("heading", { level: 1, name: /Stake.*Chicago/ })).toBeTruthy();
});

it("lets anonymous visitors browse a pool and asks them to sign in to stake", async () => {
  mockApi([parent, child], child.id);
  await showNode(`/stake?nodeId=${child.id}`);
  expect(await screen.findByRole("heading", { level: 1, name: /Stake.*Chicago/ })).toBeTruthy();
  const signIn = await screen.findByTestId("stake.sign-in");
  const destination = new URL(signIn.getAttribute("href") ?? "", "http://localhost");
  expect(destination.pathname).toBe("/login");
  expect(destination.searchParams.get("redirect")).toBe(`/stake?nodeId=${child.id}`);
  expect(screen.queryByTestId("stake.connect-wallet")).toBeNull();
});

it.each([
  ["stake"],
  ["events"],
  ["finance"],
  ["node-operations"],
])("keeps signed-in members of an active %s team on the staking page", async (area) => {
  mockApi([parent, child], child.id);
  const router = await showNode(`/stake?nodeId=${child.id}`, true, [area]);
  expect(router.state.location.pathname).toBe("/stake");
  expect(await screen.findByTestId("stake.connect-wallet")).toBeTruthy();
  expect(screen.queryByTestId("stake.sign-in")).toBeNull();
});

it("navigates from a parent to the child's overview by its place slug", async () => {
  mockApi();
  await showNode("/n/illinois");
  const link = await screen.findByRole("link", { name: /Chicago chicago.citynode.app/ });
  expect(link.getAttribute("href")).toBe("/n/chicago");
  fireEvent.click(link);
  expect(await screen.findByRole("heading", { name: "Chicago", level: 1 })).toBeTruthy();
  expect(await screen.findByText("Chicago uses the validator from Illinois.")).toBeTruthy();
});

it("links the header stake action to the same-origin stake page", async () => {
  mockApi([parent, child], child.id);
  await showNode("/n/chicago");
  const stake = await screen.findByTestId("node-page.stake-button");
  expect(stake.getAttribute("href")).toBe(`/stake?nodeId=${child.id}`);
});

it("offers a way back to Explore when the community does not exist", async () => {
  mockApi();
  await showNode("/n/atlantis");
  expect(await screen.findByRole("heading", { name: "Community not found" })).toBeTruthy();
  expect(screen.getByTestId("node-page.back-to-explore").getAttribute("href")).toBe("/explore");
});

it("lists builders and projects tagged with a nested community, linking to nearbuilders.org", async () => {
  mockApi([parent, child], child.id, (nodeId) =>
    nodeId === child.id
      ? communityBuilders("illinois/chicago", {
          builders: {
            items: [
              {
                nearAccount: "ada.testnet",
                name: "Ada Example",
                url: "https://nearbuilders.example/builders/ada.testnet",
              },
            ],
            total: 9,
            url: "https://nearbuilders.example/builders",
          },
          projects: {
            items: [
              {
                title: "Lakeside Tools",
                description: "Tools for the lake.",
                logoUrl: null,
                url: "https://nearbuilders.example/projects/project/lakeside-tools",
              },
            ],
            total: 1,
            url: "https://nearbuilders.example/projects",
          },
        })
      : null,
  );
  await showNode("/n/chicago");
  expect(await screen.findByRole("heading", { name: "Builders and projects" })).toBeTruthy();
  const builderLink = await screen.findByRole("link", { name: /Ada Example ada\.testnet/ });
  expect(builderLink.getAttribute("href")).toBe(
    "https://nearbuilders.example/builders/ada.testnet",
  );
  const projectLink = screen.getByRole("link", { name: /Lakeside Tools Tools for the lake\./ });
  expect(projectLink.getAttribute("href")).toBe(
    "https://nearbuilders.example/projects/project/lakeside-tools",
  );
  const seeAll = screen.getAllByRole("link", { name: "See all on NEAR Builders" });
  expect(seeAll.map((link) => link.getAttribute("href"))).toEqual([
    "https://nearbuilders.example/builders",
  ]);
});

it("shows an empty state with a link to join NEAR Builders", async () => {
  mockApi([parent, child], undefined, () => communityBuilders("illinois"));
  await showNode("/n/illinois");
  expect(
    await screen.findByText("No builders or projects are tagged with this community yet."),
  ).toBeTruthy();
  expect(screen.getByTestId("node-page.nearbuilders-join").getAttribute("href")).toBe(
    "https://nearbuilders.example/join",
  );
});

it("keeps the community page working when nearbuilders.org is unavailable", async () => {
  mockApi([parent, child], undefined, () =>
    communityBuilders("illinois", { status: "unavailable" }),
  );
  await showNode("/n/illinois");
  expect(
    await screen.findByText("Couldn’t load builders and projects from NEAR Builders right now."),
  ).toBeTruthy();
  expect(screen.getByRole("heading", { name: "Illinois", level: 1 })).toBeTruthy();
  expect(screen.queryByTestId("node-page.nearbuilders-join")).toBeNull();
});

it("shows the community's last observed member count with its observation time", async () => {
  mockApi();
  memberCounts.set(child.id, { count: 42, observedAt: "2026-10-20T10:00:00.000Z" });
  await showNode("/n/chicago");
  expect((await screen.findByTestId("node-page.member-count-value")).textContent).toBe("42");
  const observed = screen.getByTestId("node-page.member-count-observed");
  expect(observed.textContent).toContain("as of");
  expect(observed.getAttribute("title")).toBe(
    "Counted the last time a member opened this community. It isn't a live count.",
  );
  expect(observed.querySelector("time")?.getAttribute("dateTime")).toBe("2026-10-20T10:00:00.000Z");
  expect(screen.getByTestId("node-page.member-count").textContent).toContain("Members");
});

it("says the member count is not available before it was ever observed", async () => {
  mockApi();
  await showNode("/n/chicago");
  expect((await screen.findByTestId("node-page.member-count-unavailable")).textContent).toBe(
    "Not available",
  );
  expect(screen.queryByTestId("node-page.member-count-value")).toBeNull();
});

function listing(nodeId: string, updates: Record<string, unknown>[]) {
  return {
    nodeId,
    summary: "Builders meeting every month.",
    location: "Chicago",
    region: "North America",
    latitude: null,
    longitude: null,
    channels: [{ label: "Telegram", url: "https://t.me/example" }],
    published: true,
    featured: null,
    active: true,
    activityReason: "Recently active",
    upcoming: false,
    events: [],
    updates,
    name: "Chicago",
    slug: "chicago",
    parentId: parent.id,
    kind: "city",
  };
}

const update = {
  id: "00000000-0000-4000-8000-0000000000a1",
  ownerNodeId: child.id,
  nodeIds: [child.id],
  kind: "social",
  title: "Recap of the October meetup",
  summary: "",
  url: "https://example.com/posts/october-recap",
  source: "Example Blog",
  publishedAt: "2026-10-20T10:00:00.000Z",
  startsAt: null,
  endsAt: null,
  timezone: "UTC",
  venue: "",
  status: "published",
};

it("shows the latest Social Updates with their source, date and original link", async () => {
  mockApi();
  listings.set(child.id, listing(child.id, [update]));
  await showNode("/n/chicago");
  const section = await screen.findByTestId("node-page.updates");
  expect(section.textContent).toContain("Latest updates");
  expect(section.textContent).toContain("Recap of the October meetup");
  expect(section.textContent).toContain("Oct");
  expect(section.textContent).toContain("20");
  const original = screen.getByTestId(`discovery-activity-outbound-${update.id}`);
  expect(original.textContent).toContain("Example Blog");
  expect(original.getAttribute("href")).toBe(update.url);
  expect(screen.getByRole("link", { name: /Telegram/ }).getAttribute("href")).toBe(
    "https://t.me/example",
  );
});

it("leaves out the updates section when the listing has none", async () => {
  mockApi();
  listings.set(child.id, listing(child.id, []));
  await showNode("/n/chicago");
  expect(await screen.findByText("Builders meeting every month.")).toBeTruthy();
  expect(screen.queryByTestId("node-page.updates")).toBeNull();
  expect(screen.queryByText("Latest updates")).toBeNull();
});

it("tells signed-out visitors that checking in at an event joins the community", async () => {
  mockApi();
  listings.set(child.id, listing(child.id, []));
  await showNode("/n/chicago");
  const line = await screen.findByTestId("node-page.join-at-event");
  expect(line.textContent).toBe("Check in at an event to join Chicago.");
  expect(screen.getByTestId("node-page.events").contains(line)).toBe(true);
  expect(screen.queryByTestId("node-page.join")).toBeNull();
});

it.each([
  ["chicago", "Chicago"],
  ["india", "India"],
  ["new-york-city", "New York City"],
  ["malaysia", "Malaysia"],
])("offers Join on the %s community page when it is joinable", async (slug, name) => {
  mockApi([{ ...parent, slug, name }]);
  joinStates.set(parent.id, { joinable: true, member: false });
  await showNode(`/n/${slug}`);
  const join = await screen.findByTestId("node-page.join");
  expect(join.textContent).toBe(`Join ${name}`);
  expect(join.getAttribute("href")).toBe(`/join?place=${slug}`);
  expect(screen.queryByTestId("node-page.joined")).toBeNull();
  expect(screen.queryByTestId("node-page.join-at-event")).toBeNull();
});

it("offers Join to a signed-in visitor who is not a member", async () => {
  mockApi();
  joinStates.set(child.id, { joinable: true, member: false });
  await showNode("/n/chicago", true);
  expect((await screen.findByTestId("node-page.join")).getAttribute("href")).toBe(
    "/join?place=chicago",
  );
  expect(screen.queryByTestId("node-page.joined")).toBeNull();
});

it("asks for the join state once per community page view", async () => {
  mockApi();
  joinStates.set(child.id, { joinable: true, member: false });
  await showNode("/n/chicago");
  await screen.findByTestId("node-page.join");
  await screen.findByTestId("node-page.nearbuilders");
  const requests = vi
    .mocked(fetch)
    .mock.calls.filter(([input]) =>
      String(input instanceof Request ? input.url : input).endsWith("/getCommunityJoinState"),
    );
  expect(requests).toHaveLength(1);
});

it.each([
  [true],
  [false],
])("tells a member they have joined instead of offering Join (joinable: %s)", async (joinable) => {
  mockApi();
  joinStates.set(child.id, { joinable, member: true });
  await showNode("/n/chicago", true);
  expect((await screen.findByTestId("node-page.joined")).textContent).toBe("You've joined Chicago");
  expect(screen.queryByTestId("node-page.join")).toBeNull();
  expect(screen.queryByTestId("node-page.join-at-event")).toBeNull();
});

it("puts a member's header actions under the title until wide screens, wrapping them", async () => {
  mockApi([parent, child], child.id);
  joinStates.set(child.id, { joinable: true, member: true });
  await showNode("/n/chicago", true);
  await screen.findByTestId("node-page.joined");
  const title = screen.getByTestId("node-page.title");
  const actions = screen.getByTestId("node-page.actions");
  const row = title.parentElement;
  expect(row?.className.split(" ")).toEqual(expect.arrayContaining(["flex-col", "lg:flex-row"]));
  expect(row?.className).not.toMatch(/\bsm:flex-row\b/);
  expect(title.className.split(" ")).toEqual(expect.arrayContaining(["min-w-0", "lg:flex-1"]));
  expect(screen.getByRole("heading", { level: 1 }).className).not.toContain("wrap-anywhere");
  expect(actions.className.split(" ")).toEqual(
    expect.arrayContaining(["sm:flex-wrap", "lg:max-w-1/2"]),
  );
  expect(actions.className).not.toContain("shrink-0");
});

it("still shows the community when its public listing can't be read", async () => {
  mockApi();
  listings.set(child.id, "fail");
  await showNode("/n/chicago");
  expect(await screen.findByRole("heading", { name: "Chicago", level: 1 })).toBeTruthy();
  expect(await screen.findByTestId("node-page.stats")).toBeTruthy();
  expect(screen.queryByTestId("node-page.updates")).toBeNull();
});

it("never shows the members-only bulletin on the public page", async () => {
  mockApi([parent, { ...child, metadata: { bulletin: "Members meet at the back door" } }]);
  listings.set(child.id, listing(child.id, [update]));
  await showNode("/n/chicago");
  await screen.findByTestId("node-page.updates");
  expect(screen.queryByText("Members meet at the back door")).toBeNull();
});

it("links to the Node DAO's proposals only when the community has one", async () => {
  nodeDaos.set(parent.id, "illinois.sputnik-dao.near");
  mockApi();
  await showNode("/n/illinois");
  const link = await screen.findByTestId("node-page.proposals");
  expect(link.getAttribute("href")).toBe("/n/illinois/proposals");

  cleanup();
  nodeDaos.clear();
  mockApi();
  await showNode("/n/chicago");
  expect(await screen.findByRole("heading", { name: "Chicago", level: 1 })).toBeTruthy();
  expect(screen.queryByTestId("node-page.proposals")).toBeNull();
});

it("shows the community's membership and event ShardDogs, each linking to ShardDog", async () => {
  mockApi();
  collectibles.set(child.id, [
    {
      kind: "membership",
      dropId: "chicago-member",
      eventId: null,
      eventTitle: null,
      eventStartsAt: null,
      name: null,
      imageUrl: null,
      viewUrl: "https://shard.dog/drops/chicago-member",
    },
    {
      kind: "event",
      dropId: "builders-night",
      eventId: "event-1",
      eventTitle: "Builders night",
      eventStartsAt: "2026-12-01T18:00:00.000Z",
      name: "Builders night pup",
      imageUrl: "https://cdn.shard.dog/pup.png",
      viewUrl: "https://shard.dog/drops/builders-night",
    },
  ]);
  await showNode("/n/chicago");
  const section = await screen.findByTestId("node-page.collectibles");
  expect(section.querySelector("h2")?.textContent).toBe("Collectibles");

  const membership = screen.getByTestId("node-page.collectible.membership");
  expect(membership.textContent).toContain("Chicago membership");
  expect(membership.textContent).toContain("Membership badge");
  expect(membership.querySelector("img")).toBeNull();

  const event = screen.getByTestId("node-page.collectible.event");
  expect(event.textContent).toContain("Builders night pup");
  expect(event.textContent).toContain("Event badge");
  expect(event.querySelector("img")?.getAttribute("src")).toBe("https://cdn.shard.dog/pup.png");

  const links = screen.getAllByRole("link", { name: /View in ShardDog/ });
  expect(links.map((link) => link.getAttribute("href"))).toEqual([
    "https://shard.dog/drops/chicago-member",
    "https://shard.dog/drops/builders-night",
  ]);
  expect(links.every((link) => link.getAttribute("target") === "_blank")).toBe(true);
});

it("falls back to the event title when ShardDog has no name for the drop", async () => {
  mockApi();
  collectibles.set(child.id, [
    {
      kind: "event",
      dropId: "builders-night",
      eventId: "event-1",
      eventTitle: "Builders night",
      eventStartsAt: null,
      name: null,
      imageUrl: null,
      viewUrl: "https://shard.dog/drops/builders-night",
    },
  ]);
  await showNode("/n/chicago");
  expect((await screen.findByTestId("node-page.collectible.event")).textContent).toContain(
    "Builders night",
  );
  expect(screen.queryByTestId("node-page.collectible.membership")).toBeNull();
});

it("hides the collectibles section when no drops are linked or they can't be read", async () => {
  mockApi();
  await showNode("/n/chicago");
  expect(await screen.findByRole("heading", { name: "Chicago", level: 1 })).toBeTruthy();
  await screen.findByTestId("node-page.nearbuilders");
  expect(screen.queryByTestId("node-page.collectibles")).toBeNull();

  cleanup();
  collectibles.set(parent.id, "fail");
  await showNode("/n/illinois");
  expect(await screen.findByRole("heading", { name: "Illinois", level: 1 })).toBeTruthy();
  expect(screen.queryByTestId("node-page.collectibles")).toBeNull();
});
