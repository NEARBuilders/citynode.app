import { sql } from "drizzle-orm";
import {
  type AnyPgColumn,
  boolean,
  doublePrecision,
  index,
  integer,
  jsonb,
  pgEnum,
  pgTable,
  primaryKey,
  text,
  timestamp,
  uniqueIndex,
  uuid,
} from "drizzle-orm/pg-core";

export type PlaceBoundary =
  | { type: "Polygon"; coordinates: number[][][] }
  | { type: "MultiPolygon"; coordinates: number[][][][] };

export const places = pgTable(
  "places",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    slug: text("slug").notNull().unique(),
    name: text("name").notNull(),
    parentId: uuid("parent_id").references((): AnyPgColumn => places.id),
    latitude: doublePrecision("latitude"),
    longitude: doublePrecision("longitude"),
    boundary: jsonb("boundary").$type<PlaceBoundary>(),
    label: text("label"),
    createdAt: timestamp("created_at", { mode: "date", withTimezone: true }).defaultNow().notNull(),
    updatedAt: timestamp("updated_at", { mode: "date", withTimezone: true }).defaultNow().notNull(),
  },
  (t) => ({
    parentIdx: index("places_parent_idx").on(t.parentId),
  }),
);

export const placeAliasKind = pgEnum("place_alias_kind", ["geonames", "iso", "legacy", "curated"]);

export const placeAliases = pgTable("place_aliases", {
  value: text("value").primaryKey(),
  kind: placeAliasKind("kind").notNull(),
  placeId: uuid("place_id")
    .notNull()
    .references(() => places.id, { onDelete: "cascade" }),
});

export const tenantStatus = pgEnum("tenant_status", [
  "active",
  "pending",
  "suspended",
  "pending_deletion",
]);

export const validatorRole = pgEnum("validator_role", ["official", "community"]);

export const eventReportSource = pgEnum("event_report_source", ["app", "import"]);

export interface NodeMetadata {
  kind?: string;
  poolAccountId?: string;
  bulletin?: string;
  [key: string]: unknown;
}

export const tenants = pgTable("tenants", {
  id: uuid("id").defaultRandom().primaryKey(),
  accountId: text("account_id").notNull().unique(),
  orgId: text("org_id"),
  ownerUserId: text("owner_user_id"),
  name: text("name").notNull(),
  status: tenantStatus("status").default("active").notNull(),
  ownerKind: text("owner_kind").default("platform").notNull(),
  allowUiOverrides: boolean("allow_ui_overrides").default(true).notNull(),
  allowBackendOverrides: boolean("allow_backend_overrides").default(false).notNull(),
  allowSsr: boolean("allow_ssr").default(false).notNull(),
  createdAt: timestamp("created_at", { mode: "date", withTimezone: true }).defaultNow().notNull(),
  updatedAt: timestamp("updated_at", { mode: "date", withTimezone: true }).defaultNow().notNull(),
  deletedAt: timestamp("deleted_at", { mode: "date", withTimezone: true }),
});

export const nodes = pgTable(
  "nodes",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    tenantId: uuid("tenant_id").references(() => tenants.id, { onDelete: "cascade" }),
    placeId: uuid("place_id").references((): AnyPgColumn => places.id),
    orgId: text("org_id"),
    activatedAt: timestamp("activated_at", { mode: "date", withTimezone: true }),
    activatedBy: text("activated_by"),
    metadata: jsonb("metadata").$type<NodeMetadata>().default({}).notNull(),
    bulletinPublishedAt: timestamp("bulletin_published_at", { mode: "date", withTimezone: true }),
    bulletinPublishedBy: text("bulletin_published_by"),
    bulletinPublisherName: text("bulletin_publisher_name"),
    createdAt: timestamp("created_at", { mode: "date", withTimezone: true }).defaultNow().notNull(),
    updatedAt: timestamp("updated_at", { mode: "date", withTimezone: true }).defaultNow().notNull(),
  },
  (table) => ({
    tenantIdx: index("nodes_tenant_idx").on(table.tenantId),
    placeIdx: uniqueIndex("nodes_place_idx").on(table.placeId).where(sql`place_id IS NOT NULL`),
  }),
);

