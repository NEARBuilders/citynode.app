// @vitest-environment jsdom

import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { cleanup, fireEvent, screen, waitFor } from "@testing-library/react";
import type { ComponentType, ReactNode } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { render } from "@/i18n/test-render";
import { Route } from "./$month";

const NODE = "node-h";
const MONTH = "2026-11";

const harness = vi.hoisted(() => ({
  report: (() => Promise.resolve(null)) as () => Promise<unknown>,
  reconcile: (() =>
    Promise.resolve({ events: 0, truncated: [], failed: [] })) as () => Promise<unknown>,
  synced: [] as unknown[],
  saved: [] as unknown[],
  save: (() => Promise.resolve({})) as () => Promise<unknown>,
  toastError: vi.fn(),
  reviewed: [] as unknown[],
  month: "2026-11",
  navigate: vi.fn(async () => {}),
}));

vi.mock("@tanstack/react-router", () => ({
  createFileRoute: () => (options: { component: ComponentType }) => ({
    ...options,
    useParams: () => ({ nodeId: NODE, month: harness.month }),
  }),
  Link: ({
    children,
    to,
    params,
    search,
    "data-testid": testId,
  }: {
    children?: ReactNode;
    to?: string;
    params?: { guide?: string };
    search?: Record<string, string>;
    "data-testid"?: string;
  }) => {
    const path = to?.replace("$guide", params?.guide ?? "") ?? "";
    const query = new URLSearchParams(search ?? {}).toString();
    return (
      <a href={query ? `${path}?${query}` : path} data-testid={testId}>
        {children}
      </a>
    );
  },
  useRouteContext: () => ({}),
  useNavigate: () => harness.navigate,
}));

vi.mock("sonner", () => ({ toast: { error: harness.toastError, success: vi.fn() } }));

vi.mock("@/app", () => ({
  useApiClient: () => ({
    getMonthlyReport: () => harness.report(),
    reconcileAttendance: (input: unknown) => {
      harness.synced.push(input);
      return harness.reconcile();
    },
    getNode: async () => ({ id: NODE, name: "Harbor" }),
    saveMonthlyReport: async (input: unknown) => {
      harness.saved.push(input);
      return harness.save();
    },
    reviewMonthlyReport: async (input: unknown) => {
      harness.reviewed.push(input);
      return { reviewedAt: "2026-12-03T00:00:00.000Z" };
    },
    listReportCommunities: async () => ({
      communities: [
        {
          organizationId: "org-h",
          slug: "harbor",
          name: "Harbor",
          nodeId: "node-first",
          nodeIds: ["node-first", NODE],
        },
      ],
      memberships: 1,
    }),
  }),
}));

const stats = { eventsHeld: 3, checkIns: 41, joins: 12, newMembers: 5 };
const stored = {
  nodeId: NODE,
  month: MONTH,
  notes: "Two meetups and a hackathon.",
  stats: { eventsHeld: 2, checkIns: 30, joins: 9, newMembers: 4 },
  submittedBy: "owner-1",
  submittedAt: "2026-12-01T00:00:00.000Z",
  updatedAt: "2026-12-02T00:00:00.000Z",
  reviewedAt: null,
};
const closesAt = "2027-01-01T00:00:00.000Z";
const owner = { canEdit: true, canReview: false };

function renderPage(client = new QueryClient({ defaultOptions: { queries: { retry: false } } })) {
  const Page = (Route as unknown as { component: ComponentType }).component;
  return render(
    <QueryClientProvider client={client}>
      <Page />
    </QueryClientProvider>,
  );
}

beforeEach(() => {
  harness.saved.length = 0;
  harness.save = () => Promise.resolve({});
  harness.toastError.mockClear();
  harness.reviewed.length = 0;
  harness.synced.length = 0;
  harness.reconcile = () => Promise.resolve({ events: 0, truncated: [], failed: [] });
  harness.month = MONTH;
  harness.navigate.mockClear();
});
afterEach(cleanup);

