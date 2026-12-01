import type { ContractRouterClient } from "@orpc/contract";
import { ORPCError } from "@orpc/server";
import { Effect } from "effect";
import type { ContractType as authContract } from "../../../.bos/generated/auth/contract.d.ts";
import { hasJoinCode, type NodesService, PLATFORM_NODE_KIND } from "../services/nodes";

export type AuthClient = ContractRouterClient<authContract>;

const STANDING_JOIN_CODE_MAX_USES = 500;
const STANDING_JOIN_CODE_LIFETIME_MS = 10 * 365 * 24 * 60 * 60 * 1000;

export interface JoinCodeCommunity {
  id: string;
  orgId: string | null;
  slug: string;
  name: string;
  kind: string | null;
  metadata: Record<string, unknown>;
}

interface StandingJoinTarget {
  organizationId: string;
  slug: string;
  name: string;
}

const STANDING_JOIN_EVENT_PREFIX = "join:";

export function isStandingJoinCode(code: { eventId: string | null }): boolean {
  return !!code.eventId?.startsWith(STANDING_JOIN_EVENT_PREFIX);
}

export function createStandingJoinCode(auth: AuthClient, input: StandingJoinTarget) {
  return auth.createOnboardingCode({
    organizationId: input.organizationId,
    eventId: `${STANDING_JOIN_EVENT_PREFIX}${input.slug}`,
    eventName: `Join ${input.name}`,
    maxUses: STANDING_JOIN_CODE_MAX_USES,
    expiresAt: new Date(Date.now() + STANDING_JOIN_CODE_LIFETIME_MS),
  });
}

function storedJoinCode(metadata: unknown): string | null {
  if (!hasJoinCode(metadata)) return null;
  return (metadata as { joinCodeId: string }).joinCodeId;
}

export function denied(error: unknown): boolean {
  return (
    error instanceof ORPCError && (error.code === "FORBIDDEN" || error.code === "UNAUTHORIZED")
  );
}

function hiddenMembership(error: unknown): boolean {
  return (
    error instanceof ORPCError &&
    (error.code === "FORBIDDEN" || error.code === "UNAUTHORIZED" || error.code === "NOT_FOUND")
  );
}

function managesOrganization(role: string): boolean {
  return role.split(",").some((entry) => entry.trim() === "owner" || entry.trim() === "admin");
}

type MintResult = { code: string } | { code: null; cause: unknown };

export type ElevatedResult<T> = { ok: true; value: T } | { ok: false; cause: unknown };

