// @vitest-environment jsdom
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { cleanup, screen, waitFor } from "@testing-library/react";
import type { ReactNode } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { render } from "@/i18n/test-render";
import { ActivityEditor } from "./activity-editor";

const api = vi.hoisted(() => ({
  listDiscoveryActivities: vi.fn(),
  listDiscoveryLumaCalendars: vi.fn(),
  listEventReportStatuses: vi.fn(),
}));

vi.mock("@/app", async () => ({
  ...(await vi.importActual<typeof import("@/app")>("@/app")),
  useApiClient: () => api,
}));

vi.mock("@tanstack/react-router", () => ({
  Link: ({
    children,
    to: _to,
    params: _params,
    search: _search,
    ...props
  }: {
    children?: ReactNode;
    to?: string;
    params?: unknown;
    search?: unknown;
  }) => <a {...props}>{children}</a>,
  useLocation: () => ({ href: "/nodes/n1/content" }),
  useNavigate: () => vi.fn(),
}));

const clients: QueryClient[] = [];

beforeEach(() => {
  api.listEventReportStatuses.mockResolvedValue([]);
});

afterEach(() => {
  cleanup();
  for (const client of clients.splice(0)) client.clear();
  vi.clearAllMocks();
});

describe("ActivityEditor", () => {
  it("keeps a loaded list on screen when a background refetch fails", async () => {
    api.listDiscoveryActivities.mockRejectedValue(new TypeError("Failed to fetch"));
    api.listDiscoveryLumaCalendars.mockResolvedValue([]);
    const client = new QueryClient();
    clients.push(client);
    const queryKey = ["discovery-activities", "n1"];
    client.setQueryData(queryKey, []);

    render(
      <QueryClientProvider client={client}>
        <ActivityEditor nodeId="n1" />
      </QueryClientProvider>,
    );

    await waitFor(() => expect(client.getQueryState(queryKey)?.status).toBe("error"));
    expect(screen.getByTestId("discovery-new-event")).toBeTruthy();
    expect(screen.queryByTestId("community-load-error")).toBeNull();
  });

  it("offers an event's onboarding menu only to organizers", async () => {
    const startsAt = new Date(Date.now() + 86_400_000).toISOString();
    api.listDiscoveryActivities.mockResolvedValue([
      {
        id: "e1",
        ownerNodeId: "n1",
        kind: "event",
        status: "published",
        title: "Launch Night",
        startsAt,
        endsAt: startsAt,
        timezone: "UTC",
      },
    ]);
    api.listDiscoveryLumaCalendars.mockResolvedValue([]);
    const renderEditor = (canOnboard: boolean) => {
      const client = new QueryClient();
      clients.push(client);
      return render(
        <QueryClientProvider client={client}>
          <ActivityEditor nodeId="n1" canOnboard={canOnboard} />
        </QueryClientProvider>,
      );
    };

    const member = renderEditor(false);
    await screen.findByTestId("discovery-edit-activity-e1");
    expect(screen.queryByRole("button", { name: "More for Launch Night" })).toBeNull();
    member.unmount();

    renderEditor(true);
    await screen.findByTestId("discovery-edit-activity-e1");
    expect(screen.getByRole("button", { name: "More for Launch Night" })).toBeTruthy();
  });

  it("offers organizers the onboarding menu on a main-calendar event", async () => {
    const startsAt = new Date(Date.now() + 86_400_000).toISOString();
    api.listDiscoveryActivities.mockResolvedValue([
      {
        id: "main-1",
        ownerNodeId: null,
        nodeIds: ["n1"],
        kind: "event",
        status: "published",
        title: "Main Calendar Meetup",
        url: "https://luma.com/main-meetup",
        startsAt,
        endsAt: startsAt,
        timezone: "UTC",
        luma: { calendarId: "cal-main", eventId: "evt-main" },
      },
    ]);
    api.listDiscoveryLumaCalendars.mockResolvedValue([]);
    const client = new QueryClient();
    clients.push(client);
    render(
      <QueryClientProvider client={client}>
        <ActivityEditor nodeId="n1" canOnboard />
      </QueryClientProvider>,
    );

    await screen.findByTestId("activity-editor.main-calendar-main-1");
    expect(screen.getByRole("button", { name: "More for Main Calendar Meetup" })).toBeTruthy();
  });
});
