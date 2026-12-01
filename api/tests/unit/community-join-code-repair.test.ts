import { Effect } from "effect";
import { describe, expect, it, vi } from "vitest";
import {
  type AuthClient,
  ensureCommunityJoinCode,
  repairCommunityJoinForAdmin,
} from "@/lib/community-join-code";
import type { NodesService } from "@/services/nodes";

function communityWithoutCode(id: string) {
  const node = {
    id,
    orgId: `org-${id}`,
    slug: id,
    name: id,
    kind: "city",
    metadata: {} as Record<string, unknown>,
  };
  const nodes = {
    getById: () => Effect.sync(() => ({ ...node, metadata: { ...node.metadata } })),
    linkOrgFromTenant: () => Effect.succeed(null),
    attachJoinCodeIfMissing: (_id: string, code: string) =>
      Effect.sync(() => {
        if (node.metadata.joinCodeId) return false;
        node.metadata.joinCodeId = code;
        return true;
      }),
  } as unknown as NodesService;
  return { node, nodes };
}

function slowMinter() {
  let minted = 0;
  const createOnboardingCode = vi.fn(async () => {
    minted += 1;
    const code = `code-${minted}`;
    await new Promise((resolve) => setTimeout(resolve, 10));
    return { code };
  });
  return { auth: { createOnboardingCode } as unknown as AuthClient, createOnboardingCode };
}

describe("repairing a community's join code", () => {
  it("mints one code when two admins repair the same community at once", async () => {
    const { node, nodes } = communityWithoutCode("chicago");
    const { auth, createOnboardingCode } = slowMinter();

    const [first, second] = await Promise.all([
      repairCommunityJoinForAdmin(nodes, [auth], node.id),
      repairCommunityJoinForAdmin(nodes, [auth], node.id),
    ]);

    expect(createOnboardingCode).toHaveBeenCalledTimes(1);
    expect(second).toEqual(first);
    expect(node.metadata.joinCodeId).toBe(first.joinCodeId);
  });

  it("mints one code when the automatic repair runs during an admin repair", async () => {
    const { node, nodes } = communityWithoutCode("india");
    const { auth, createOnboardingCode } = slowMinter();

    const admin = repairCommunityJoinForAdmin(nodes, [auth], node.id);
    const automatic = ensureCommunityJoinCode(nodes, [auth], { ...node, metadata: {} });
    const [repaired, ensured] = await Promise.all([admin, automatic]);

    expect(createOnboardingCode).toHaveBeenCalledTimes(1);
    expect(ensured).toBe(repaired.joinCodeId);
  });
});