export const validators = pgTable(
  "validators",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    nodeId: uuid("node_id")
      .notNull()
      .references(() => nodes.id, { onDelete: "cascade" }),
    accountId: text("account_id").notNull(),
    network: text("network").default("mainnet").notNull(),
    protocol: text("protocol").default("near").notNull(),
    role: validatorRole("role").default("official").notNull(),
    isDefault: boolean("is_default").default(false).notNull(),
    metadata: jsonb("metadata").default({}).notNull(),
    createdAt: timestamp("created_at", { mode: "date", withTimezone: true }).defaultNow().notNull(),
    updatedAt: timestamp("updated_at", { mode: "date", withTimezone: true }).defaultNow().notNull(),
  },
  (table) => ({
    nodeIdx: index("validators_node_idx").on(table.nodeId),
    oneDefaultPerNodeIdx: uniqueIndex("validators_one_default_per_node_idx")
      .on(table.nodeId)
      .where(sql`is_default = true`),
  }),
);

export const ONE_PRIMARY_BINDING_INDEX = "domain_bindings_one_primary_per_tenant_idx";
export const RESERVED_HOSTNAME_INDEX = "domain_bindings_reserved_hostname_idx";
export const TENANT_HOSTNAME_INDEX = "domain_bindings_tenant_hostname_idx";

export const domainBindings = pgTable(
  "domain_bindings",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    tenantId: uuid("tenant_id")
      .notNull()
      .references(() => tenants.id, { onDelete: "cascade" }),
    hostname: text("hostname").notNull(),
    isPrimary: boolean("is_primary").default(false).notNull(),
    isVerified: boolean("is_verified").default(false).notNull(),
    verificationToken: text("verification_token").notNull(),
    verifiedAt: timestamp("verified_at", { mode: "date", withTimezone: true }),
    createdAt: timestamp("created_at", { mode: "date", withTimezone: true }).defaultNow().notNull(),
    updatedAt: timestamp("updated_at", { mode: "date", withTimezone: true }).defaultNow().notNull(),
  },
  (table) => ({
    tenantIdx: index("domain_bindings_tenant_idx").on(table.tenantId),
    hostnameIdx: index("domain_bindings_hostname_idx").on(table.hostname),
    tenantHostnameIdx: uniqueIndex(TENANT_HOSTNAME_INDEX).on(table.tenantId, table.hostname),
    reservedHostnameIdx: uniqueIndex(RESERVED_HOSTNAME_INDEX)
      .on(table.hostname)
      .where(sql`is_verified = true OR hostname NOT LIKE '%.%'`),
    onePrimaryPerTenantIdx: uniqueIndex(ONE_PRIMARY_BINDING_INDEX)
      .on(table.tenantId)
      .where(sql`is_primary = true`),
  }),
);

export const discoveryProfiles = pgTable("discovery_profiles", {
  nodeId: uuid("node_id")
    .primaryKey()
    .references(() => nodes.id, { onDelete: "cascade" }),
  data: jsonb("data").$type<import("../discovery-contract").StoredDiscoveryProfile>().notNull(),
});

export const discoveryHistory = pgTable("discovery_history", {
  id: uuid("id").defaultRandom().primaryKey(),
  nodeId: uuid("node_id")
    .notNull()
    .references(() => nodes.id, { onDelete: "cascade" }),
  targetId: text("target_id").notNull(),
  actorId: text("actor_id").notNull(),
  action: text("action").notNull(),
  recordedAt: timestamp("recorded_at", { withTimezone: true }).defaultNow().notNull(),
});

