// @vitest-environment jsdom
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { cleanup, fireEvent, screen, waitFor } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { render } from "@/i18n/test-render";
import { ReportContent } from "./report-content";

const api = vi.hoisted(() => ({ reportDiscoveryContent: vi.fn() }));

vi.mock("@/app", async () => ({
  ...(await vi.importActual<typeof import("@/app")>("@/app")),
  useApiClient: () => api,
}));

function sendReport() {
  render(
    <QueryClientProvider client={new QueryClient()}>
      <ReportContent targetId="node-1" kind="profile" />
    </QueryClientProvider>,
  );
  fireEvent.click(screen.getByTestId("discovery-report-node-1"));
  fireEvent.change(screen.getByTestId("discovery-report-reason-node-1"), {
    target: { value: "Broken official link" },
  });
  fireEvent.click(screen.getByTestId("discovery-report-submit-node-1"));
}

afterEach(() => {
  cleanup();
  vi.resetAllMocks();
});

describe("ReportContent", () => {
  it("sends the report when the visitor presses the button", async () => {
    api.reportDiscoveryContent.mockResolvedValue({ success: true });

    sendReport();

    await waitFor(() =>
      expect(api.reportDiscoveryContent).toHaveBeenCalledWith(
        expect.objectContaining({
          targetId: "node-1",
          kind: "profile",
          reason: "Broken official link",
        }),
      ),
    );
  });

  it("tells a sender who has reached the limit to try later", async () => {
    api.reportDiscoveryContent.mockRejectedValue(
      Object.assign(new Error("limited"), { code: "TOO_MANY_REQUESTS", status: 429 }),
    );

    sendReport();

    expect((await screen.findByRole("alert")).textContent).toBe(
      "Too many requests. Please try again later.",
    );
  });
});
