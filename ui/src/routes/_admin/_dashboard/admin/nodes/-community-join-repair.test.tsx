// @vitest-environment jsdom
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { cleanup, fireEvent, screen, waitFor } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { render } from "@/i18n/test-render";
import { CommunityJoinRepair, JoinCodeBadge } from "./-community-join-repair";

const mocks = vi.hoisted(() => ({
  apiClient: null as unknown,
}));

vi.mock("@/app", () => ({
  useApiClient: () => mocks.apiClient,
}));

vi.mock("sonner", () => ({ toast: { success: vi.fn(), error: vi.fn() } }));

const CHICAGO = "11111111-1111-4111-8111-111111111111";
const INDIA = "22222222-2222-4222-8222-222222222222";

function api(repair: () => Promise<unknown>) {
  let chicagoHasCode = false;
  const client = {
    listCommunityJoinCodes: vi.fn(async () => ({
      communities: [
        { nodeId: CHICAGO, hasJoinCode: chicagoHasCode },
        { nodeId: INDIA, hasJoinCode: true },
      ],
    })),
    repairCommunityJoin: vi.fn(async () => {
      const result = await repair();
      chicagoHasCode = true;
      return result;
    }),
  };
  mocks.apiClient = client;
  return client;
}

function renderWith(ui: React.ReactNode) {
  const queryClient = new QueryClient({
    defaultOptions: { queries: { retry: false }, mutations: { retry: false } },
  });
  return render(<QueryClientProvider client={queryClient}>{ui}</QueryClientProvider>);
}

afterEach(() => {
  cleanup();
  vi.clearAllMocks();
});

describe("community join-code repair", () => {
  it("marks which communities have a join code", async () => {
    api(async () => ({}));
    renderWith(
      <>
        <JoinCodeBadge nodeId={CHICAGO} />
        <JoinCodeBadge nodeId={INDIA} />
      </>,
    );
    expect(await screen.findByText("Missing")).toBeTruthy();
    expect(screen.getByText("Has code")).toBeTruthy();
  });

  it("repairs a community that has no join code and then hides the prompt", async () => {
    const client = api(async () => ({ nodeId: CHICAGO, orgId: "org-chicago", joinCodeId: "j1" }));
    renderWith(<CommunityJoinRepair nodeId={CHICAGO} />);
    fireEvent.click(await screen.findByRole("button", { name: "Repair" }));
    await waitFor(() =>
      expect(client.repairCommunityJoin).toHaveBeenCalledWith({ nodeId: CHICAGO }),
    );
    await waitFor(() => expect(screen.queryByTestId("admin-node-join-repair")).toBeNull());
  });

  it("shows why a repair failed", async () => {
    api(async () => {
      throw new Error("This community has no organization");
    });
    renderWith(<CommunityJoinRepair nodeId={CHICAGO} />);
    fireEvent.click(await screen.findByRole("button", { name: "Repair" }));
    expect(
      await screen.findByText("Repair failed: This community has no organization"),
    ).toBeTruthy();
  });

  it("stays out of the way for a community that can already be joined", async () => {
    const client = api(async () => ({}));
    renderWith(<CommunityJoinRepair nodeId={INDIA} />);
    await waitFor(() => expect(client.listCommunityJoinCodes).toHaveBeenCalled());
    expect(screen.queryByTestId("admin-node-join-repair")).toBeNull();
  });
});