export const discoveryActivities = pgTable(
  "discovery_activities",
  {
    id: uuid("id").primaryKey(),
    ownerNodeId: uuid("owner_node_id").references(() => nodes.id, { onDelete: "cascade" }),
    placeId: uuid("place_id").references(() => places.id, { onDelete: "set null" }),
    canonicalUrl: text("canonical_url").notNull(),
    data: jsonb("data").$type<import("../discovery-contract").PublicActivity>().notNull(),
  },
  (table) => ({
    placeIdx: index("discovery_activities_place_idx").on(table.placeId),
    manualUrl: uniqueIndex("discovery_manual_url")
      .on(table.canonicalUrl)
      .where(sql`${table.data}->'luma' IS NULL AND ${table.ownerNodeId} IS NOT NULL`),
    lumaNodeUrl: uniqueIndex("discovery_luma_node_url")
      .on(table.ownerNodeId, table.canonicalUrl)
      .where(sql`${table.data}->'luma' IS NOT NULL`),
  }),
);

export const discoveryCurators = pgTable("discovery_curators", {
  userId: text("user_id").primaryKey(),
});
export const discoveryFeatures = pgTable("discovery_features", {
  nodeId: uuid("node_id")
    .primaryKey()
    .references(() => nodes.id, { onDelete: "cascade" }),
  label: text("label").notNull(),
  expiresAt: timestamp("expires_at", { withTimezone: true }).notNull(),
});
export const discoveryReports = pgTable(
  "discovery_reports",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    targetId: uuid("target_id").notNull(),
    kind: text("kind").$type<"profile" | "activity">().notNull(),
    reason: text("reason").notNull(),
    note: text("note").default("").notNull(),
    resolved: boolean("resolved").default(false).notNull(),
    token: uuid("token").notNull(),
    createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
  },
  (t) => ({ tokenTarget: uniqueIndex("discovery_report_token_target").on(t.token, t.targetId) }),
);

export const discoveryMeasurements = pgTable(
  "discovery_measurements",
  {
    key: text("key").primaryKey(),
    visitId: uuid("visit_id").notNull(),
    nodeId: uuid("node_id").references(() => nodes.id, { onDelete: "cascade" }),
    campaign: text("campaign").notNull(),
    kind: text("kind").notNull(),
    createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
  },
  (t) => ({
    visitIdx: index("discovery_measurement_visit").on(t.visitId),
    timeIdx: index("discovery_measurement_time").on(t.createdAt),
  }),
);

export const eventReports = pgTable("event_reports", {
  activityId: uuid("activity_id")
    .primaryKey()
    .references(() => discoveryActivities.id, { onDelete: "cascade" }),
  nodeId: uuid("node_id").references(() => nodes.id, { onDelete: "set null" }),
  removedTenantId: uuid("removed_tenant_id").references(() => tenants.id, { onDelete: "set null" }),
  formVersion: integer("form_version").default(1).notNull(),
  report: jsonb("report").$type<import("../discovery-contract").EventReport>().notNull(),
  source: eventReportSource("source").default("app").notNull(),
  submittedBy: text("submitted_by").notNull(),
  submittedAt: timestamp("submitted_at", { mode: "date", withTimezone: true })
    .defaultNow()
    .notNull(),
  updatedBy: text("updated_by").notNull(),
  updatedAt: timestamp("updated_at", { mode: "date", withTimezone: true }).defaultNow().notNull(),
  reviewedBy: text("reviewed_by"),
  reviewedAt: timestamp("reviewed_at", { mode: "date", withTimezone: true }),
});

export const monthlyReports = pgTable(
  "monthly_reports",
  {
    tenantId: uuid("tenant_id")
      .notNull()
      .references(() => tenants.id, { onDelete: "cascade" }),
    month: text("month").notNull(),
    notes: text("notes").notNull(),
    eventsHeld: integer("events_held").notNull(),
    checkIns: integer("check_ins").notNull(),
    joins: integer("joins").notNull(),
    newMembers: integer("new_members").notNull(),
    submittedBy: text("submitted_by").notNull(),
    submittedByName: text("submitted_by_name"),
    submittedAt: timestamp("submitted_at", { mode: "date", withTimezone: true })
      .defaultNow()
      .notNull(),
    updatedBy: text("updated_by").notNull(),
    updatedAt: timestamp("updated_at", { mode: "date", withTimezone: true }).defaultNow().notNull(),
    reviewedBy: text("reviewed_by"),
    reviewedAt: timestamp("reviewed_at", { mode: "date", withTimezone: true }),
  },
  (t) => ({
    pk: primaryKey({ columns: [t.tenantId, t.month] }),
    monthIdx: index("monthly_reports_month").on(t.month),
  }),
);

