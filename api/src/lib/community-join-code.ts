import type { ContractRouterClient } from "@orpc/contract";
import { Effect } from "effect";
import type { ContractType as authContract } from "../../../.bos/generated/auth/contract.d.ts";
import { hasJoinCode, PLATFORM_NODE_KIND } from "../services/nodes";

export type AuthClient = ContractRouterClient<authContract>;

const STANDING_JOIN_CODE_MAX_USES = 500;
const STANDING_JOIN_CODE_LIFETIME_MS = 10 * 365 * 24 * 60 * 60 * 1000;

export interface JoinCodeCommunity {
  id: string;
  orgId: string | null;
  placeId?: string | null;
  kind: string | null;
  metadata: Record<string, unknown>;
}

interface StandingJoinTarget {
  organizationId: string;
  slug: string;
  name: string;
}

export function createStandingJoinCode(auth: AuthClient, input: StandingJoinTarget) {
  return auth.createOnboardingCode({
    organizationId: input.organizationId,
    eventId: `join:${input.slug}`,
    eventName: `Join ${input.name}`,
    maxUses: STANDING_JOIN_CODE_MAX_USES,
    expiresAt: new Date(Date.now() + STANDING_JOIN_CODE_LIFETIME_MS),
  });
}

export function communityJoinCode(node: JoinCodeCommunity): string | null {
  if (hasJoinCode(node.metadata)) return (node.metadata as { joinCodeId: string }).joinCodeId;
  if ((node.orgId || node.placeId) && node.kind !== PLATFORM_NODE_KIND) {
    Effect.runSync(
      Effect.logError("[JoinCode] community has no join code", {
        nodeId: node.id,
        orgId: node.orgId,
        placeId: node.placeId ?? null,
      }),
    );
  }
  return null;
}
