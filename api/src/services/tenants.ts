import { randomBytes } from "node:crypto";
import { resolveTxt } from "node:dns/promises";
import { ORPCError } from "@orpc/server";
import { and, asc, desc, eq, inArray, ne, not, notLike, or, sql } from "drizzle-orm";
import { Context, DateTime, Effect, Layer } from "effect";
import type { Database } from "../db";
import { DatabaseTag } from "../db/layer";
import {
  domainBindings as domainBindingsTable,
  nodes as nodesTable,
  ONE_PRIMARY_BINDING_INDEX,
  places as placesTable,
  RESERVED_HOSTNAME_INDEX,
  TENANT_HOSTNAME_INDEX,
  type tenantStatus,
  tenants as tenantsTable,
} from "../db/schema";
import { isUniqueViolation, toOrpcError } from "../lib/errors";
import { isReservedGatewayHostname, isValidHostname, normalizeHostname } from "../lib/hostname";
import { listedNode, nodeKindOf, nodeNameSql, nodeSlugSql } from "./nodes";

export type TenantStatus = (typeof tenantStatus)["enumValues"][number];

export type TenantOwnerKind = "platform" | "dao" | "user";

export type TenantEffect<T> = Effect.Effect<T, ORPCError<string, unknown>>;

export interface TenantRecord {
  id: string;
  accountId: string;
  orgId: string | null;
  ownerUserId: string | null;
  name: string;
  status: TenantStatus;
  ownerKind: TenantOwnerKind;
  allowUiOverrides: boolean;
  allowBackendOverrides: boolean;
  allowSsr: boolean;
  createdAt: string;
  updatedAt: string;
  deletedAt: string | null;
}

export interface TenantBinding {
  hostname: string;
  tenantId: string;
  accountId: string;
  allowUiOverrides: boolean;
  allowBackendOverrides: boolean;
  allowSsr: boolean;
  status: TenantStatus;
}

export interface TenantBindingRecord {
  id: string;
  tenantId: string;
  hostname: string;
  isPrimary: boolean;
  isVerified: boolean;
  verificationToken: string;
  verifiedAt: string | null;
  createdAt: string;
  updatedAt: string;
}

export interface TenantAppRecord {
  accountId: string;
  name: string;
  status: TenantStatus;
  ownerKind: TenantOwnerKind;
  hostname: string | null;
  node: { id: string; slug: string; kind: string | null; name: string } | null;
  createdAt: string;
  orgId: string | null;
}

export interface TenantInput {
  name: string;
  accountId: string;
  orgId: string | null;
  ownerUserId?: string;
  status?: TenantStatus;
  ownerKind?: TenantOwnerKind;
  allowUiOverrides?: boolean;
  allowBackendOverrides?: boolean;
  allowSsr?: boolean;
}

export interface SpawnTenantInput {
  name: string;
  hostname: string;
  ownerAccountId: string;
  ownerUserId: string;
  allowReservedHostname?: boolean;
}

export interface SpawnTenantResult {
  tenant: TenantRecord;
  binding: TenantBindingRecord;
}

export interface CreateBindingInput {
  tenantId: string;
  hostname: string;
  isPrimary?: boolean;
  allowReservedHostname?: boolean;
}