export const discoveryLumaConnections = pgTable("discovery_luma_connections", {
  nodeId: uuid("node_id")
    .primaryKey()
    .references(() => nodes.id, { onDelete: "cascade" }),
  calendarId: text("calendar_id").notNull(),
  calendarName: text("calendar_name").notNull(),
});

export const memberDirectoryOptIns = pgTable("member_directory_opt_ins", {
  userId: text("user_id").primaryKey(),
  optedIn: boolean("opted_in").default(false).notNull(),
  primaryAccountId: text("primary_account_id"),
  updatedAt: timestamp("updated_at", { mode: "date", withTimezone: true }).defaultNow().notNull(),
});

export const memberCountObservations = pgTable("member_count_observations", {
  organizationId: text("organization_id").primaryKey(),
  count: integer("count").notNull(),
  observedAt: timestamp("observed_at", { mode: "date", withTimezone: true }).notNull(),
});

export const attendanceCheckIns = pgTable(
  "attendance_check_ins",
  {
    organizationId: text("organization_id").notNull(),
    codeId: text("code_id").notNull(),
    userId: text("user_id").notNull(),
    eventId: text("event_id"),
    eventName: text("event_name").notNull(),
    communityName: text("community_name").notNull(),
    classified: boolean("classified").notNull(),
    accountId: text("account_id"),
    checkedInAt: timestamp("checked_in_at", { mode: "date", withTimezone: true }).notNull(),
    recordedAt: timestamp("recorded_at", { mode: "date", withTimezone: true })
      .defaultNow()
      .notNull(),
  },
  (t) => ({
    pk: primaryKey({ columns: [t.organizationId, t.codeId, t.userId] }),
    userIdx: index("attendance_check_in_user").on(t.userId, t.organizationId),
  }),
);

export const attendanceCodeCheckpoints = pgTable(
  "attendance_code_checkpoints",
  {
    organizationId: text("organization_id").notNull(),
    codeId: text("code_id").notNull(),
    usedCount: integer("used_count").notNull(),
    reconciledAt: timestamp("reconciled_at", { mode: "date", withTimezone: true }).notNull(),
  },
  (t) => ({ pk: primaryKey({ columns: [t.organizationId, t.codeId] }) }),
);

export const attendanceEventReconciliations = pgTable(
  "attendance_event_reconciliations",
  {
    organizationId: text("organization_id").notNull(),
    eventId: text("event_id").notNull(),
    truncated: boolean("truncated").notNull(),
    failed: boolean("failed").notNull(),
    reconciledAt: timestamp("reconciled_at", { mode: "date", withTimezone: true }).notNull(),
  },
  (t) => ({ pk: primaryKey({ columns: [t.organizationId, t.eventId] }) }),
);

export const teamJoinRequestStatus = pgEnum("team_join_request_status", [
  "pending",
  "approved",
  "declined",
  "withdrawn",
  "closed",
]);

export const teamJoinRequestClosedReason = pgEnum("team_join_request_closed_reason", [
  "requester_left",
  "team_deleted",
  "team_not_joinable",
]);

