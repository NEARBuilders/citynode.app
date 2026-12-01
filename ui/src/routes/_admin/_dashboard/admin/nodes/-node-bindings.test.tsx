// @vitest-environment jsdom
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { cleanup, fireEvent, screen, waitFor, within } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { render } from "@/i18n/test-render";
import { bindingHostnameError, NodeBindings } from "./-node-bindings";

const mocks = vi.hoisted(() => ({
  apiClient: {
    listTenantBindingsForTenant: vi.fn(async (): Promise<unknown[]> => []),
    createBinding: vi.fn(),
    deleteBinding: vi.fn(),
    setPrimaryBinding: vi.fn(async () => ({})),
  },
  toastSuccess: vi.fn(),
  toastError: vi.fn(),
}));

vi.mock("@/app", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/app")>()),
  useApiClient: () => mocks.apiClient,
}));

vi.mock("sonner", () => ({ toast: { success: mocks.toastSuccess, error: mocks.toastError } }));

afterEach(() => {
  cleanup();
  vi.clearAllMocks();
});

describe("domain hostname hints", () => {
  it.each([
    ["alias", "chicago", null],
    ["alias", "my_alias", "admin.domain.aliasInvalid"],
    ["alias", "chicago.gov", "admin.domain.aliasInvalid"],
    ["custom", "nyc.gov", null],
    ["custom", "nyc", "admin.domain.customInvalid"],
  ] as const)("%s %s", (kind, hostname, messageId) => {
    expect(bindingHostnameError(kind, hostname)).toBe(messageId);
  });

  it("shows the alias hint instead of a generic error and does not save", async () => {
    render(
      <QueryClientProvider client={new QueryClient()}>
        <NodeBindings tenantId="tenant-1" gateway="citynode.app" />
      </QueryClientProvider>,
    );
    fireEvent.click(screen.getByTestId("admin-node-add-domain"));
    const dialog = await screen.findByRole("dialog");
    fireEvent.change(within(dialog).getByLabelText("Alias"), { target: { value: "my_alias" } });
    fireEvent.click(within(dialog).getByRole("button", { name: "Add domain" }));
    const hint = "Use one alias with only letters, numbers, and hyphens.";
    expect((await within(dialog).findByRole("alert")).textContent).toBe(hint);
    expect(mocks.toastError).toHaveBeenCalledWith(hint);
    expect(mocks.apiClient.createBinding).not.toHaveBeenCalled();
  });
});

const binding = (id: string, hostname: string, isPrimary: boolean) => ({
  id,
  tenantId: "tenant-1",
  hostname,
  isPrimary,
  isVerified: true,
  verificationToken: `token-${id}`,
  verifiedAt: "2026-11-01T00:00:00.000Z",
  createdAt: "2026-11-01T00:00:00.000Z",
  updatedAt: "2026-11-01T00:00:00.000Z",
});

async function openRowMenu(hostname: string) {
  fireEvent.click(
    await screen.findByRole("button", { name: `Actions for ${hostname}.citynode.app` }),
  );
}

function renderBindings(rows: unknown[]) {
  mocks.apiClient.listTenantBindingsForTenant.mockResolvedValue(rows);
  render(
    <QueryClientProvider client={new QueryClient()}>
      <NodeBindings tenantId="tenant-1" gateway="citynode.app" />
    </QueryClientProvider>,
  );
}

describe("removing the primary domain", () => {
  it("disables Remove on the primary while other domains exist and offers Make primary on the others", async () => {
    renderBindings([binding("b1", "chicago", true), binding("b2", "windy", false)]);

    await openRowMenu("chicago");
    const remove = await screen.findByRole("menuitem", { name: "Remove" });
    expect(
      remove.getAttribute("aria-disabled") ?? remove.getAttribute("data-disabled"),
    ).not.toBeNull();
    expect(screen.queryByRole("menuitem", { name: "Make primary" })).toBeNull();
  });

  it("makes another domain primary from its menu", async () => {
    renderBindings([binding("b1", "chicago", true), binding("b2", "windy", false)]);

    await openRowMenu("windy");
    fireEvent.click(await screen.findByRole("menuitem", { name: "Make primary" }));

    await waitFor(() =>
      expect(mocks.apiClient.setPrimaryBinding).toHaveBeenCalledWith({
        tenantId: "tenant-1",
        bindingId: "b2",
      }),
    );
    await waitFor(() => expect(mocks.toastSuccess).toHaveBeenCalledWith("Primary domain updated"));
  });

  it("lets the only domain be removed", async () => {
    renderBindings([binding("b1", "chicago", true)]);

    await openRowMenu("chicago");
    const remove = await screen.findByRole("menuitem", { name: "Remove" });
    expect(remove.getAttribute("aria-disabled")).not.toBe("true");
    expect(remove.hasAttribute("data-disabled")).toBe(false);
  });

  it("explains a refused removal in its own words instead of the generic refresh message", async () => {
    renderBindings([binding("b1", "chicago", true)]);
    mocks.apiClient.deleteBinding.mockRejectedValue(
      Object.assign(new Error("Conflict"), { code: "CONFLICT", status: 409 }),
    );

    await openRowMenu("chicago");
    fireEvent.click(await screen.findByRole("menuitem", { name: "Remove" }));
    fireEvent.click(await screen.findByRole("button", { name: "Remove domain" }));

    await waitFor(() =>
      expect(mocks.toastError).toHaveBeenCalledWith(
        "Make another domain primary before removing this one.",
      ),
    );
  });
});
