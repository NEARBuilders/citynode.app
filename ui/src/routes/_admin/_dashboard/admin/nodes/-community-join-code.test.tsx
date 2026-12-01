// @vitest-environment jsdom
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { cleanup, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { render } from "@/i18n/test-render";
import { JoinCodeBadge } from "./-community-join-code";

const mocks = vi.hoisted(() => ({
  apiClient: null as unknown,
}));

vi.mock("@/app", () => ({
  useApiClient: () => mocks.apiClient,
}));

const CHICAGO = "11111111-1111-4111-8111-111111111111";
const INDIA = "22222222-2222-4222-8222-222222222222";
const UNLISTED = "33333333-3333-4333-8333-333333333333";

function renderWith(ui: React.ReactNode) {
  const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(<QueryClientProvider client={queryClient}>{ui}</QueryClientProvider>);
}

afterEach(() => {
  cleanup();
  vi.clearAllMocks();
});

describe("community join-code badge", () => {
  it("marks which communities have a join code", async () => {
    mocks.apiClient = {
      listCommunityJoinCodes: vi.fn(async () => ({
        communities: [
          { nodeId: CHICAGO, hasJoinCode: false },
          { nodeId: INDIA, hasJoinCode: true },
        ],
      })),
    };
    renderWith(
      <>
        <JoinCodeBadge nodeId={CHICAGO} />
        <JoinCodeBadge nodeId={INDIA} />
        <JoinCodeBadge nodeId={UNLISTED} />
      </>,
    );
    expect(await screen.findByText("Missing")).toBeTruthy();
    expect(screen.getByText("Has code")).toBeTruthy();
    expect(screen.getAllByTestId("admin-node-join-code")).toHaveLength(2);
  });
});