describe("monthly report form", () => {
  it("shows the month's numbers and returns to /report after submitting", async () => {
    harness.report = async () => ({ report: null, ...owner, open: true, closesAt, stats });
    renderPage();
    expect((await screen.findByTestId("monthly-report.checkIns")).textContent).toContain("41");
    expect(screen.getByTestId("monthly-report.heading").textContent).toContain(
      "November 2026 report",
    );
    expect(screen.getByTestId("monthly-report.guide").getAttribute("href")).toBe(
      "/docs/report-each-month",
    );

    fireEvent.click(screen.getByTestId("monthly-report.submit"));
    expect(await screen.findByText("Required")).toBeTruthy();
    expect(harness.saved).toEqual([]);

    await waitFor(() =>
      expect(screen.getByTestId("monthly-report.back").getAttribute("href")).toBe(
        "/report?community=harbor",
      ),
    );

    fireEvent.change(screen.getByTestId("monthly-report.notes-input"), {
      target: { value: "  A busy month.  " },
    });
    fireEvent.click(screen.getByTestId("monthly-report.submit"));
    await waitFor(() =>
      expect(harness.navigate).toHaveBeenCalledWith({
        to: "/report",
        search: { community: "harbor" },
      }),
    );
    expect(harness.saved).toEqual([{ nodeId: NODE, month: MONTH, notes: "A busy month." }]);
  });

  it("syncs check-ins before showing the month's numbers, and says when", async () => {
    let synced = false;
    let release: (value: unknown) => void = () => {};
    harness.reconcile = () =>
      new Promise((resolve) => {
        release = (value) => {
          synced = true;
          resolve(value);
        };
      });
    harness.report = async () => ({
      report: null,
      ...owner,
      organizationId: "org-h",
      open: true,
      closesAt,
      stats: { ...stats, checkIns: synced ? 41 : 30 },
      checkInsSyncedAt: synced ? "2026-11-20T10:00:00.000Z" : null,
    });
    renderPage();
    expect(await screen.findByTestId("monthly-report.stats-syncing")).toBeTruthy();
    expect(screen.queryByTestId("monthly-report.checkIns")).toBeNull();
    expect((screen.getByTestId("monthly-report.submit") as HTMLButtonElement).disabled).toBe(true);
    expect(harness.synced).toEqual([{ organizationId: "org-h" }]);

    release({ events: 2, truncated: [], failed: [] });
    expect((await screen.findByTestId("monthly-report.checkIns")).textContent).toContain("41");
    expect(screen.getByTestId("monthly-report.check-ins-synced").textContent).toContain("Synced");
    expect((screen.getByTestId("monthly-report.submit") as HTMLButtonElement).disabled).toBe(false);
  });

  it("shows a failed check-in sync with Retry and still lets the owner submit", async () => {
    harness.reconcile = () => Promise.reject(new Error("offline"));
    harness.report = async () => ({
      report: null,
      ...owner,
      organizationId: "org-h",
      open: true,
      closesAt,
      stats,
      checkInsSyncedAt: null,
    });
    renderPage();
    expect(await screen.findByTestId("monthly-report.sync-error")).toBeTruthy();
    expect(screen.getByTestId("monthly-report.check-ins-synced").textContent).toBe(
      "Not synced yet",
    );
    fireEvent.change(screen.getByTestId("monthly-report.notes-input"), {
      target: { value: "Quiet month." },
    });
    fireEvent.click(screen.getByTestId("monthly-report.submit"));
    await waitFor(() =>
      expect(harness.saved).toEqual([{ nodeId: NODE, month: MONTH, notes: "Quiet month." }]),
    );
  });

  it("keeps the numbers and Submit while check-ins refresh in the background", async () => {
    let syncs = 0;
    let release: () => void = () => {};
    harness.reconcile = () => {
      if (syncs === 0) {
        syncs += 1;
        return Promise.resolve({ events: 1, truncated: [], failed: [] });
      }
      return new Promise((resolve) => {
        release = () => {
          syncs += 1;
          resolve({ events: 1, truncated: [], failed: [] });
        };
      });
    };
    harness.report = async () => ({
      report: null,
      ...owner,
      organizationId: "org-h",
      open: true,
      closesAt,
      stats: { ...stats, checkIns: 30 + syncs * 10 },
      checkInsSyncedAt: "2026-11-20T10:00:00.000Z",
    });
    const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    renderPage(client);
    await waitFor(() =>
      expect(screen.getByTestId("monthly-report.checkIns").textContent).toContain("40"),
    );
    const notes = screen.getByTestId("monthly-report.notes-input") as HTMLTextAreaElement;
    fireEvent.change(notes, { target: { value: "Draft of the month." } });

    void client.refetchQueries({ queryKey: ["attendance", "reconcile", "org-h"] });
    await waitFor(() => expect(harness.synced).toHaveLength(2));
    expect(screen.getByTestId("monthly-report.checkIns").textContent).toContain("40");
    expect(screen.queryByTestId("monthly-report.stats-syncing")).toBeNull();
    expect((screen.getByTestId("monthly-report.submit") as HTMLButtonElement).disabled).toBe(false);

    release();
    await waitFor(() =>
      expect(screen.getByTestId("monthly-report.checkIns").textContent).toContain("50"),
    );
    expect((screen.getByTestId("monthly-report.notes-input") as HTMLTextAreaElement).value).toBe(
      "Draft of the month.",
    );
    expect((screen.getByTestId("monthly-report.submit") as HTMLButtonElement).disabled).toBe(false);
  });

  it("never hides the numbers or holds Submit again once the first sync has settled", async () => {
    let syncs = 0;
    let fetches = 0;
    let release: () => void = () => {};
    harness.reconcile = () => {
      syncs += 1;
      return Promise.resolve({ events: 1, truncated: [], failed: [] });
    };
    harness.report = () => {
      fetches += 1;
      const value = {
        report: null,
        ...owner,
        organizationId: "org-h",
        open: true,
        closesAt,
        stats: { ...stats, checkIns: 30 + syncs * 10 },
        checkInsSyncedAt: "2026-11-20T10:00:00.000Z",
      };
      if (fetches < 3) return Promise.resolve(value);
      return new Promise((resolve) => {
        release = () => resolve(value);
      });
    };
    const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    renderPage(client);
    await waitFor(() =>
      expect(screen.getByTestId("monthly-report.checkIns").textContent).toContain("40"),
    );
    fireEvent.change(screen.getByTestId("monthly-report.notes-input"), {
      target: { value: "Draft of the month." },
    });

    await client.refetchQueries({ queryKey: ["attendance", "reconcile", "org-h"] });
    await waitFor(() => expect(fetches).toBe(3));
    expect(screen.queryByTestId("monthly-report.stats-syncing")).toBeNull();
    expect(screen.getByTestId("monthly-report.checkIns").textContent).toContain("40");
    expect((screen.getByTestId("monthly-report.submit") as HTMLButtonElement).disabled).toBe(false);

    release();
    await waitFor(() =>
      expect(screen.getByTestId("monthly-report.checkIns").textContent).toContain("50"),
    );
    expect((screen.getByTestId("monthly-report.notes-input") as HTMLTextAreaElement).value).toBe(
      "Draft of the month.",
    );
  });

  it("lets the owner submit when the report can't be refreshed after the sync", async () => {
    let fetches = 0;
    harness.report = () => {
      fetches += 1;
      if (fetches > 1) return Promise.reject(new Error("offline"));
      return Promise.resolve({
        report: null,
        ...owner,
        organizationId: "org-h",
        open: true,
        closesAt,
        stats,
        checkInsSyncedAt: null,
      });
    };
    renderPage();
    expect(await screen.findByTestId("monthly-report.sync-error")).toBeTruthy();
    expect(fetches).toBe(2);
    expect(screen.queryByTestId("monthly-report.stats-syncing")).toBeNull();
    expect(screen.getByTestId("monthly-report.checkIns").textContent).toContain("41");
    fireEvent.change(screen.getByTestId("monthly-report.notes-input"), {
      target: { value: "Quiet month." },
    });
    await waitFor(() => expect(harness.synced).toHaveLength(1));
    expect(fetches).toBe(2);
    fireEvent.click(screen.getByTestId("monthly-report.submit"));
    await waitFor(() =>
      expect(harness.saved).toEqual([{ nodeId: NODE, month: MONTH, notes: "Quiet month." }]),
    );
  });

  it("keeps the typed text when a background refresh of the report fails", async () => {
    let offline = false;
    harness.report = () =>
      offline
        ? Promise.reject(new Error("offline"))
        : Promise.resolve({ report: stored, ...owner, open: true, closesAt, stats });
    const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    renderPage(client);
    const notes = (await screen.findByTestId("monthly-report.notes-input")) as HTMLTextAreaElement;
    fireEvent.change(notes, { target: { value: "Edited after the meetup." } });

    offline = true;
    await client.refetchQueries({ queryKey: ["monthly-reports", "report", NODE, MONTH] });
    const alert = await screen.findByTestId("monthly-report.sync-error");
    expect(screen.queryByTestId("monthly-report.retry")).toBeNull();
    expect((screen.getByTestId("monthly-report.notes-input") as HTMLTextAreaElement).value).toBe(
      "Edited after the meetup.",
    );
    expect((screen.getByTestId("monthly-report.submit") as HTMLButtonElement).disabled).toBe(false);

    offline = false;
    fireEvent.click(alert.querySelector("button") as HTMLButtonElement);
    await waitFor(() => expect(screen.queryByTestId("monthly-report.sync-error")).toBeNull());
    expect((screen.getByTestId("monthly-report.notes-input") as HTMLTextAreaElement).value).toBe(
      "Edited after the meetup.",
    );
  });

  it("treats a sync that could not read every event as a failed sync", async () => {
    harness.reconcile = () => Promise.resolve({ events: 2, truncated: [], failed: ["*"] });
    harness.report = async () => ({
      report: null,
      ...owner,
      organizationId: "org-h",
      open: true,
      closesAt,
      stats,
      checkInsSyncedAt: "2026-11-01T10:00:00.000Z",
    });
    renderPage();
    expect(await screen.findByTestId("monthly-report.sync-error")).toBeTruthy();
    expect((screen.getByTestId("monthly-report.submit") as HTMLButtonElement).disabled).toBe(false);
  });

  it("reopens a submitted report for editing", async () => {
    harness.report = async () => ({ report: stored, ...owner, open: true, closesAt, stats });
    renderPage();
    const notes = (await screen.findByTestId("monthly-report.notes-input")) as HTMLTextAreaElement;
    expect(notes.value).toBe("Two meetups and a hackathon.");
    expect(screen.getByTestId("monthly-report.submit").textContent).toBe("Save changes");
    expect(screen.queryByTestId("monthly-report.reviewed-on")).toBeNull();
    expect(screen.queryByTestId("monthly-report.review")).toBeNull();
  });

  it("tells the owner their report was reviewed", async () => {
    harness.report = async () => ({
      report: { ...stored, reviewedAt: "2026-12-03T00:00:00.000Z" },
      ...owner,
      open: true,
      closesAt,
      stats,
    });
    renderPage();
    expect((await screen.findByTestId("monthly-report.reviewed-on")).textContent).toContain(
      "Reviewed",
    );
    expect(screen.queryByTestId("monthly-report.review")).toBeNull();
  });

  it("shows platform admins the report and its saved numbers without the form", async () => {
    harness.report = async () => ({
      report: stored,
      canEdit: false,
      canReview: true,
      open: true,
      closesAt,
      stats: stored.stats,
    });
    renderPage();
    expect((await screen.findByTestId("monthly-report.notes")).textContent).toContain(
      "Two meetups and a hackathon.",
    );
    expect(screen.getByTestId("monthly-report.checkIns").textContent).toContain("30");
    expect(screen.queryByTestId("monthly-report.notes-input")).toBeNull();
    expect(screen.queryByTestId("monthly-report.closed")).toBeNull();
    expect(screen.getByTestId("monthly-report.back").getAttribute("href")).toBe(
      `/admin/reports?month=${MONTH}`,
    );

    fireEvent.click(screen.getByTestId("monthly-report.review"));
    await waitFor(() =>
      expect(harness.reviewed).toEqual([
        { nodeId: NODE, month: MONTH, reviewed: true, updatedAt: "2026-12-02T00:00:00.000Z" },
      ]),
    );
  });

  it("lets a platform admin take a review back", async () => {
    harness.report = async () => ({
      report: { ...stored, reviewedAt: "2026-12-03T00:00:00.000Z" },
      canEdit: false,
      canReview: true,
      open: true,
      closesAt,
      stats: stored.stats,
    });
    renderPage();
    const button = await screen.findByTestId("monthly-report.review");
    expect(button.textContent).toBe("Mark not reviewed");
    fireEvent.click(button);
    await waitFor(() =>
      expect(harness.reviewed).toEqual([
        { nodeId: NODE, month: MONTH, reviewed: false, updatedAt: "2026-12-02T00:00:00.000Z" },
      ]),
    );
  });

  it("is read-only once the following month has ended", async () => {
    harness.report = async () => ({
      report: stored,
      ...owner,
      open: false,
      closesAt,
      stats: stored.stats,
    });
    renderPage();
    expect((await screen.findByTestId("monthly-report.closed")).textContent).toBe(
      "This report closed at the end of December 2026.",
    );
    expect(screen.queryByTestId("monthly-report.notes-input")).toBeNull();
  });

  function closeOnSave() {
    let open = true;
    harness.report = async () => ({
      report: stored,
      ...owner,
      open,
      closesAt,
      stats: open ? stats : stored.stats,
    });
    harness.save = () => {
      open = false;
      return Promise.reject(
        Object.assign(new Error("closed"), {
          code: "BAD_REQUEST",
          data: {
            invalidFields: ["month"],
            validationErrors: [{ field: "month", message: "closed", code: "REPORT_CLOSED" }],
          },
        }),
      );
    };
  }

  it("says the report closed and keeps unsaved changes to copy when a save misses the deadline", async () => {
    closeOnSave();
    renderPage();
    fireEvent.change(await screen.findByTestId("monthly-report.notes-input"), {
      target: { value: "Finished on the last evening." },
    });
    fireEvent.click(screen.getByTestId("monthly-report.submit"));
    expect((await screen.findByTestId("monthly-report.closed")).textContent).toBe(
      "This report closed at the end of December 2026.",
    );
    expect(harness.toastError).toHaveBeenCalledWith(
      "This report closed at the end of December 2026.",
    );
    expect(screen.queryByTestId("monthly-report.notes-input")).toBeNull();
    expect(screen.queryByTestId("monthly-report.submit")).toBeNull();
    expect(screen.getByTestId("monthly-report.notes").textContent).toContain(
      "Two meetups and a hackathon.",
    );
    expect(screen.getByTestId("monthly-report.unsaved").textContent).toContain(
      "Your unsaved changes",
    );
    const unsaved = screen.getByTestId("monthly-report.unsaved-notes") as HTMLTextAreaElement;
    expect(unsaved.value).toBe("Finished on the last evening.");
    expect(unsaved.readOnly).toBe(true);
    expect(harness.navigate).not.toHaveBeenCalled();
  });

  it("shows only the closed report when a save with no changes misses the deadline", async () => {
    closeOnSave();
    renderPage();
    fireEvent.click(await screen.findByTestId("monthly-report.submit"));
    expect(await screen.findByTestId("monthly-report.closed")).toBeTruthy();
    expect(screen.queryByTestId("monthly-report.notes-input")).toBeNull();
    expect(screen.getByTestId("monthly-report.notes").textContent).toContain(
      "Two meetups and a hackathon.",
    );
    expect(screen.queryByTestId("monthly-report.unsaved")).toBeNull();
  });

  it("keeps the form open and says Try again when a save fails for another reason", async () => {
    harness.report = async () => ({ report: stored, ...owner, open: true, closesAt, stats });
    harness.save = () => Promise.reject(Object.assign(new Error("bad"), { code: "BAD_REQUEST" }));
    renderPage();
    fireEvent.click(await screen.findByTestId("monthly-report.submit"));
    await waitFor(() =>
      expect(harness.toastError).toHaveBeenCalledWith(
        "This action could not be completed. Try again.",
      ),
    );
    expect(screen.getByTestId("monthly-report.notes-input")).toBeTruthy();
    expect(screen.queryByTestId("monthly-report.closed")).toBeNull();
  });

  it("has no report for a month before November 2026", async () => {
    harness.month = "2026-10";
    harness.report = async () => ({ report: null, ...owner, open: true, closesAt, stats });
    renderPage();
    expect(await screen.findByText("This isn't a report month.")).toBeTruthy();
    expect(screen.queryByTestId("monthly-report.notes-input")).toBeNull();
  });

  it("shows a load error with Retry", async () => {
    harness.report = () => Promise.reject(new Error("offline"));
    renderPage();
    expect((await screen.findByTestId("monthly-report.retry")).textContent).toBe("Try again");
  });

  it("says who can report, with no retry, when the viewer may not see this report", async () => {
    harness.report = () => Promise.reject(Object.assign(new Error("no"), { code: "FORBIDDEN" }));
    renderPage();
    expect(await screen.findByText("Only this community's organizers can report")).toBeTruthy();
    expect(screen.getByText(/owners, admins and events team/)).toBeTruthy();
    expect(screen.queryByTestId("monthly-report.retry")).toBeNull();
    expect(screen.getByTestId("monthly-report.back")).toBeTruthy();
  });
});
