import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import {
  createMemoryHistory,
  createRootRouteWithContext,
  createRouter,
  HeadContent,
  Outlet,
  RouterProvider,
} from "@tanstack/react-router";
import { afterEach, describe, expect, it, vi } from "vitest";
import { renderToString } from "@/i18n/test-render";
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

afterEach(() => {
  vi.unstubAllGlobals();
  for (const key of Object.keys(communityPages)) delete communityPages[key];
});

async function serverRender(url: string) {
  vi.stubGlobal(
    "fetch",
    vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const target = new URL(input instanceof Request ? input.url : String(input));
      const requestBody =
        init?.body ?? (input instanceof Request ? await input.clone().text() : undefined);
      const body = JSON.parse(
        typeof requestBody === "string" ? requestBody : (target.searchParams.get("data") ?? "{}"),
      );
      const method = target.pathname.split("/").at(-1);
      if (method === "resolveNodeBySlug") {
        return Response.json({ json: body.json?.slug === chicago.slug ? chicago : null });
      }
      throw new Error(`Unexpected API call: ${method}`);
    }),
  );
  const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  const context = {
    apiClient: createApiClient({ hostUrl: "http://localhost", rpcBase: "/api/rpc" }, new Headers()),
    queryClient,
    locale: "en",
    runtimeConfig: {
      env: "development",
      account: "base.near",
      networkId: "mainnet",
      assetsUrl: "http://localhost/assets",
      apiBase: "/api",
      rpcBase: "/api/rpc",
      hostUrl: "https://citynode.app",
      runtime: {
        accountId: "base.near",
        gatewayId: "citynode.app",
        runtimeBasePath: "/",
        title: "CityNode",
        description: "",
        hostUrl: "https://citynode.app",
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
  const root = createRootRouteWithContext<typeof context>()({
    component: () => (
      <>
        <HeadContent />
        <Outlet />
      </>
    ),
  });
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
  const router = createRouter({
    routeTree: root.addChildren([index, doc]),
    history: createMemoryHistory({ initialEntries: [url] }),
    context,
    defaultPendingMinMs: 0,
  });
  await router.load();
  const html = renderToString(
    <QueryClientProvider client={queryClient}>
      <RouterProvider router={router} />
    </QueryClientProvider>,
  );
  queryClient.clear();
  const notFound = router.state.matches.some((match) => match.status === "notFound");
  return { html, notFound };
}

function metaContent(html: string, attribute: "name" | "property", key: string) {
  const tag = new RegExp(`<meta[^>]*${attribute}="${key}"[^>]*>`).exec(html)?.[0] ?? "";
  return /content="([^"]*)"/.exec(tag)?.[1];
}

describe("community docs on the server", () => {
  it("renders the page with its title, description and link preview", async () => {
    communityPages[`../content/communities/${chicago.id}/01-how-we-run.txt`] = () =>
      Promise.resolve("# How we run\n\nVolunteers run every meetup.\n\n## Teams\n\n- Events\n");
    const { html, notFound } = await serverRender("/n/chicago/docs/how-we-run");
    expect(notFound).toBe(false);
    expect(html).toContain("<title>How we run · Chicago · CityNode</title>");
    expect(metaContent(html, "name", "description")).toBe("Volunteers run every meetup.");
    expect(metaContent(html, "property", "og:title")).toBe("How we run · Chicago · CityNode");
    expect(metaContent(html, "property", "og:description")).toBe("Volunteers run every meetup.");
    expect(metaContent(html, "property", "og:url")).toBe(
      "https://citynode.app/n/chicago/docs/how-we-run",
    );
    expect(metaContent(html, "name", "twitter:title")).toBe("How we run · Chicago · CityNode");
    expect(html).toContain("Volunteers run every meetup.");
    expect(html).toContain("<h2");
  });

  it("renders the docs index with a community title and preview", async () => {
    communityPages[`../content/communities/${chicago.id}/01-how-we-run.txt`] = () =>
      Promise.resolve("# How we run\n\nVolunteers run every meetup.");
    const { html, notFound } = await serverRender("/n/chicago/docs");
    expect(notFound).toBe(false);
    expect(html).toContain("<title>Chicago · Docs · CityNode</title>");
    expect(metaContent(html, "name", "description")).toBe("Docs published by Chicago on CityNode.");
    expect(metaContent(html, "property", "og:url")).toBe("https://citynode.app/n/chicago/docs");
    expect(html).toContain("/n/chicago/docs/how-we-run");
  });

  it("marks as not found an unknown page, an unknown community and a community with no pages", async () => {
    communityPages[`../content/communities/${chicago.id}/01-how-we-run.txt`] = () =>
      Promise.resolve("# How we run\n\nVolunteers run every meetup.");
    const urls = ["/n/chicago/docs/missing", "/n/nowhere/docs", "/n/nowhere/docs/how-we-run"];
    for (const url of urls) {
      const rendered = await serverRender(url);
      expect(rendered.notFound, url).toBe(true);
      expect(rendered.html, url).toContain("Page not found");
    }
    for (const key of Object.keys(communityPages)) delete communityPages[key];
    const empty = await serverRender("/n/chicago/docs");
    expect(empty.notFound).toBe(true);
    expect(empty.html).toContain("Page not found");
  });
});