export const teamJoinRequests = pgTable(
  "team_join_requests",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    organizationId: text("organization_id").notNull(),
    teamId: text("team_id").notNull(),
    teamName: text("team_name").notNull(),
    teamAreas: jsonb("team_areas").$type<string[]>().default([]).notNull(),
    requesterUserId: text("requester_user_id").notNull(),
    requesterName: text("requester_name"),
    status: teamJoinRequestStatus("status").default("pending").notNull(),
    decidedByUserId: text("decided_by_user_id"),
    decidedAt: timestamp("decided_at", { mode: "date", withTimezone: true }),
    closedReason: teamJoinRequestClosedReason("closed_reason"),
    dismissedAt: timestamp("dismissed_at", { mode: "date", withTimezone: true }),
    createdAt: timestamp("created_at", { mode: "date", withTimezone: true }).defaultNow().notNull(),
    updatedAt: timestamp("updated_at", { mode: "date", withTimezone: true }).defaultNow().notNull(),
  },
  (t) => ({
    organizationIdx: index("team_join_requests_organization").on(t.organizationId, t.status),
    onePendingPerTeam: uniqueIndex("team_join_requests_one_pending")
      .on(t.teamId, t.requesterUserId)
      .where(sql`${t.status} = 'pending'`),
  }),
);

export const teamJoinEndorsements = pgTable(
  "team_join_endorsements",
  {
    requestId: uuid("request_id")
      .notNull()
      .references(() => teamJoinRequests.id, { onDelete: "cascade" }),
    endorserUserId: text("endorser_user_id").notNull(),
    createdAt: timestamp("created_at", { mode: "date", withTimezone: true }).defaultNow().notNull(),
  },
  (t) => ({
    oncePerEndorser: uniqueIndex("team_join_endorsements_once").on(t.requestId, t.endorserUserId),
  }),
);

export const sharddogCommunityDrops = pgTable("sharddog_community_drops", {
  organizationId: text("organization_id").primaryKey(),
  dropId: text("drop_id").notNull(),
  updatedBy: text("updated_by").notNull(),
  updatedAt: timestamp("updated_at", { mode: "date", withTimezone: true }).defaultNow().notNull(),
});

export const sharddogEventDrops = pgTable(
  "sharddog_event_drops",
  {
    organizationId: text("organization_id").notNull(),
    eventId: text("event_id").notNull(),
    dropId: text("drop_id").notNull(),
    updatedBy: text("updated_by").notNull(),
    updatedAt: timestamp("updated_at", { mode: "date", withTimezone: true }).defaultNow().notNull(),
  },
  (t) => ({ pk: primaryKey({ columns: [t.organizationId, t.eventId] }) }),
);

export const sharddogAwardKind = pgEnum("sharddog_award_kind", ["membership", "event"]);

export const sharddogAwardStatus = pgEnum("sharddog_award_status", ["pending", "awarded"]);

export const sharddogAwards = pgTable(
  "sharddog_awards",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    organizationId: text("organization_id").notNull(),
    userId: text("user_id").notNull(),
    kind: sharddogAwardKind("kind").notNull(),
    eventId: text("event_id"),
    dropId: text("drop_id").notNull(),
    accountId: text("account_id"),
    status: sharddogAwardStatus("status").default("pending").notNull(),
    viewUrl: text("view_url"),
    claimUrl: text("claim_url"),
    attempts: integer("attempts").default(0).notNull(),
    lastError: text("last_error"),
    createdAt: timestamp("created_at", { mode: "date", withTimezone: true }).defaultNow().notNull(),
    attemptedAt: timestamp("attempted_at", { mode: "date", withTimezone: true }),
    awardedAt: timestamp("awarded_at", { mode: "date", withTimezone: true }),
  },
  (t) => ({
    membershipOnce: uniqueIndex("sharddog_awards_membership_once")
      .on(t.organizationId, t.userId)
      .where(sql`kind = 'membership'`),
    eventOnce: uniqueIndex("sharddog_awards_event_once")
      .on(t.organizationId, t.userId, t.eventId)
      .where(sql`kind = 'event'`),
    userIdx: index("sharddog_awards_user").on(t.userId),
    accountIdx: index("sharddog_awards_account").on(t.accountId),
    pendingIdx: index("sharddog_awards_pending").on(t.status, t.organizationId),
  }),
);