function causeOf(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

function logJoinCodeFailure(
  message: string,
  details: Record<string, unknown>,
  expected = false,
): Promise<void> {
  const log = expected ? Effect.logDebug : Effect.logWarning;
  return Effect.runPromise(log(`[JoinCode] ${message}`, details));
}

export async function asPlatformAdmin<T>(
  auth: AuthClient,
  organizationId: string,
  task: () => Promise<T>,
  denial: unknown,
): Promise<ElevatedResult<T>> {
  let undo: (() => Promise<unknown>) | null = null;
  try {
    const session = await auth.getSession();
    const userId = session.user?.id;
    if (session.user?.role !== "admin" || !userId) return { ok: false, cause: denial };
    const existingRole = await auth
      .getActiveMemberRole({ organizationId })
      .then((result) => result.role)
      .catch((error: unknown) => {
        if (hiddenMembership(error)) return null;
        throw error;
      });
    if (!existingRole) {
      await auth.adminAddMember({ organizationId, userId, role: "admin" });
      undo = () => auth.adminRemoveMember({ organizationId, userId });
    } else if (!managesOrganization(existingRole)) {
      await auth.adminUpdateMemberRole({ organizationId, userId, role: "admin" });
      const previous = existingRole;
      undo = () =>
        auth.adminUpdateMemberRole({
          organizationId,
          userId,
          role: previous as "admin" | "member" | "owner",
        });
    }
    return { ok: true, value: await task() };
  } catch (error) {
    return { ok: false, cause: error };
  } finally {
    if (undo) {
      const revert = undo;
      await revert().catch(() =>
        revert().catch((error: unknown) =>
          Effect.runPromise(
            Effect.logWarning("[JoinCode] could not undo the temporary platform admin role", {
              organizationId,
              cause: error instanceof Error ? error.message : String(error),
            }),
          ),
        ),
      );
    }
  }
}

async function mintAsPlatformAdmin(
  auth: AuthClient,
  input: StandingJoinTarget,
  denial: unknown,
): Promise<MintResult> {
  const elevated = await asPlatformAdmin(
    auth,
    input.organizationId,
    () => createStandingJoinCode(auth, input),
    denial,
  );
  return elevated.ok ? { code: elevated.value.code } : { code: null, cause: elevated.cause };
}

async function mintJoinCode(clients: AuthClient[], input: StandingJoinTarget): Promise<MintResult> {
  let failure: MintResult = { code: null, cause: new Error("The auth plugin is not available") };
  for (const auth of clients) {
    try {
      const created = await createStandingJoinCode(auth, input);
      return { code: created.code };
    } catch (error) {
      failure = { code: null, cause: error };
      if (!denied(error)) continue;
      const elevated = await mintAsPlatformAdmin(auth, input, error);
      if (elevated.code !== null) return elevated;
      failure = elevated;
    }
  }
  return failure;
}

const ensuring = new Map<string, Promise<string | null>>();
const BACKFILL_COOLDOWN_MS = 60_000;
let backfillInFlight: Promise<void> | null = null;
let backfillReadyAt = 0;
let adminBackfillReadyAt = 0;

function holdRepairGate(nodeId: string): (code: string | null) => string | null {
  let settle: (code: string | null) => void = () => undefined;
  const gate = new Promise<string | null>((resolve) => {
    settle = resolve;
  });
  ensuring.set(nodeId, gate);
  return (code) => {
    if (ensuring.get(nodeId) === gate) ensuring.delete(nodeId);
    settle(code);
    return code;
  };
}

async function attachMinted(
  nodes: NodesService,
  clients: AuthClient[],
  node: JoinCodeCommunity & { orgId: string },
): Promise<MintResult> {
  const minted = await mintJoinCode(clients, {
    organizationId: node.orgId,
    slug: node.slug,
    name: node.name || node.slug,
  });
  if (minted.code === null) return minted;
  await Effect.runPromise(nodes.attachJoinCodeIfMissing(node.id, minted.code));
  const stored = await Effect.runPromise(nodes.getById(node.id));
  const code = stored ? storedJoinCode(stored.metadata) : null;
  return code ? { code } : { code: null, cause: new Error("The join code was not saved") };
}

async function repairCommunityJoinCode(
  nodes: NodesService,
  clients: AuthClient[],
  node: JoinCodeCommunity & { orgId: string },
): Promise<string | null> {
  const outcome = await attachMinted(nodes, clients, node);
  if (outcome.code !== null) return outcome.code;
  await logJoinCodeFailure(
    "could not repair a community's join code",
    { nodeId: node.id, cause: causeOf(outcome.cause) },
    denied(outcome.cause),
  );
  return null;
}

async function afterSharedRepair(
  nodes: NodesService,
  clients: AuthClient[],
  node: JoinCodeCommunity,
  pending: Promise<string | null>,
): Promise<string | null> {
  const joined = await pending;
  if (joined) return joined;
  const stored = await Effect.runPromise(nodes.getById(node.id));
  const code = stored ? storedJoinCode(stored.metadata) : null;
  if (code || !stored) return code;
  return ensureCommunityJoinCode(nodes, clients, stored);
}

export function ensureCommunityJoinCode(
  nodes: NodesService,
  clients: AuthClient[],
  node: JoinCodeCommunity,
): Promise<string | null> {
  const existing = storedJoinCode(node.metadata);
  if (existing) return Promise.resolve(existing);
  const orgId = node.orgId;
  if (!orgId || node.kind === PLATFORM_NODE_KIND || clients.length === 0) {
    return Promise.resolve(null);
  }
  const pending = ensuring.get(node.id);
  if (pending) return afterSharedRepair(nodes, clients, node, pending);
  const finish = holdRepairGate(node.id);
  return repairCommunityJoinCode(nodes, clients, { ...node, orgId })
    .then((code) => finish(code))
    .catch(async (error: unknown) => {
      finish(null);
      await logJoinCodeFailure("could not repair a community's join code", {
        nodeId: node.id,
        cause: causeOf(error),
      });
      throw error;
    });
}

export interface BackfillCaller {
  platformAdmin?: boolean;
}

export function backfillCommunityJoinCodes(
  nodes: NodesService,
  clients: AuthClient[],
  caller: BackfillCaller = {},
): Promise<void> {
  if (clients.length === 0) return Promise.resolve();
  if (backfillInFlight) return backfillInFlight;
  const readyAt = caller.platformAdmin ? adminBackfillReadyAt : backfillReadyAt;
  if (Date.now() < readyAt) return Promise.resolve();
  const coolDown = (everyone: boolean) => {
    const until = Date.now() + BACKFILL_COOLDOWN_MS;
    backfillReadyAt = until;
    if (everyone) adminBackfillReadyAt = until;
  };
  const run = (async () => {
    const missing = await Effect.runPromise(nodes.listMissingJoinCodes()).catch(
      (error: unknown) => {
        coolDown(true);
        throw error;
      },
    );
    let unrepaired = 0;
    for (const node of missing) {
      const code = await ensureCommunityJoinCode(nodes, clients, node).catch(() => null);
      if (!code) unrepaired += 1;
    }
    if (unrepaired > 0) {
      await logJoinCodeFailure("backfill left communities without a join code", {
        unrepaired,
        missing: missing.length,
      });
    }
    coolDown(unrepaired === 0 || caller.platformAdmin === true);
  })();
  backfillInFlight = run.finally(() => {
    backfillInFlight = null;
  });
  return backfillInFlight;
}

export function scheduleCommunityJoinCodeBackfill(
  nodes: NodesService,
  clients: AuthClient[],
  caller: BackfillCaller = {},
): void {
  void backfillCommunityJoinCodes(nodes, clients, caller).catch(() => undefined);
}

export interface RepairedCommunityJoin {
  nodeId: string;
  orgId: string;
  joinCodeId: string;
}

export async function repairCommunityJoinForAdmin(
  nodes: NodesService,
  clients: AuthClient[],
  nodeId: string,
): Promise<RepairedCommunityJoin> {
  for (let pending = ensuring.get(nodeId); pending; pending = ensuring.get(nodeId)) {
    await pending.catch(() => null);
  }
  const finish = holdRepairGate(nodeId);
  try {
    const repaired = await repairHeldCommunityJoin(nodes, clients, nodeId);
    finish(repaired.joinCodeId);
    return repaired;
  } catch (error) {
    finish(null);
    throw error;
  }
}

async function repairHeldCommunityJoin(
  nodes: NodesService,
  clients: AuthClient[],
  nodeId: string,
): Promise<RepairedCommunityJoin> {
  const found = await Effect.runPromise(nodes.getById(nodeId));
  if (!found || found.kind === PLATFORM_NODE_KIND) {
    throw new ORPCError("NOT_FOUND", {
      message: "Community not found",
      data: { resource: "node", resourceId: nodeId },
    });
  }
  const node = found.orgId ? found : await Effect.runPromise(nodes.linkOrgFromTenant(nodeId));
  const orgId = node?.orgId;
  if (!node || !orgId) {
    throw new ORPCError("CONFLICT", {
      message: "This community has no organization: neither its node nor its site is linked to one",
      data: { nodeId },
    });
  }
  const existing = storedJoinCode(node.metadata);
  if (existing) return { nodeId, orgId, joinCodeId: existing };
  const outcome = await attachMinted(nodes, clients, { ...node, orgId });
  if (outcome.code === null) {
    throw new ORPCError("INTERNAL_SERVER_ERROR", {
      message: `Could not create the join code: ${causeOf(outcome.cause)}`,
      data: { nodeId },
    });
  }
  return { nodeId, orgId, joinCodeId: outcome.code };
}