export interface TenantsService {
  validateHostname(hostname: string, allowReservedHostname?: boolean): TenantEffect<string>;
  listAllTenants: TenantEffect<TenantRecord[]>;
  listTenantsByOrgIds(orgIds: string[]): TenantEffect<TenantRecord[]>;
  listTenantsByOwnerUserId(ownerUserId: string): TenantEffect<TenantRecord[]>;
  listTenantApps(): TenantEffect<TenantAppRecord[]>;
  listBindings: TenantEffect<TenantBinding[]>;
  listBindingsForTenant(tenantId: string): TenantEffect<TenantBindingRecord[]>;
  createBinding(input: CreateBindingInput): TenantEffect<TenantBindingRecord>;
  spawnTenant(input: SpawnTenantInput): TenantEffect<SpawnTenantResult>;
  verifyCustomDomain(tenantId: string, bindingId: string): TenantEffect<TenantBindingRecord>;
  deleteBinding(tenantId: string, bindingId: string): TenantEffect<void>;
  setPrimaryBinding(tenantId: string, bindingId: string): TenantEffect<TenantBindingRecord>;
  resolveBindingByHostname(hostname: string): TenantEffect<TenantBindingRecord | null>;
  createTenant(input: TenantInput): TenantEffect<TenantRecord>;
  updateTenant(
    id: string,
    input: Partial<
      Pick<
        TenantInput,
        "name" | "accountId" | "allowUiOverrides" | "allowBackendOverrides" | "allowSsr"
      >
    >,
  ): TenantEffect<TenantRecord>;
  softDeleteTenant(id: string): TenantEffect<TenantRecord | null>;
  suspendTenant(id: string): TenantEffect<TenantRecord | null>;
  reactivateTenant(id: string): TenantEffect<TenantRecord | null>;
  resolveTenantByAccountId(accountId: string): TenantEffect<TenantRecord | null>;
  resolveTenantById(id: string): TenantEffect<TenantRecord | null>;
  resolveTenantByOrgId(orgId: string): TenantEffect<TenantRecord | null>;
  orgIdsByTenantId(ids: readonly string[]): TenantEffect<ReadonlyMap<string, string | null>>;
  deleteTenantById(id: string): TenantEffect<boolean>;
}

export class TenantsTag extends Context.Service<TenantsTag, TenantsService>()("api/Tenants") {}

type TenantRow = typeof tenantsTable.$inferSelect;
type BindingRow = typeof domainBindingsTable.$inferSelect;
function toTenantRecord(row: TenantRow): TenantRecord {
  return {
    id: row.id,
    accountId: row.accountId,
    orgId: row.orgId,
    ownerUserId: row.ownerUserId,
    name: row.name,
    status: row.status,
    ownerKind: (row.ownerKind ?? "platform") as TenantOwnerKind,
    allowUiOverrides: row.allowUiOverrides,
    allowBackendOverrides: row.allowBackendOverrides,
    allowSsr: row.allowSsr,
    createdAt: row.createdAt instanceof Date ? row.createdAt.toISOString() : String(row.createdAt),
    updatedAt: row.updatedAt instanceof Date ? row.updatedAt.toISOString() : String(row.updatedAt),
    deletedAt: row.deletedAt instanceof Date ? row.deletedAt.toISOString() : null,
  };
}

function toBindingRecord(row: BindingRow): TenantBindingRecord {
  return {
    id: row.id,
    tenantId: row.tenantId,
    hostname: row.hostname,
    isPrimary: row.isPrimary,
    isVerified: row.isVerified,
    verificationToken: row.verificationToken,
    verifiedAt: row.verifiedAt instanceof Date ? row.verifiedAt.toISOString() : null,
    createdAt: row.createdAt instanceof Date ? row.createdAt.toISOString() : String(row.createdAt),
    updatedAt: row.updatedAt instanceof Date ? row.updatedAt.toISOString() : String(row.updatedAt),
  };
}

function generateVerificationToken(): string {
  return randomBytes(24).toString("hex");
}

type Tx = Parameters<Parameters<Database["transaction"]>[0]>[0];

const reservesHostname = or(
  eq(domainBindingsTable.isVerified, true),
  notLike(domainBindingsTable.hostname, "%.%"),
);

const hostnameInUse = (hostname: string) =>
  new ORPCError("CONFLICT", { message: "Hostname already in use", data: { hostname } });

const isHostnameViolation = (error: unknown) =>
  isUniqueViolation(error, RESERVED_HOSTNAME_INDEX) ||
  isUniqueViolation(error, TENANT_HOSTNAME_INDEX);

async function dropCompetingBindings(tx: Tx, winner: { id: string; hostname: string }) {
  const dropped = await tx
    .delete(domainBindingsTable)
    .where(
      and(eq(domainBindingsTable.hostname, winner.hostname), ne(domainBindingsTable.id, winner.id)),
    )
    .returning({
      tenantId: domainBindingsTable.tenantId,
      isPrimary: domainBindingsTable.isPrimary,
    });
  for (const { tenantId } of dropped.filter(({ isPrimary }) => isPrimary)) {
    const [next] = await tx
      .select({ id: domainBindingsTable.id })
      .from(domainBindingsTable)
      .where(eq(domainBindingsTable.tenantId, tenantId))
      .orderBy(
        desc(domainBindingsTable.isVerified),
        asc(domainBindingsTable.createdAt),
        asc(domainBindingsTable.id),
      )
      .limit(1);
    if (next)
      await tx
        .update(domainBindingsTable)
        .set({ isPrimary: true, updatedAt: new Date() })
        .where(eq(domainBindingsTable.id, next.id));
  }
}

