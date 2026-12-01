// @vitest-environment jsdom
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { cleanup, fireEvent, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { render } from "@/i18n/test-render";
import { CurateReports } from "./curate-reports";

const api = vi.hoisted(() => ({
  listDiscoveryReportQueue: vi.fn(),
  listDiscoveryReports: vi.fn(),
  moderateDiscoveryReport: vi.fn(),
}));

vi.mock("@/app", async () => ({
  ...(await vi.importActual<typeof import("@/app")>("@/app")),
  useApiClient: () => api,
}));

vi.mock("@tanstack/react-router", () => ({ Link: () => null }));

function report(id: string, targetId = "node-1", overrides: Record<string, unknown> = {}) {
  return {
    id,
    targetId,
    kind: "profile",
    reason: `Reason ${id}`,
    note: "",
    resolved: false,
    createdAt: "2026-11-01T12:00:00.000Z",
    ...overrides,
  };
}

const group = (
  targetId: string,
  count: number,
  reports = [report(`${targetId}-first`, targetId)],
) => ({
  targetId,
  kind: "profile",
  count,
  reports,
});

const studio = {
  isAdmin: true,
  openReports: 8,
  curators: [],
  nodes: [
    { nodeId: "node-1", name: "Lagos", events: [], updates: [] },
    { nodeId: "node-2", name: "Lisbon", events: [], updates: [] },
  ],
} as unknown as Parameters<typeof CurateReports>[0]["studio"];

function renderReports() {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  render(
    <QueryClientProvider client={client}>
      <CurateReports studio={studio} />
    </QueryClientProvider>,
  );
}

beforeEach(() => {
  api.listDiscoveryReportQueue.mockResolvedValue({ groups: [], nextCursor: null });
  api.listDiscoveryReports.mockResolvedValue({ reports: [], nextCursor: null });
});

afterEach(() => {
  cleanup();
  vi.resetAllMocks();
});

describe("CurateReports", () => {
  it("groups open reports by target with a count and loads further targets", async () => {
    api.listDiscoveryReportQueue
      .mockResolvedValueOnce({ groups: [group("node-1", 1)], nextCursor: "20" })
      .mockResolvedValueOnce({ groups: [group("node-2", 7)], nextCursor: null });

    renderReports();

    const first = await screen.findByTestId("curate-report-group-node-1");
    expect(first.textContent).toContain("Lagos");
    expect(first.textContent).toContain("1 report");
    fireEvent.click(screen.getByTestId("curate-reports-load-more"));
    const second = await screen.findByTestId("curate-report-group-node-2");
    expect(second.textContent).toContain("Lisbon");
    expect(second.textContent).toContain("7 reports");
    expect(api.listDiscoveryReportQueue).toHaveBeenLastCalledWith({ cursor: "20" });
    expect(screen.queryByTestId("curate-reports-load-more")).toBeNull();
  });

  it("pages through every report on one target", async () => {
    api.listDiscoveryReportQueue.mockResolvedValue({
      groups: [group("node-1", 3, [report("a")])],
      nextCursor: null,
    });
    api.listDiscoveryReports.mockImplementation(
      async ({ resolved, cursor }: { resolved: boolean; cursor?: string }) => {
        if (resolved) return { reports: [], nextCursor: null };
        return cursor
          ? { reports: [report("c")], nextCursor: null }
          : { reports: [report("a"), report("b")], nextCursor: "2" };
      },
    );

    renderReports();

    fireEvent.click(await screen.findByTestId("curate-report-show-all-node-1"));
    await screen.findByTestId("curate-report-b");
    fireEvent.click(screen.getByTestId("curate-report-load-more-node-1"));
    await screen.findByTestId("curate-report-c");
    expect(screen.getByTestId("curate-report-a")).toBeTruthy();
    expect(api.listDiscoveryReports).toHaveBeenCalledWith({
      resolved: false,
      targetId: "node-1",
      cursor: "2",
    });
  });

  it("resolves the report the admin chose", async () => {
    api.listDiscoveryReportQueue.mockResolvedValue({
      groups: [group("node-1", 2, [report("a"), report("b")])],
      nextCursor: null,
    });
    api.moderateDiscoveryReport.mockResolvedValue({ success: true });

    renderReports();

    fireEvent.click(await screen.findByTestId("discovery-report-open-b"));
    fireEvent.change(screen.getByLabelText("Note for your team"), {
      target: { value: "Checked" },
    });
    fireEvent.click(screen.getByTestId("discovery-resolve-report-b"));
    await waitFor(() =>
      expect(api.moderateDiscoveryReport).toHaveBeenCalledWith({
        reportId: "b",
        action: "dismiss",
        note: "Checked",
      }),
    );
  });

  it("lists resolved reports page by page", async () => {
    api.listDiscoveryReports
      .mockResolvedValueOnce({
        reports: [report("old", "node-1", { resolved: true, note: "Kept" })],
        nextCursor: "20",
      })
      .mockResolvedValueOnce({
        reports: [report("older", "node-2", { resolved: true, note: "Hidden" })],
        nextCursor: null,
      });

    renderReports();

    expect((await screen.findByTestId("curate-reports-resolved")).textContent).toContain("Kept");
    fireEvent.click(screen.getByTestId("curate-reports-resolved-load-more"));
    await waitFor(() =>
      expect(screen.getByTestId("curate-reports-resolved").textContent).toContain("Hidden"),
    );
  });

  it("says when the queue is empty", async () => {
    renderReports();

    await screen.findByText("You're all caught up");
  });

  it("offers a retry instead of an empty queue when loading fails", async () => {
    api.listDiscoveryReportQueue
      .mockRejectedValueOnce(new Error("offline"))
      .mockResolvedValue({ groups: [group("node-1", 1)], nextCursor: null });

    renderReports();

    await screen.findByText("Couldn't load reports.");
    expect(screen.queryByText("You're all caught up")).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "Try again" }));
    await screen.findByTestId("curate-report-group-node-1");
  });
});
