import type { ContractRouterClient } from "@orpc/contract";
import { ORPCError } from "@orpc/server";
import { Effect } from "effect";
import type { ContractType as authContract } from "../../../.bos/generated/auth/contract.d.ts";
import { OfficialApplicationPayloadSchema } from "../contract";
import { resolveNetwork } from "../services/near-rpc";
import type { NodeRecord, NodesService } from "../services/nodes";
import type { PlacesService } from "../services/places";
import { MEMBER_PAGE_SIZE } from "./member-pages";

type AuthClient = ContractRouterClient<authContract>;

export interface OfficialApplicationDeps {
  places: PlacesService;
  nodes: NodesService;
}

export interface OfficialDaoLink {
  nodeId: string;
  organizationId: string;
  daoAccountId: string;
  network: "mainnet" | "testnet";
}

const isHidden = (error: unknown) =>
  error instanceof ORPCError &&
  (error.code === "FORBIDDEN" || error.code === "UNAUTHORIZED" || error.code === "NOT_FOUND");

const managesOrganization = (role: string) =>
  role.split(",").some((entry) => ["owner", "admin"].includes(entry.trim()));

export function parseOfficialApplication(payload: unknown, entityId: string) {
  const parsed = OfficialApplicationPayloadSchema.safeParse(payload);
  if (!parsed.success || parsed.data.slug !== entityId) {
    throw new ORPCError("BAD_REQUEST", { message: "Invalid saved community application" });
  }
  return parsed.data;
}

export async function resolveApplicationCommunity(
  deps: OfficialApplicationDeps,
  application: { placeId?: string; slug: string },
): Promise<NodeRecord & { orgId: string }> {
  const place = application.placeId
    ? await Effect.runPromise(deps.places.getById(application.placeId))
    : (await Effect.runPromise(deps.places.resolve({ place: application.slug })))?.place;
  if (application.placeId && place?.slug !== application.slug) {
    throw new ORPCError("BAD_REQUEST", {
      message: "This application names a different place than it was filed for. Reject it.",
    });
  }
  const node = place ? await Effect.runPromise(deps.nodes.getByPlace(place.id)) : null;
  if (!node?.orgId) {
    throw new ORPCError("PRECONDITION_FAILED", {
      message: "This place has no community yet. Activate it before approving the application.",
    });
  }
  return { ...node, orgId: node.orgId };
}

async function findMember(auth: AuthClient, organizationId: string, userId: string) {
  let offset = 0;
  for (;;) {
    const page = await auth
      .listMembers({ organizationId, limit: MEMBER_PAGE_SIZE, offset })
      .catch((error: unknown) => {
        if (isHidden(error)) return null;
        throw error;
      });
    if (!page) return undefined;
    const member = page.members.find((entry) => entry.userId === userId);
    if (member) return member;
    offset += page.members.length;
    if (page.members.length < MEMBER_PAGE_SIZE || offset >= page.total) return undefined;
  }
}

async function ensureOrganizationAdmin(auth: AuthClient, organizationId: string, userId: string) {
  const member = await findMember(auth, organizationId, userId);
  if (member && managesOrganization(member.role)) return;
  if (member) {
    await auth.adminUpdateMemberRole({ organizationId, userId, role: "admin" });
    return;
  }
  await auth.adminAddMember({ organizationId, userId, role: "admin" }).catch(async (error) => {
    if (!(error instanceof ORPCError && error.code === "CONFLICT")) throw error;
    const existing = await findMember(auth, organizationId, userId);
    if (!existing) throw error;
    if (managesOrganization(existing.role)) return;
    await auth.adminUpdateMemberRole({ organizationId, userId, role: "admin" });
  });
}

export async function grantApplicantAdmin(
  auth: AuthClient,
  input: { organizationId: string; applicantUserId?: string; reviewerUserId: string },
) {
  if (!input.applicantUserId || input.applicantUserId === input.reviewerUserId) return;
  await ensureOrganizationAdmin(auth, input.organizationId, input.applicantUserId);
}

function refuseOtherDao(linkedAccountId: string | null | undefined, daoAccountId: string) {
  if (linkedAccountId && linkedAccountId !== daoAccountId) {
    throw new ORPCError("CONFLICT", {
      message: `This community is already linked to ${linkedAccountId}`,
    });
  }
}

export async function assertOfficialDaoLinkable(
  auth: AuthClient,
  input: {
    community: NodeRecord & { orgId: string };
    daoAccountId: string;
    reviewerUserId: string;
  },
) {
  refuseOtherDao(officialDaoOf(input.community)?.daoAccountId, input.daoAccountId);
  await ensureOrganizationAdmin(auth, input.community.orgId, input.reviewerUserId);
  const linked = await auth.getDao({ organizationId: input.community.orgId });
  refuseOtherDao(linked.daoAccountId, input.daoAccountId);
}

export async function linkOfficialDao(
  deps: OfficialApplicationDeps,
  auth: AuthClient,
  input: {
    community: NodeRecord & { orgId: string };
    daoAccountId: string;
    reviewerUserId: string;
    applicantUserId?: string;
  },
): Promise<OfficialDaoLink> {
  const organizationId = input.community.orgId;
  const network = resolveNetwork(input.daoAccountId);
  refuseOtherDao(officialDaoOf(input.community)?.daoAccountId, input.daoAccountId);
  await ensureOrganizationAdmin(auth, organizationId, input.reviewerUserId);
  const linked = await auth.getDao({ organizationId });
  refuseOtherDao(linked.daoAccountId, input.daoAccountId);
  if (linked.daoAccountId !== input.daoAccountId || linked.daoNetwork !== network) {
    await auth.linkDao({ organizationId, daoAccountId: input.daoAccountId, daoNetwork: network });
  }
  await grantApplicantAdmin(auth, {
    organizationId,
    applicantUserId: input.applicantUserId,
    reviewerUserId: input.reviewerUserId,
  });
  await Effect.runPromise(
    deps.nodes.recordOfficialDao(input.community.id, {
      accountId: input.daoAccountId,
      network,
    }),
  );
  return {
    nodeId: input.community.id,
    organizationId,
    daoAccountId: input.daoAccountId,
    network,
  };
}

export function linkedOfficialDao(
  community: NodeRecord & { orgId: string },
  daoAccountId: string,
): OfficialDaoLink | null {
  const recorded = officialDaoOf(community);
  if (recorded?.daoAccountId !== daoAccountId) return null;
  return {
    nodeId: community.id,
    organizationId: community.orgId,
    daoAccountId,
    network: recorded.network,
  };
}

export function officialDaoOf(node: NodeRecord) {
  const { daoAccountId, daoNetwork } = node.metadata as {
    daoAccountId?: unknown;
    daoNetwork?: unknown;
  };
  if (typeof daoAccountId !== "string" || !daoAccountId) return null;
  return {
    daoAccountId,
    network: daoNetwork === "testnet" ? ("testnet" as const) : ("mainnet" as const),
  };
}
