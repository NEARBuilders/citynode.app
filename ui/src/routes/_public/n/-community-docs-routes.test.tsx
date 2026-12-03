// @vitest-environment jsdom
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import {
  createMemoryHistory,
  createRootRouteWithContext,
  createRoute,
  createRouter,
  Outlet,
  RouterProvider,
} from "@tanstack/react-router";
import { cleanup, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { render } from "@/i18n/test-render";
import { createApiClient } from "@/lib/api";
import { createAuthClient } from "@/lib/auth";
import { Route as DocRoute } from "./$slug_/docs/$doc";
import { Route as IndexRoute } from "./$slug_/docs/index";

const { communityPages } = vi.hoisted(() => ({
  communityPages: {} as Record<string, () => Promise<string>>,
}));

vi.mock("@/lib/community-docs-source", () => ({ bundledCommunityPageSource: communityPages }));

const chicago = {
  id: "00000000-0000-4000-8000-000000000002",
  parentId: null,
  tenantId: "tenant",
  slug: "chicago",
  name: "Chicago",
  kind: "city",
  metadata: {},
  createdAt: "2026-01-01T00:00:00.000Z",
  updatedAt: "2026-01-01T00:00:00.000Z",
};
const quiet = {
  ...chicago,
  id: "00000000-0000-4000-8000-000000000003",
  slug: "quiet",
  name: "Quiet",
};
const clients: QueryClient[] = [];

function addPage(nodeId: string, file: string, text: string) {
  communityPages[`../content/communities/${nodeId}/${file}`] = () => Promise.resolve(text);
}

afterEach(() => {
  cleanup();
  for (const client of clients.splice(0)) client.clear();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  for (const key of Object.keys(communityPages)) delete communityPages[key];
});

async function show(url: string) {
  vi.stubGlobal(
    "fetch",
    vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const target = new URL(input instanceof Request ? input.url : String(input));
      const requestBody =
        init?.body ?? (input instanceof Request ? await input.clone().text() : undefined);
      const body = JSON.parse(
        typeof requestBody === "string" ? requestBody : (target.searchParams.get("data") ?? "{}"),
      );
      if (target.pathname === "/api/auth/get-session") return Response.json(null);
      const method = target.pathname.split("/").at(-1);
      if (method === "resolveNodeBySlug") {
        const slug = body.json?.slug;
        return Response.json({ json: [chicago, quiet].find((node) => node.slug === slug) ?? null });
      }
      throw new Error(`Unexpected API call: ${method}`);
    }),
  );
  const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  clients.push(queryClient);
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
  const index = IndexRoute.update({
    ...IndexRoute.options,
    getParentRoute: () => root,
    path: "/n/$slug/docs",
    id: undefined,
  } as never);
  const doc = DocRoute.update({
    ...DocRoute.options,
    getParentRoute: () => root,
    path: "/n/$slug/docs/$doc",
    id: undefined,
  } as never);
  const community = createRoute({ getParentRoute: () => root, path: "/n/$slug" });
  const explore = createRoute({ getParentRoute: () => root, path: "/explore" });
  const router = createRouter({
    routeTree: root.addChildren([index, doc, community, explore]),
    history: createMemoryHistory({ initialEntries: [url] }),
    context,
    defaultPendingMinMs: 0,
  });
  await router.load();
  render(
    <QueryClientProvider client={queryClient}>
      <RouterProvider router={router} />
    </QueryClientProvider>,
  );
  return router;
}

describe("community docs pages", () => {
  it("lists a community's pages in order, linking to each", async () => {
    addPage(chicago.id, "02-get-involved.txt", "# Get involved\n\nCome along.");
    addPage(chicago.id, "01-how-we-run.txt", "# How we run\n\nVolunteers.");
    await show("/n/chicago/docs");
    expect(await screen.findByRole("heading", { name: "Docs", level: 1 })).toBeTruthy();
    const list = screen.getByTestId("community-docs.pages");
    expect(Array.from(list.querySelectorAll("a")).map((link) => link.getAttribute("href"))).toEqual(
      ["/n/chicago/docs/how-we-run", "/n/chicago/docs/get-involved"],
    );
    expect(screen.getByTestId("community-docs.back-to-community").getAttribute("href")).toBe(
      "/n/chicago",
    );
  });

  it("renders a page with its title and Markdown body", async () => {
    addPage(
      chicago.id,
      "01-how-we-run.txt",
      "# How we run\n\nVolunteers run every meetup.\n\n## Teams\n\n- Events\n- Reports",
    );
    await show("/n/chicago/docs/how-we-run");
    expect(await screen.findByRole("heading", { name: "How we run", level: 1 })).toBeTruthy();
    const body = screen.getByTestId("community-docs.page-body");
    expect(body.textContent).toContain("Volunteers run every meetup.");
    expect(body.querySelector("h2")?.textContent).toBe("Teams");
    expect(body.querySelectorAll("li")).toHaveLength(2);
    expect(screen.getByTestId("community-docs.back-to-docs").getAttribute("href")).toBe(
      "/n/chicago/docs",
    );
  });

  it("does not serve another community's page under this community", async () => {
    addPage(quiet.id, "how-we-run.txt", "# Quiet way\n\nShh.");
    await show("/n/chicago/docs/how-we-run");
    expect(await screen.findByText("Page not found")).toBeTruthy();
    expect(screen.queryByText("Shh.")).toBeNull();
  });

  it("shows not-found for an unknown page", async () => {
    addPage(chicago.id, "how-we-run.txt", "# How we run\n\nVolunteers.");
    await show("/n/chicago/docs/missing");
    expect(await screen.findByText("Page not found")).toBeTruthy();
    expect(screen.getByTestId("community-docs.not-found-back").getAttribute("href")).toBe(
      "/n/chicago",
    );
  });

  it("shows not-found for an unknown community", async () => {
    addPage(chicago.id, "how-we-run.txt", "# How we run\n\nVolunteers.");
    await show("/n/nowhere/docs");
    expect(await screen.findByText("Page not found")).toBeTruthy();
    cleanup();
    await show("/n/nowhere/docs/how-we-run");
    expect(await screen.findByText("Page not found")).toBeTruthy();
  });

  it("shows not-found for a community with no pages", async () => {
    await show("/n/quiet/docs");
    expect(await screen.findByText("Page not found")).toBeTruthy();
  });
});