export interface TenantsConfig {
  gatewayDomains: string[];
}

export class TenantsConfigTag extends Context.Service<TenantsConfigTag, TenantsConfig>()(
  "api/TenantsConfig",
) {}

export const TenantsConfigLive = (gatewayDomains: string[]) =>
  Layer.succeed(TenantsConfigTag, { gatewayDomains });

export const TenantsLive = Layer.effect(
  TenantsTag,
  Effect.gen(function* () {
    const db = yield* DatabaseTag;
    const config = yield* Effect.serviceOption(TenantsConfigTag);
    const gatewayDomains = (config._tag === "Some" ? config.value.gatewayDomains : [])
      .map(normalizeHostname)
      .filter(isValidHostname);

    const validateHostname = (hostname: string, allowReserved = false): TenantEffect<string> => {
      const normalized = normalizeHostname(hostname);
      if (!isValidHostname(normalized)) {
        return Effect.fail(
          new ORPCError("BAD_REQUEST", {
            message: "Invalid hostname format",
            data: { hint: "Must be a valid DNS hostname" },
          }),
        );
      }
      if (!allowReserved && isReservedGatewayHostname(normalized, gatewayDomains)) {
        return Effect.fail(
          new ORPCError("BAD_REQUEST", {
            message: "This hostname is reserved for the platform",
            data: { hostname: normalized },
          }),
        );
      }
      return Effect.succeed(normalized);
    };

    const isGatewayZoneHostname = (hostname: string) =>
      gatewayDomains.some((domain) => hostname.endsWith(`.${domain}`));

    const holderOf = (hostname: string) =>
      and(
        eq(domainBindingsTable.hostname, hostname),
        isGatewayZoneHostname(hostname) ? undefined : reservesHostname,
      );

    const claimHostname = async (tx: Tx, hostname: string, claimantId?: string) => {
      await tx.execute(sql`select pg_advisory_xact_lock(hashtextextended(${hostname}, 0))`);
      const [holder] = await tx
        .select({ id: domainBindingsTable.id })
        .from(domainBindingsTable)
        .where(
          and(holderOf(hostname), claimantId ? ne(domainBindingsTable.id, claimantId) : undefined),
        )
        .limit(1);
      if (holder) throw hostnameInUse(hostname);
    };

    const query = <T>(run: () => Promise<T>): TenantEffect<T> =>
      Effect.tryPromise({ try: run, catch: toOrpcError });

    const service: TenantsService = {
      validateHostname,
      listAllTenants: query(() => db.select().from(tenantsTable)).pipe(
        Effect.map((rows) => rows.map(toTenantRecord)),
      ),

      listTenantsByOwnerUserId: Effect.fn("TenantsService.listTenantsByOwnerUserId")(
        function* (ownerUserId) {
          const rows = yield* query(() =>
            db.select().from(tenantsTable).where(eq(tenantsTable.ownerUserId, ownerUserId)),
          );
          return rows.map(toTenantRecord);
        },
      ),

      listTenantsByOrgIds: Effect.fn("TenantsService.listTenantsByOrgIds")(function* (orgIds) {
        if (orgIds.length === 0) return [];
        const rows = yield* query(() =>
          db.select().from(tenantsTable).where(inArray(tenantsTable.orgId, orgIds)),
        );
        return rows.map(toTenantRecord);
      }),

      listTenantApps: Effect.fn("TenantsService.listTenantApps")(function* () {
        const rows = yield* query(() =>
          db
            .select({
              accountId: tenantsTable.accountId,
              name: tenantsTable.name,
              status: tenantsTable.status,
              ownerKind: tenantsTable.ownerKind,
              createdAt: tenantsTable.createdAt,
              orgId: tenantsTable.orgId,
              hostname: domainBindingsTable.hostname,
              nodeId: nodesTable.id,
              nodeSlug: nodeSlugSql,
              nodeMetadata: nodesTable.metadata,
              nodeName: nodeNameSql,
            })
            .from(tenantsTable)
            .leftJoin(
              domainBindingsTable,
              and(
                eq(domainBindingsTable.tenantId, tenantsTable.id),
                eq(domainBindingsTable.isPrimary, true),
              ),
            )
            .leftJoin(nodesTable, eq(nodesTable.tenantId, tenantsTable.id))
            .leftJoin(placesTable, eq(placesTable.id, nodesTable.placeId))
            .where(and(eq(tenantsTable.status, "active"), listedNode)),
        );

        const seen = new Set<string>();
        const apps: TenantAppRecord[] = [];
        for (const row of rows) {
          if (seen.has(row.accountId)) continue;
          seen.add(row.accountId);
          apps.push({
            accountId: row.accountId,
            name: row.name,
            status: row.status,
            ownerKind: (row.ownerKind ?? "platform") as TenantOwnerKind,
            hostname: row.hostname ?? null,
            node:
              row.nodeId && row.nodeSlug && row.nodeName
                ? {
                    id: row.nodeId,
                    slug: row.nodeSlug,
                    kind: nodeKindOf(row.nodeMetadata),
                    name: row.nodeName,
                  }
                : null,
            createdAt:
              row.createdAt instanceof Date ? row.createdAt.toISOString() : String(row.createdAt),
            orgId: row.orgId ?? null,
          });
        }
        return apps;
      }),

      listBindings: query(() =>
        db
          .select({
            hostname: domainBindingsTable.hostname,
            tenantId: domainBindingsTable.tenantId,
            accountId: tenantsTable.accountId,
            allowUiOverrides: tenantsTable.allowUiOverrides,
            allowBackendOverrides: tenantsTable.allowBackendOverrides,
            allowSsr: tenantsTable.allowSsr,
            status: tenantsTable.status,
          })
          .from(domainBindingsTable)
          .innerJoin(tenantsTable, eq(domainBindingsTable.tenantId, tenantsTable.id))
          .where(reservesHostname),
      ),

      listBindingsForTenant: Effect.fn("TenantsService.listBindingsForTenant")(
        function* (tenantId) {
          const rows = yield* query(() =>
            db.select().from(domainBindingsTable).where(eq(domainBindingsTable.tenantId, tenantId)),
          );
          return rows.map(toBindingRecord);
        },
      ),

      createBinding: Effect.fn("TenantsService.createBinding")(function* (input) {
        const hostname = yield* validateHostname(input.hostname, input.allowReservedHostname);
        const tenant = yield* query(() =>
          db
            .select({ id: tenantsTable.id })
            .from(tenantsTable)
            .where(eq(tenantsTable.id, input.tenantId))
            .limit(1),
        );
        if (tenant.length === 0) {
          return yield* Effect.fail(
            new ORPCError("NOT_FOUND", {
              message: "Tenant not found",
              data: { resource: "tenant", resourceId: input.tenantId },
            }),
          );
        }

        const autoVerified = !hostname.includes(".") || isGatewayZoneHostname(hostname);
        const verifiedAt = autoVerified ? yield* DateTime.nowAsDate : null;
        const rows = yield* Effect.tryPromise({
          try: () =>
            db.transaction(async (tx) => {
              await claimHostname(tx, hostname);
              return tx
                .insert(domainBindingsTable)
                .values({
                  tenantId: input.tenantId,
                  hostname,
                  isPrimary: input.isPrimary ?? false,
                  isVerified: autoVerified,
                  verifiedAt,
                  verificationToken: generateVerificationToken(),
                })
                .returning();
            }),
          catch: (error) =>
            isUniqueViolation(error, ONE_PRIMARY_BINDING_INDEX)
              ? new ORPCError("CONFLICT", {
                  message:
                    "This tenant already has a primary domain. Add it as a secondary, then use setPrimaryBinding.",
                  data: { tenantId: input.tenantId },
                })
              : isHostnameViolation(error)
                ? hostnameInUse(hostname)
                : toOrpcError(error),
        });
        const [row] = rows;
        if (!row) {
          return yield* Effect.fail(
            new ORPCError("INTERNAL_SERVER_ERROR", {
              message: "Domain binding creation failed",
            }),
          );
        }
        return toBindingRecord(row);
      }),

      verifyCustomDomain: Effect.fn("TenantsService.verifyCustomDomain")(
        function* (tenantId, bindingId) {
          const [binding] = yield* query(() =>
            db
              .select()
              .from(domainBindingsTable)
              .where(
                and(
                  eq(domainBindingsTable.id, bindingId),
                  eq(domainBindingsTable.tenantId, tenantId),
                ),
              )
              .limit(1),
          );
          if (!binding) {
            return yield* Effect.fail(
              new ORPCError("NOT_FOUND", {
                message: "Domain binding not found for tenant",
                data: { resource: "domainBinding", resourceId: bindingId, tenantId },
              }),
            );
          }
          if (binding.isVerified) return toBindingRecord(binding);
          if (binding.hostname.includes(".")) {
            const records = yield* query(() => resolveTxt(binding.hostname).catch(() => []));
            const expected = `everything-verify=${binding.verificationToken}`;
            if (!records.some((record) => record.join("") === expected)) {
              return yield* Effect.fail(
                new ORPCError("BAD_REQUEST", {
                  message:
                    "Verification TXT record not found. Check your DNS records and try again.",
                }),
              );
            }
          }
          const verify = () =>
            db.transaction(async (tx) => {
              await claimHostname(tx, binding.hostname, binding.id);
              const rows = await tx
                .update(domainBindingsTable)
                .set({
                  isVerified: true,
                  verifiedAt: new Date(),
                  updatedAt: new Date(),
                })
                .where(
                  and(
                    eq(domainBindingsTable.id, bindingId),
                    eq(domainBindingsTable.tenantId, tenantId),
                  ),
                )
                .returning();
              if (rows[0]) await dropCompetingBindings(tx, rows[0]);
              return rows;
            });
          const [row] = yield* Effect.tryPromise({
            try: verify,
            catch: (error) =>
              isHostnameViolation(error) ? hostnameInUse(binding.hostname) : toOrpcError(error),
          });

          if (!row) {
            return yield* Effect.fail(
              new ORPCError("NOT_FOUND", {
                message: "Domain binding not found",
                data: { resource: "domainBinding", resourceId: bindingId },
              }),
            );
          }

          return toBindingRecord(row);
        },
      ),

      deleteBinding: (tenantId, bindingId) =>
        query(() =>
          db.transaction(async (tx) => {
            const bindings = await tx
              .select({ id: domainBindingsTable.id, isPrimary: domainBindingsTable.isPrimary })
              .from(domainBindingsTable)
              .where(eq(domainBindingsTable.tenantId, tenantId))
              .for("update");
            const binding = bindings.find((row) => row.id === bindingId);
            if (!binding) {
              throw new ORPCError("NOT_FOUND", {
                message: "Domain binding not found for tenant",
                data: { resource: "domainBinding", resourceId: bindingId, tenantId },
              });
            }
            if (binding.isPrimary && bindings.length > 1) {
              throw new ORPCError("CONFLICT", {
                message: "Make another domain primary before removing this one",
                data: { resource: "domainBinding", resourceId: bindingId, tenantId },
              });
            }
            await tx.delete(domainBindingsTable).where(eq(domainBindingsTable.id, bindingId));
          }),
        ),

      setPrimaryBinding: (tenantId, bindingId) =>
        query(() =>
          db.transaction(async (tx) => {
            const [binding] = await tx
              .select()
              .from(domainBindingsTable)
              .where(
                and(
                  eq(domainBindingsTable.id, bindingId),
                  eq(domainBindingsTable.tenantId, tenantId),
                ),
              )
              .limit(1);
            if (!binding) {
              throw new ORPCError("NOT_FOUND", {
                message: "Domain binding not found for tenant",
                data: { resource: "domainBinding", resourceId: bindingId, tenantId },
              });
            }

            await tx
              .update(domainBindingsTable)
              .set({ isPrimary: false, updatedAt: new Date() })
              .where(
                and(
                  eq(domainBindingsTable.tenantId, tenantId),
                  not(eq(domainBindingsTable.id, bindingId)),
                ),
              );

            const [updated] = await tx
              .update(domainBindingsTable)
              .set({ isPrimary: true, updatedAt: new Date() })
              .where(eq(domainBindingsTable.id, bindingId))
              .returning();

            if (!updated) {
              throw new ORPCError("INTERNAL_SERVER_ERROR", {
                message: "Failed to set primary binding",
              });
            }

            return toBindingRecord(updated);
          }),
        ),

      resolveBindingByHostname: Effect.fn("TenantsService.resolveBindingByHostname")(
        function* (hostname) {
          const [row] = yield* query(() =>
            db.select().from(domainBindingsTable).where(holderOf(hostname)).limit(1),
          );
          return row ? toBindingRecord(row) : null;
        },
      ),

      createTenant: Effect.fn("TenantsService.createTenant")(function* (input) {
        const rows = yield* Effect.tryPromise({
          try: () =>
            db
              .insert(tenantsTable)
              .values({
                name: input.name,
                accountId: input.accountId,
                orgId: input.orgId,
                ...(input.status !== undefined && { status: input.status }),
                ...(input.ownerKind !== undefined && { ownerKind: input.ownerKind }),
                ...(input.allowUiOverrides !== undefined && {
                  allowUiOverrides: input.allowUiOverrides,
                }),
                ...(input.allowBackendOverrides !== undefined && {
                  allowBackendOverrides: input.allowBackendOverrides,
                }),
                ...(input.allowSsr !== undefined && { allowSsr: input.allowSsr }),
              })
              .onConflictDoNothing({ target: tenantsTable.accountId })
              .returning(),
          catch: (error) =>
            isUniqueViolation(error)
              ? new ORPCError("CONFLICT", {
                  message: "Tenant with this accountId already exists",
                  data: { accountId: input.accountId },
                })
              : toOrpcError(error),
        });
        const [row] = rows;
        if (!row) {
          return yield* Effect.fail(
            new ORPCError("CONFLICT", {
              message: "Tenant with this accountId already exists",
              data: { accountId: input.accountId },
            }),
          );
        }
        return toTenantRecord(row);
      }),

      spawnTenant: Effect.fn("TenantsService.spawnTenant")(function* (input) {
        const hostname = yield* validateHostname(input.hostname, input.allowReservedHostname);
        const create = () =>
          db.transaction(async (tx) => {
            const [existingTenant] = await tx
              .select({ id: tenantsTable.id })
              .from(tenantsTable)
              .where(eq(tenantsTable.accountId, input.ownerAccountId))
              .limit(1);
            if (existingTenant) {
              throw new ORPCError("CONFLICT", {
                message: "Tenant with this accountId already exists",
                data: { accountId: input.ownerAccountId },
              });
            }
            await claimHostname(tx, hostname);

            const [tenant] = await tx
              .insert(tenantsTable)
              .values({
                name: input.name,
                accountId: input.ownerAccountId,
                orgId: null,
                ownerUserId: input.ownerUserId,
                status: "active",
                ownerKind: "user",
              })
              .returning();
            if (!tenant) {
              throw new ORPCError("INTERNAL_SERVER_ERROR", { message: "Tenant creation failed" });
            }

            const autoVerified = isGatewayZoneHostname(hostname);
            const [binding] = await tx
              .insert(domainBindingsTable)
              .values({
                tenantId: tenant.id,
                hostname,
                isPrimary: true,
                isVerified: autoVerified,
                verifiedAt: autoVerified ? new Date() : null,
                verificationToken: generateVerificationToken(),
              })
              .returning();
            if (!binding) {
              throw new ORPCError("INTERNAL_SERVER_ERROR", { message: "Binding creation failed" });
            }

            return { tenant: toTenantRecord(tenant), binding: toBindingRecord(binding) };
          });
        return yield* Effect.tryPromise({
          try: create,
          catch: (error) =>
            isHostnameViolation(error) ? hostnameInUse(hostname) : toOrpcError(error),
        });
      }),

      updateTenant: Effect.fn("TenantsService.updateTenant")(function* (id, input) {
        const [row] = yield* Effect.tryPromise({
          try: () =>
            db
              .update(tenantsTable)
              .set({ ...input, updatedAt: new Date() })
              .where(eq(tenantsTable.id, id))
              .returning(),
          catch: (error) =>
            isUniqueViolation(error)
              ? new ORPCError("CONFLICT", {
                  message: "Tenant with this accountId already exists",
                  data: { accountId: input.accountId },
                })
              : toOrpcError(error),
        });

        if (!row) {
          return yield* Effect.fail(
            new ORPCError("NOT_FOUND", {
              message: "Tenant not found",
              data: { resource: "tenant", resourceId: id },
            }),
          );
        }

        return toTenantRecord(row);
      }),

      softDeleteTenant: Effect.fn("TenantsService.softDeleteTenant")(function* (id) {
        const [row] = yield* query(() =>
          db
            .update(tenantsTable)
            .set({ status: "pending_deletion", deletedAt: new Date(), updatedAt: new Date() })
            .where(eq(tenantsTable.id, id))
            .returning(),
        );
        return row ? toTenantRecord(row) : null;
      }),

      suspendTenant: Effect.fn("TenantsService.suspendTenant")(function* (id) {
        const [row] = yield* query(() =>
          db
            .update(tenantsTable)
            .set({ status: "suspended", updatedAt: new Date() })
            .where(
              and(eq(tenantsTable.id, id), inArray(tenantsTable.status, ["active", "pending"])),
            )
            .returning(),
        );
        if (row) return toTenantRecord(row);
        const [current] = yield* query(() =>
          db.select().from(tenantsTable).where(eq(tenantsTable.id, id)).limit(1),
        );
        if (!current) return null;
        if (current.status === "suspended") return toTenantRecord(current);
        return yield* Effect.fail(
          new ORPCError("CONFLICT", {
            message: "A tenant pending deletion cannot be suspended",
            data: { resource: "tenant", resourceId: id, status: current.status },
          }),
        );
      }),

      reactivateTenant: Effect.fn("TenantsService.reactivateTenant")(function* (id) {
        const [row] = yield* query(() =>
          db
            .update(tenantsTable)
            .set({ status: "active", deletedAt: null, updatedAt: new Date() })
            .where(
              and(
                eq(tenantsTable.id, id),
                inArray(tenantsTable.status, ["pending", "suspended", "pending_deletion"]),
              ),
            )
            .returning(),
        );
        if (row) return toTenantRecord(row);
        const [current] = yield* query(() =>
          db.select().from(tenantsTable).where(eq(tenantsTable.id, id)).limit(1),
        );
        if (!current) return null;
        return yield* Effect.fail(
          new ORPCError("CONFLICT", {
            message: "Only a pending, suspended or pending deletion tenant can be reactivated",
            data: { resource: "tenant", resourceId: id, status: current.status },
          }),
        );
      }),

      resolveTenantByAccountId: Effect.fn("TenantsService.resolveTenantByAccountId")(
        function* (accountId) {
          const [row] = yield* query(() =>
            db.select().from(tenantsTable).where(eq(tenantsTable.accountId, accountId)).limit(1),
          );
          return row ? toTenantRecord(row) : null;
        },
      ),

      resolveTenantById: Effect.fn("TenantsService.resolveTenantById")(function* (id) {
        const [row] = yield* query(() =>
          db.select().from(tenantsTable).where(eq(tenantsTable.id, id)).limit(1),
        );
        return row ? toTenantRecord(row) : null;
      }),

      resolveTenantByOrgId: Effect.fn("TenantsService.resolveTenantByOrgId")(function* (orgId) {
        const [row] = yield* query(() =>
          db.select().from(tenantsTable).where(eq(tenantsTable.orgId, orgId)).limit(1),
        );
        return row ? toTenantRecord(row) : null;
      }),

      orgIdsByTenantId: Effect.fn("TenantsService.orgIdsByTenantId")(function* (ids) {
        if (ids.length === 0) return new Map();
        const rows = yield* query(() =>
          db
            .select({ id: tenantsTable.id, orgId: tenantsTable.orgId })
            .from(tenantsTable)
            .where(inArray(tenantsTable.id, [...ids])),
        );
        return new Map(rows.map((row) => [row.id, row.orgId]));
      }),

      deleteTenantById: Effect.fn("TenantsService.deleteTenantById")(function* (id) {
        const rows = yield* query(() =>
          db
            .delete(tenantsTable)
            .where(eq(tenantsTable.id, id))
            .returning({ deletedId: tenantsTable.id }),
        );
        return rows.length > 0;
      }),
    };

    return service;
  }),
);
