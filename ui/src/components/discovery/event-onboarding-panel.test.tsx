// @vitest-environment jsdom
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { cleanup, screen } from "@testing-library/react";
import type { ReactNode } from "react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { render } from "@/i18n/test-render";
import { EventOnboardingPanel } from "./event-onboarding";

const api = vi.hoisted(() => ({
  listDiscoveryActivities: vi.fn(),
  auth: { listOnboardingCodes: vi.fn(), revokeOnboardingCode: vi.fn() },
  createEventOnboardingCode: vi.fn(),
}));

vi.mock("@/app", async () => ({
  ...(await vi.importActual<typeof import("@/app")>("@/app")),
  useApiClient: () => api,
}));

vi.mock("@tanstack/react-router", () => ({
  Link: ({ children }: { children?: ReactNode }) => <a href="/station">{children}</a>,
  useLocation: () => ({ href: "/dashboard/node" }),
  useNavigate: () => vi.fn(),
}));

function code(id: string, overrides: Record<string, unknown> = {}) {
  return {
    id,
    eventId: null,
    eventName: "Front desk",
    teamId: "team-1",
    role: "member",
    maxUses: 300,
    usedCount: 4,
    expiresAt: null,
    revokedAt: null,
    createdAt: new Date(),
    ...overrides,
  };
}

function renderPanel(stationsOpen = true) {
  const client = new QueryClient();
  render(
    <QueryClientProvider client={client}>
      <EventOnboardingPanel nodeId="node-1" organizationId="org-1" stationsOpen={stationsOpen} />
    </QueryClientProvider>,
  );
}

function upcomingEvent() {
  const startsAt = new Date(Date.now() + 86_400_000).toISOString();
  return {
    id: "event-1",
    ownerNodeId: "node-1",
    kind: "event",
    status: "published",
    title: "Launch Night",
    startsAt,
    endsAt: startsAt,
    timezone: "UTC",
  };
}

afterEach(() => {
  cleanup();
  vi.clearAllMocks();
});

describe("EventOnboardingPanel", () => {
  it("lists a station without an expiry as live and says it has no expiry", async () => {
    api.listDiscoveryActivities.mockResolvedValue([]);
    api.auth.listOnboardingCodes.mockResolvedValue([code("standing")]);

    renderPanel();

    const row = await screen.findByTestId("community-onboarding.station-standing");
    expect(row.textContent).toContain("4 of 300 joined · No expiry");
  });

  it("keeps the time left for a station that expires", async () => {
    api.listDiscoveryActivities.mockResolvedValue([]);
    api.auth.listOnboardingCodes.mockResolvedValue([
      code("dated", { expiresAt: new Date(Date.now() + 2 * 86_400_000 + 3_700_000) }),
    ]);

    renderPanel();

    const row = await screen.findByTestId("community-onboarding.station-dated");
    expect(row.textContent).toContain("4 of 300 joined · 2d 1h left");
  });

  it("offers to start a station for an upcoming event while the community is active", async () => {
    api.listDiscoveryActivities.mockResolvedValue([upcomingEvent()]);
    api.auth.listOnboardingCodes.mockResolvedValue([code("live", { eventId: "event-1" })]);

    renderPanel();

    expect(await screen.findByTestId("discovery-start-onboarding-event-1")).toBeTruthy();
    expect(screen.getByTestId("community-onboarding.station-live").textContent).toContain(
      "Open station",
    );
  });

  it("hides starting and opening stations while the community isn't taking new members", async () => {
    api.listDiscoveryActivities.mockResolvedValue([upcomingEvent()]);
    api.auth.listOnboardingCodes.mockResolvedValue([code("live", { eventId: "event-1" })]);

    renderPanel(false);

    const row = await screen.findByTestId("community-onboarding.station-live");
    expect(row.textContent).not.toContain("Open station");
    expect(screen.getByTestId("discovery-stations-paused").textContent).toBe(
      "This community isn't taking new members right now, so it can't run check-in stations.",
    );
    expect(screen.queryByTestId("discovery-start-onboarding-event-1")).toBeNull();
    expect(screen.queryByTestId("discovery-onboarding-max-joins")).toBeNull();
  });
});
