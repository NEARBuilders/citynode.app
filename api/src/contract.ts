import "@orpc/openapi/extensions/route";
import { oc } from "@orpc/contract";
import {
  BAD_REQUEST,
  CONFLICT,
  CONNECTION_ERROR,
  FORBIDDEN,
  NOT_FOUND,
  UNAUTHORIZED,
} from "every-plugin/errors";
import { z } from "zod";
import {
  discoveryContract,
  EVENT_REPORT_SOURCES,
  monthlyReportStatsSchema,
  reportMonthSchema,
} from "./discovery-contract";

const ErrorTestKindSchema = z.enum([
  "unauthorized",
  "forbidden",
  "not_found",
  "conflict",
  "bad_request",
  "internal",
]);

export const TenantStatusSchema = z.enum(["active", "pending", "suspended", "pending_deletion"]);

export const GeoNodeKindSchema = z.enum(["country", "state", "city"]);

export const NodeKindSchema = z.string().nullable();

export const OfficialApplicationPayloadSchema = z.object({
  placeId: z.uuid().optional(),
  name: z.string().trim().min(1),
  slug: z
    .string()
    .min(1)
    .regex(/^[a-z0-9-]+$/),
  motivation: z.string().trim().min(1),
  accountId: z.string().min(1),
  submitterAccountId: z.string().min(1).optional(),
  applicantUserId: z.string().min(1).optional(),
});

export type OfficialApplicationPayload = z.infer<typeof OfficialApplicationPayloadSchema>;

export const EventOnboardingCodeSchema = z.object({
  id: z.string(),
  code: z.string(),
  eventId: z.string().nullable(),
  eventName: z.string().nullable(),
  teamId: z.string(),
  role: z.string(),
  maxUses: z.number(),
  usedCount: z.number(),
  expiresAt: z.date().nullable(),
  revokedAt: z.date().nullable(),
  createdAt: z.date(),
});

export const ValidatorRoleSchema = z.enum(["official", "community"]);

export const ProtocolSchema = z.string().default("near");

export const ValidatorSchema = z.object({
  id: z.string(),
  nodeId: z.string(),
  accountId: z.string(),
  network: z.string(),
  protocol: z.string(),
  role: ValidatorRoleSchema,
  isDefault: z.boolean(),
  metadata: z.record(z.string(), z.unknown()),
  createdAt: z.string(),
  updatedAt: z.string(),
});

export type Validator = z.infer<typeof ValidatorSchema>;

export const TenantSchema = z.object({
  id: z.string(),
  accountId: z.string(),
  orgId: z.string().nullable(),
  ownerUserId: z.string().nullable(),
  name: z.string(),
  status: TenantStatusSchema,
  ownerKind: z.string(),
  allowUiOverrides: z.boolean(),
  allowBackendOverrides: z.boolean(),
  allowSsr: z.boolean(),
  createdAt: z.string(),
  updatedAt: z.string(),
  deletedAt: z.string().nullable(),
});

export type Tenant = z.infer<typeof TenantSchema>;

export const PublicTenantSchema = TenantSchema.omit({
  ownerUserId: true,
  allowUiOverrides: true,
  allowBackendOverrides: true,
  allowSsr: true,
});

export type PublicTenant = z.infer<typeof PublicTenantSchema>;

export const TenantBindingSchema = z.object({
  hostname: z
    .string()
    .describe("Hostname that routes to this tenant (subdomain, custom domain, or alias)"),
  tenantId: z.string().describe("ID of the tenant that owns this binding"),
  accountId: z.string(),
  allowUiOverrides: z.boolean(),
  allowBackendOverrides: z.boolean(),
  allowSsr: z.boolean(),
  status: TenantStatusSchema,
});

export const TenantAppSchema = z.object({
  accountId: z.string().describe("NEAR account that owns the tenant runtime"),
  name: z.string(),
  status: TenantStatusSchema,
  ownerKind: z
    .string()
    .describe("'dao' for DAO-owned tenants, 'user' for personal spawns, 'platform' otherwise"),
  hostname: z
    .string()
    .nullable()
    .describe("Primary domain binding hostname, or null when the tenant has none"),
  node: z
    .object({
      id: z.string(),
      slug: z.string(),
      kind: z.string().nullable(),
      name: z.string(),
    })
    .nullable()
    .describe("Node attached to this tenant, or null"),
  createdAt: z.string(),
});

export const TenantBindingRecordSchema = z.object({
  id: z.string(),
  tenantId: z.string(),
  hostname: z.string(),
  isPrimary: z.boolean(),
  isVerified: z.boolean(),
  verificationToken: z.string(),
  verifiedAt: z.string().nullable(),
  createdAt: z.string(),
  updatedAt: z.string(),
});

export const TenantBindingPublicSchema = TenantBindingRecordSchema.omit({
  verificationToken: true,
});

export type TenantBindingPublic = z.infer<typeof TenantBindingPublicSchema>;

export const NodeSchema = z.object({
  id: z.string(),
  kind: NodeKindSchema,
  slug: z.string(),
  name: z.string(),
  placeId: z.uuid().nullable().optional(),
  parentId: z.string().nullable(),
  tenantId: z.string().nullable(),
  metadata: z.record(z.string(), z.unknown()),
  bulletinPublishedAt: z.string().nullable(),
  bulletinPublisherName: z.string().nullable(),
  createdAt: z.string(),
  updatedAt: z.string(),
});

export const PlaceSchema = z.object({
  id: z.uuid(),
  slug: z.string(),
  name: z.string(),
  parentId: z.uuid().nullable(),
  latitude: z.number().nullable(),
  longitude: z.number().nullable(),
  label: z.string().nullable(),
  createdAt: z.string(),
  updatedAt: z.string(),
});

export const PlaceCommunitySchema = z.object({
  nodeId: z.uuid(),
  slug: z.string(),
  activatedAt: z.string().nullable(),
  memberCount: z.number().int().nullable(),
});

export const PlaceResolutionSchema = z.object({
  place: PlaceSchema,
  aliases: z.array(z.string()),
  community: PlaceCommunitySchema.nullable(),
});

export const PlaceMapPinSchema = z.object({
  id: z.uuid(),
  slug: z.string(),
  name: z.string(),
  latitude: z.number(),
  longitude: z.number(),
  label: z.string().nullable(),
  activated: z.boolean(),
  nodeId: z.uuid().nullable(),
});

export const PlaceBoundarySchema = z.discriminatedUnion("type", [
  z.object({ type: z.literal("Polygon"), coordinates: z.array(z.array(z.array(z.number()))) }),
  z.object({
    type: z.literal("MultiPolygon"),
    coordinates: z.array(z.array(z.array(z.array(z.number())))),
  }),
]);

export type Node = z.infer<typeof NodeSchema>;

export const SubtreeValidatorSchema = z.object({
  id: z.string(),
  accountId: z.string(),
  network: z.string(),
  protocol: z.string(),
  role: ValidatorRoleSchema,
  isDefault: z.boolean(),
});

export const SubtreeNodeSchema = z.object({
  id: z.string(),
  kind: NodeKindSchema,
  slug: z.string(),
  name: z.string(),
  parentId: z.string().nullable(),
  validators: z.array(SubtreeValidatorSchema),
});

export const NodeSummarySchema = z.object({
  node: NodeSchema,
  childrenCount: z.number().int().nonnegative(),
  subtreeNodeCount: z.number().int().nonnegative(),
  validators: z.array(ValidatorSchema),
  subtreeValidatorCount: z.number().int().nonnegative(),
  subtreeValidatorCountsByRole: z.object({
    official: z.number().int().nonnegative(),
    community: z.number().int().nonnegative(),
  }),
  children: z.array(
    z.object({
      id: z.string(),
      kind: NodeKindSchema,
      slug: z.string(),
      name: z.string(),
    }),
  ),
});

export type NodeSummary = z.infer<typeof NodeSummarySchema>;

export const NodeListSummarySchema = z.object({
  node: NodeSchema,
  childrenCount: z.number().int().nonnegative(),
  validatorCount: z.number().int().nonnegative(),
});

export const BundleFileSchema = z.object({
  path: z.string().min(1).max(512),
  contentBase64: z.string().min(1),
});

export const StorageUploadResultSchema = z.object({
  stored: z.number().int(),
  totalBytes: z.number().int(),
  integrity: z.record(z.string(), z.string()),
  storage: z
    .enum(["s3", "memory"])
    .describe(
      "Resolved bundle-storage backend: `s3` (R2/MinIO, persistent) or `memory` (ephemeral — bytes are lost on restart)",
    ),
});

export const MemberDirectoryOptInSchema = z.object({ optedIn: z.boolean() });

export const MemberDirectoryEntrySchema = z.object({
  userId: z.string(),
  name: z.string().nullable(),
  accountId: z.string().nullable(),
});

export const MemberDirectorySchema = z.object({
  count: z.number().int().nonnegative(),
  observedAt: z.iso.datetime(),
  members: z.array(MemberDirectoryEntrySchema),
  nextCursor: z.string().nullable(),
});

export const MemberCountSchema = z.object({
  count: z.number().int().nonnegative().nullable(),
  observedAt: z.iso.datetime().nullable(),
});

export const NodeDaoSchema = z.object({
  daoAccountId: z.string().nullable(),
  network: z.enum(["mainnet", "testnet"]).nullable(),
});

export const ShardDogDropIdSchema = z
  .string()
  .trim()
  .min(1)
  .max(128)
  .regex(/^[A-Za-z0-9._:-]+$/);

export const ShardDogDropsSchema = z.object({
  enabled: z.boolean(),
  canEdit: z.boolean(),
  membershipDropId: z.string().nullable(),
  events: z.array(
    z.object({
      eventId: z.string(),
      title: z.string(),
      startsAt: z.string().nullable(),
      dropId: z.string().nullable(),
    }),
  ),
});

export const MyCollectiblesSchema = z.object({
  enabled: z.boolean(),
  collectibles: z.array(
    z.object({
      organizationId: z.string(),
      kind: z.enum(["membership", "event"]),
      eventId: z.string().nullable(),
      status: z.enum(["awarded", "pending", "claim", "needs_account"]),
      viewUrl: z.string().nullable(),
      claimUrl: z.string().nullable(),
    }),
  ),
});

export const AccountCollectiblesSchema = z.object({
  enabled: z.boolean(),
  collectibles: z.array(
    z.object({
      organizationId: z.string(),
      communityName: z.string(),
      kind: z.enum(["membership", "event"]),
      eventId: z.string().nullable(),
      eventTitle: z.string().nullable(),
      awardedAt: z.string(),
      viewUrl: z.string(),
    }),
  ),
});

export const NodeCollectibleSchema = z.object({
  kind: z.enum(["membership", "event"]),
  dropId: z.string(),
  eventId: z.string().nullable(),
  eventTitle: z.string().nullable(),
  eventStartsAt: z.string().nullable(),
  name: z.string().nullable(),
  imageUrl: z.string().nullable(),
  viewUrl: z.string(),
});

export const NodeCollectiblesSchema = z.object({
  collectibles: z.array(NodeCollectibleSchema),
});

export const OnboardCommunitySchema = z.object({
  name: z.string().min(1),
  href: z.string(),
  channels: z.array(z.object({ label: z.string().min(1), url: z.string() })),
});

export const AttendanceRecordSchema = z.object({
  events: z.array(
    z.object({
      organizationId: z.string(),
      communityName: z.string(),
      eventId: z.string(),
      eventName: z.string(),
      checkedInAt: z.iso.datetime(),
      startsAt: z.iso.datetime().nullable(),
    }),
  ),
  unclassified: z.array(
    z.object({
      organizationId: z.string(),
      communityName: z.string(),
      codeId: z.string(),
      eventName: z.string(),
      checkedInAt: z.iso.datetime(),
    }),
  ),
  communities: z.array(
    z.object({
      organizationId: z.string(),
      communityName: z.string(),
      status: z.enum(["synced", "incomplete"]),
      reasons: z.array(z.enum(["failed", "not_synced", "truncated"])),
      syncedAt: z.iso.datetime().nullable(),
    }),
  ),
});

export const AttendanceReconcileSchema = z.object({
  events: z.number().int().nonnegative(),
  truncated: z.array(z.string()),
  failed: z.array(z.string()),
});

export const FeatureAreaSchema = z.enum(["node-operations", "finance", "stake", "events"]);

export const TeamJoinRequestStatusSchema = z.enum([
  "pending",
  "approved",
  "declined",
  "withdrawn",
  "closed",
]);

export const TeamJoinClosedReasonSchema = z.enum([
  "requester_left",
  "team_deleted",
  "team_not_joinable",
]);

export const JoinableTeamSchema = z.object({
  id: z.string(),
  name: z.string(),
  areas: z.array(FeatureAreaSchema),
  isMember: z.boolean(),
  pendingRequestId: z.string().nullable(),
});

export const TeamJoinRequestSchema = z.object({
  id: z.string(),
  teamId: z.string(),
  teamName: z.string(),
  teamAreas: z.array(FeatureAreaSchema),
  requesterName: z.string().nullable(),
  isMine: z.boolean(),
  status: TeamJoinRequestStatusSchema,
  closedReason: TeamJoinClosedReasonSchema.nullable(),
  endorsementCount: z.number().int().nonnegative(),
  endorsedByMe: z.boolean(),
  canEndorse: z.boolean(),
  canDecide: z.boolean(),
  createdAt: z.iso.datetime(),
  decidedAt: z.iso.datetime().nullable(),
  dismissedAt: z.iso.datetime().nullable(),
});

export const TeamJoinBoardSchema = z.object({
  canReview: z.boolean(),
  teams: z.array(JoinableTeamSchema),
  requests: z.array(TeamJoinRequestSchema),
});

const AttendanceSummarySchema = z.object({
  people: z.number().int().nonnegative(),
  returning: z.number().int().nonnegative(),
  syncedAt: z.iso.datetime().nullable(),
  partial: z.boolean(),
});

export const CommunityEngagementSchema = z.object({
  communities: z.array(
    z.object({
      organizationId: z.string(),
      memberCount: MemberCountSchema.nullable(),
      checkIns: AttendanceSummarySchema.nullable(),
    }),
  ),
});

export const PlatformAttendanceSchema = z.object({
  month: z.string(),
  people: z.number().int().nonnegative(),
  returning: z.number().int().nonnegative(),
});

export const AdminEventsSchema = z.object({
  events: z.array(
    z.object({
      id: z.string(),
      title: z.string(),
      url: z.string(),
      startsAt: z.string().nullable(),
      endsAt: z.string().nullable(),
      nodeId: z.string(),
      nodeName: z.string(),
      publicPage: z.boolean(),
      organizationId: z.string().nullable(),
      reportSubmittedAt: z.iso.datetime().nullable(),
      reportUpdatedAt: z.iso.datetime().nullable(),
      reportReviewedAt: z.iso.datetime().nullable(),
      reportSource: z.enum(EVENT_REPORT_SOURCES).nullable(),
      checkIns: AttendanceSummarySchema.nullable(),
    }),
  ),
});

export const MonthlyReportStatusSchema = z.enum(["missing", "submitted", "reviewed"]);

export const AdminMonthlyReportsSchema = z.object({
  month: reportMonthSchema,
  communities: z.array(
    z.object({
      organizationId: z.string(),
      slug: z.string().nullable(),
      name: z.string(),
      nodeId: z.uuid(),
      status: MonthlyReportStatusSchema,
      report: z
        .object({
          submittedAt: z.iso.datetime(),
          submittedByName: z.string().nullable(),
          updatedAt: z.iso.datetime(),
          reviewedAt: z.iso.datetime().nullable(),
          stats: monthlyReportStatsSchema,
        })
        .nullable(),
      events: z.object({
        ended: z.number().int().nonnegative(),
        reported: z.number().int().nonnegative(),
        toReview: z.number().int().nonnegative(),
      }),
    }),
  ),
});

export const ReportReviewSchema = z.object({ reviewedAt: z.iso.datetime().nullable() });

export const AdminTeamRequestsSchema = z.object({
  teams: z.array(
    z.object({
      teamId: z.string(),
      teamName: z.string(),
      teamAreas: z.array(FeatureAreaSchema),
      pending: z.number().int().nonnegative(),
      approved: z.number().int().nonnegative(),
      lastRequestAt: z.iso.datetime(),
    }),
  ),
  pending: z.array(
    z.object({
      id: z.string(),
      teamName: z.string(),
      requesterName: z.string().nullable(),
      endorsementCount: z.number().int().nonnegative(),
      createdAt: z.iso.datetime(),
    }),
  ),
});

export const PlatformStationsSchema = z.object({
  account: z.string().nullable(),
  organization: z
    .object({
      id: z.string(),
      name: z.string(),
      slug: z.string(),
      nodeId: z.string(),
      role: z.string().nullable(),
    })
    .nullable(),
});

const PLATFORM_STATIONS_CONFLICT = {
  CONFLICT: { status: 409, message: "Platform stations conflict" },
} as const;

const REPORT_CHANGED = {
  CONFLICT: { status: 409, message: "This report changed since it was read" },
} as const;

const AdminOrganizationSchema = z.object({
  id: z.string(),
  name: z.string(),
  slug: z.string(),
  status: z.string(),
  createdAt: z.iso.datetime(),
  memberCount: z.number().int(),
  platform: z.boolean(),
  community: z.object({ nodeId: z.string(), slug: z.string(), name: z.string() }).nullable(),
  site: z.object({ id: z.string(), accountId: z.string(), status: z.string() }).nullable(),
});

const AdminOrganizationMembershipSchema = z.object({
  role: z.string(),
  user: z.object({ id: z.string(), name: z.string().nullable(), email: z.string().nullable() }),
  organization: AdminOrganizationSchema,
});

const ORGANIZATION_IN_USE = {
  CONFLICT: { status: 409, message: "This organization is still in use" },
} as const;

const TEAM_JOIN_CONFLICT = {
  CONFLICT: { status: 409, message: "This team request can't change any more" },
} as const;

export const contract = oc.router({
  ...discoveryContract,

  ping: oc.route({ method: "GET", path: "/ping" }).output(
    z.object({
      status: z.literal("ok"),
      timestamp: z.iso.datetime(),
    }),
  ),

  listTenants: oc
    .route({ method: "GET", path: "/tenants" })
    .output(z.array(TenantSchema))
    .errors({ UNAUTHORIZED, FORBIDDEN }),

  createTenant: oc
    .route({ method: "POST", path: "/tenants" })
    .input(
      z.object({
        name: z.string(),
        accountId: z.string(),
        status: z.enum(["active", "pending"]).optional(),
        allowUiOverrides: z.boolean().default(true),
        allowBackendOverrides: z.boolean().default(false),
        allowSsr: z.boolean().default(false),
      }),
    )
    .output(TenantSchema)
    .errors({
      UNAUTHORIZED,
      FORBIDDEN,
      BAD_REQUEST,
      CONFLICT: {
        status: 409,
        message: "Tenant with this accountId already exists",
      },
    }),

  spawnTenant: oc
    .route({
      method: "POST",
      path: "/tenants/spawn",
      summary: "Spawn a user-owned tenant with a primary binding",
      description:
        "Session-gated — creates a tenant owned by the signed-in user's linked NEAR account " +
        "(wallet or passkey-derived), with the hostname as its primary binding. Hostnames under " +
        "a configured gateway zone are verified automatically.",
    })
    .input(
      z.object({
        name: z.string().min(1),
        hostname: z.string().min(1),
      }),
    )
    .output(
      z.object({
        tenant: TenantSchema,
        binding: TenantBindingRecordSchema,
        ownerAccountId: z.string(),
        publishStatus: z.enum(["pending_funding", "ready"]),
      }),
    )
    .errors({
      UNAUTHORIZED,
      FORBIDDEN,
      BAD_REQUEST,
      CONFLICT: { status: 409, message: "Tenant or hostname already exists" },
    }),

  getSpawnStatus: oc
    .route({
      method: "GET",
      path: "/tenants/spawn/{tenantId}",
      summary: "Spawn status for a user-owned tenant",
      description:
        "Returns the tenant, its bindings, and whether the owner account still needs on-chain " +
        "funding before the tenant config can be published.",
    })
    .input(z.object({ tenantId: z.string() }))
    .output(
      z.object({
        tenant: TenantSchema,
        bindings: z.array(TenantBindingRecordSchema),
        ownerAccountId: z.string(),
        publishStatus: z.enum(["pending_funding", "ready"]),
      }),
    )
    .errors({ UNAUTHORIZED, FORBIDDEN, NOT_FOUND }),

  updateTenant: oc
    .route({ method: "PATCH", path: "/tenants/{tenantId}" })
    .input(
      z.object({
        tenantId: z.string(),
        name: z.string().optional(),
        accountId: z.string().optional(),
        allowUiOverrides: z.boolean().optional(),
        allowBackendOverrides: z.boolean().optional(),
        allowSsr: z.boolean().optional(),
      }),
    )
    .output(TenantSchema)
    .errors({
      UNAUTHORIZED,
      FORBIDDEN,
      NOT_FOUND,
      BAD_REQUEST,
      CONFLICT: { status: 409, message: "Tenant with this accountId already exists" },
    }),

  deleteTenant: oc
    .route({ method: "POST", path: "/tenants/{tenantId}/delete" })
    .input(z.object({ tenantId: z.string() }))
    .output(TenantSchema)
    .errors({ UNAUTHORIZED, FORBIDDEN, NOT_FOUND }),

  suspendTenant: oc
    .route({ method: "POST", path: "/tenants/{tenantId}/suspend" })
    .input(z.object({ tenantId: z.string() }))
    .output(TenantSchema)
    .errors({ UNAUTHORIZED, FORBIDDEN, NOT_FOUND, CONFLICT }),

  reactivateTenant: oc
    .route({
      method: "POST",
      path: "/tenants/{tenantId}/reactivate",
      summary: "Activate a pending tenant, lift a suspension or restore a tenant pending deletion",
      description:
        "Platform admin — only a platform admin activates a pending tenant, lifts a suspension or " +
        "restores a tenant pending deletion. Restoring clears the deletion timestamp.",
    })
    .input(z.object({ tenantId: z.string() }))
    .output(TenantSchema)
    .errors({ UNAUTHORIZED, FORBIDDEN, NOT_FOUND, CONFLICT }),

  resolveTenant: oc
    .route({ method: "GET", path: "/tenants/account/{accountId}" })
    .input(z.object({ accountId: z.string() }))
    .output(PublicTenantSchema.nullable()),

  resolveTenantById: oc
    .route({ method: "GET", path: "/tenants/id/{tenantId}" })
    .input(z.object({ tenantId: z.string() }))
    .output(PublicTenantSchema.nullable()),

  resolveTenantByOrgId: oc
    .route({ method: "GET", path: "/tenants/org/{orgId}" })
    .input(z.object({ orgId: z.string() }))
    .output(PublicTenantSchema)
    .errors({ NOT_FOUND }),

  listTenantBindings: oc
    .route({
      method: "GET",
      path: "/tenants/bindings",
      summary: "List all active tenant domain bindings",
      description:
        "Public — returns hostname-to-tenant mapping used by the host's BindingResolver.",
    })
    .output(z.array(TenantBindingSchema)),

  listTenantApps: oc
    .route({
      method: "GET",
      path: "/tenants/apps",
      summary: "List active tenants for discovery",
      description:
        "Public — DB-backed discovery listing of active tenants with their primary hostname and attached node. Replaces FastKV registry scans for tenant discovery.",
    })
    .output(z.array(TenantAppSchema)),

  listStakeCommunities: oc
    .route({
      method: "GET",
      path: "/stake/communities",
      summary: "List communities available for staking",
      description:
        "Public — every listed community for everyone. Signed-in viewers get their active organization's community first, then their other memberships.",
    })
    .output(
      z.array(
        TenantAppSchema.extend({
          stakeable: z.boolean().describe("Whether the community has its own validator"),
          viewerMembership: z
            .enum(["active", "member"])
            .nullable()
            .describe(
              "'active' for the viewer's active organization, 'member' for another of their organizations, null otherwise",
            ),
        }),
      ),
    ),

  listTenantBindingsForTenant: oc
    .route({
      method: "GET",
      path: "/tenants/{tenantId}/bindings",
      summary: "List domain bindings for a specific tenant",
    })
    .input(z.object({ tenantId: z.string() }))
    .output(z.array(TenantBindingRecordSchema))
    .errors({ UNAUTHORIZED, NOT_FOUND }),

  createBinding: oc
    .route({ method: "POST", path: "/tenants/{tenantId}/bindings" })
    .input(
      z.object({
        tenantId: z.string(),
        hostname: z.string(),
        isPrimary: z.boolean().default(false),
      }),
    )
    .output(TenantBindingRecordSchema)
    .errors({
      UNAUTHORIZED,
      FORBIDDEN,
      BAD_REQUEST,
      NOT_FOUND,
      CONFLICT: {
        status: 409,
        message: "Hostname already in use, or the tenant already has a primary domain",
      },
    }),

  verifyCustomDomain: oc
    .route({
      method: "POST",
      path: "/tenants/{tenantId}/bindings/{bindingId}/verify",
    })
    .input(z.object({ tenantId: z.string(), bindingId: z.string() }))
    .output(TenantBindingRecordSchema)
    .errors({ UNAUTHORIZED, FORBIDDEN, NOT_FOUND, BAD_REQUEST }),

  deleteBinding: oc
    .route({
      method: "POST",
      path: "/tenants/{tenantId}/bindings/{bindingId}/delete",
    })
    .input(z.object({ tenantId: z.string(), bindingId: z.string() }))
    .output(z.object({ success: z.literal(true) }))
    .errors({
      UNAUTHORIZED,
      FORBIDDEN,
      NOT_FOUND,
      CONFLICT: { status: 409, message: "Make another domain primary before removing this one" },
    }),

  setPrimaryBinding: oc
    .route({
      method: "POST",
      path: "/tenants/{tenantId}/bindings/{bindingId}/primary",
    })
    .input(z.object({ tenantId: z.string(), bindingId: z.string() }))
    .output(TenantBindingRecordSchema)
    .errors({ UNAUTHORIZED, FORBIDDEN, NOT_FOUND }),

  resolveBindingByHostname: oc
    .route({
      method: "GET",
      path: "/tenants/bindings/resolve",
      summary: "Resolve a binding by hostname",
      description:
        "Public — returns the binding record for a hostname (used by the host resolver). " +
        "The DNS verification token is never included.",
    })
    .input(z.object({ hostname: z.string() }))
    .output(TenantBindingPublicSchema.nullable()),

  bindingPreflight: oc
    .route({
      method: "POST",
      path: "/tenants/bindings/preflight",
      summary: "Check hostname availability for a new domain binding",
    })
    .input(z.object({ hostname: z.string() }))
    .output(
      z.object({
        hostname: z.object({
          available: z.boolean(),
          format: z.enum(["valid", "invalid"]),
        }),
      }),
    )
    .errors({ UNAUTHORIZED, BAD_REQUEST }),

  approveOfficialApplication: oc
    .route({
      method: "POST",
      path: "/nodes/official-applications/approve",
      summary: "Approve an Official Application and link its DAO to the community",
      description:
        "Platform admin — links the applicant's Sputnik DAO to the activated community's organization and marks the application approved. Nothing else about the community changes; a failed approval leaves the application pending.",
    })
    .input(
      z.object({
        proposalId: z.string().min(1),
        entityId: z.string().min(1),
        expectedUpdatedAt: z.iso.datetime(),
      }),
    )
    .output(
      z.object({
        nodeId: z.string(),
        organizationId: z.string(),
        daoAccountId: z.string(),
        network: z.enum(["mainnet", "testnet"]),
      }),
    )
    .errors({
      UNAUTHORIZED,
      FORBIDDEN,
      BAD_REQUEST,
      NOT_FOUND,
      CONFLICT: { status: 409, message: "The community is linked to another DAO" },
      PRECONDITION_FAILED: { status: 412, message: "The place has no community yet" },
    }),

  listNodes: oc
    .route({ method: "GET", path: "/nodes" })
    .input(
      z.object({
        kind: z.string().min(1).optional(),
        parentId: z.string().nullable().optional(),
        tenantId: z.string().optional(),
      }),
    )
    .output(z.array(NodeSchema)),

  listNodeSummaries: oc
    .route({
      method: "GET",
      path: "/nodes/summaries",
      summary: "List nodes with direct child and validator counts",
    })
    .input(
      z.object({
        scope: z.enum(["roots", "all"]),
        kind: z.string().min(1).optional(),
      }),
    )
    .output(z.array(NodeListSummarySchema)),

  getNode: oc
    .route({ method: "GET", path: "/nodes/{nodeId}" })
    .input(z.object({ nodeId: z.string() }))
    .output(NodeSchema.nullable()),

  updateNode: oc
    .route({ method: "PATCH", path: "/nodes/{nodeId}" })
    .input(
      z.object({
        nodeId: z.string(),
        kind: z.string().min(1).optional(),
        metadata: z.record(z.string(), z.unknown()).optional(),
      }),
    )
    .output(NodeSchema)
    .errors({ UNAUTHORIZED, FORBIDDEN, NOT_FOUND, BAD_REQUEST }),

  setNodeBulletin: oc
    .route({
      method: "PUT",
      path: "/nodes/{nodeId}/bulletin",
      summary: "Set or clear a community's dashboard bulletin",
      description:
        "Merges into node metadata rather than replacing it, unlike updateNode — safe against clobbering poolAccountId or other metadata keys.",
    })
    .input(
      z.object({
        nodeId: z.string(),
        bulletin: z.string().max(2000).nullable(),
      }),
    )
    .output(NodeSchema)
    .errors({ UNAUTHORIZED, FORBIDDEN, NOT_FOUND }),

  deleteNode: oc
    .route({ method: "POST", path: "/nodes/{nodeId}/delete" })
    .input(z.object({ nodeId: z.string() }))
    .output(z.object({ success: z.literal(true) }))
    .errors({ UNAUTHORIZED, FORBIDDEN, NOT_FOUND }),

  listRootNodes: oc
    .route({
      method: "GET",
      path: "/nodes/roots",
      summary: "List root nodes (no parent)",
      description: "Public — returns top-level nodes such as countries or city-states.",
    })
    .output(z.array(NodeSchema)),

  listChildren: oc
    .route({ method: "GET", path: "/nodes/{nodeId}/children" })
    .input(z.object({ nodeId: z.string() }))
    .output(z.array(NodeSchema)),

  listNodeAncestors: oc
    .route({
      method: "GET",
      path: "/nodes/{nodeId}/ancestors",
      summary: "List a node's ancestor communities, nearest first",
      description:
        "Public — follows the same parent edges as listChildren up from the node: the nearest ancestor place with a community, or the legacy parent for nodes without a place.",
    })
    .input(z.object({ nodeId: z.string() }))
    .output(z.array(NodeSchema))
    .errors({ NOT_FOUND }),

  getSubtree: oc
    .route({
      method: "GET",
      path: "/nodes/{nodeId}/subtree",
      summary: "Get a node subtree with validators",
      description: "Public — returns the node and all descendants with validators per node.",
    })
    .input(z.object({ nodeId: z.string() }))
    .output(z.array(SubtreeNodeSchema))
    .errors({ NOT_FOUND }),

  getNodeSummary: oc
    .route({
      method: "GET",
      path: "/nodes/{nodeId}/summary",
      summary: "Get an aggregated node summary",
      description: "Public — returns node structure and validator totals.",
    })
    .input(z.object({ nodeId: z.string() }))
    .output(NodeSummarySchema)
    .errors({ NOT_FOUND }),

  resolveNodeBySlug: oc
    .route({ method: "GET", path: "/nodes/resolve" })
    .input(
      z.object({
        slug: z.string(),
      }),
    )
    .output(NodeSchema.nullable()),

  resolvePlace: oc
    .route({
      method: "GET",
      path: "/places/resolve",
      summary: "Resolve a canonical place by slug or alias (GeoNames ID, ISO code)",
      description:
        "Public, session-free read over the place catalog. The response includes the community bound to the place (null when the place has not been activated) with its member count. Boundary geometry is excluded and served on demand.",
    })
    .input(z.object({ place: z.string().min(1) }))
    .output(PlaceResolutionSchema.nullable()),

  listRootPlaces: oc
    .route({ method: "GET", path: "/places/roots", summary: "List catalog places with no parent" })
    .input(z.object({}))
    .output(z.array(PlaceSchema)),

  getPlace: oc
    .route({ method: "GET", path: "/places/{placeId}", summary: "Get one catalog place" })
    .input(z.object({ placeId: z.uuid() }))
    .output(PlaceSchema.nullable()),

  listPlaceChildren: oc
    .route({
      method: "GET",
      path: "/places/{placeId}/children",
      summary: "List direct children of a catalog place",
    })
    .input(z.object({ placeId: z.uuid() }))
    .output(z.array(PlaceSchema)),

  getPlaceBoundary: oc
    .route({
      method: "GET",
      path: "/places/{placeId}/boundary",
      summary: "Get the place's boundary geometry on demand",
    })
    .input(z.object({ placeId: z.uuid() }))
    .output(PlaceBoundarySchema.nullable()),

  listPlaceBoundaries: oc
    .route({
      method: "POST",
      path: "/places/boundaries",
      summary: "Boundary geometry for many catalog places, keyed by place id",
      description:
        "Map views fetch geometry in one round trip. Places without a boundary are omitted — callers treat a missing key as marker-only.",
    })
    .input(z.object({ placeIds: z.array(z.uuid()).min(1).max(500) }))
    .output(z.array(z.object({ placeId: z.uuid(), boundary: PlaceBoundarySchema.nullable() }))),

  listPlaceMapPins: oc
    .route({
      method: "GET",
      path: "/places/map",
      summary: "Pins for every catalog place that has coordinates",
      description:
        "Public, session-free. Pins only — no boundary payloads. activated is true when the place has a live community.",
    })
    .input(z.object({}))
    .output(z.array(PlaceMapPinSchema)),

  activateCommunity: oc
    .route({
      method: "POST",
      path: "/places/activate",
      summary: "Activate a place into a community",
      description:
        "Session required. Idempotent: creates the community's organization and joins the activator as its first member, or returns the existing community untouched. No approval, no DAO proof, no site, no publication — governance arrives later when the community's Official Application is accepted.",
    })
    .input(z.object({ place: z.string().min(1) }))
    .output(
      z.object({
        nodeId: z.uuid(),
        placeId: z.uuid(),
        slug: z.string(),
        organizationId: z.string(),
        joinCode: z.string(),
        alreadyActivated: z.boolean(),
      }),
    )
    .errors({ UNAUTHORIZED, NOT_FOUND, CONFLICT }),

  joinCommunity: oc
    .route({
      method: "POST",
      path: "/places/{placeId}/join",
      summary: "Join the community of a place",
      description:
        "Session required. Redeems the community's standing join code on behalf of the caller. Returns alreadyMember when the caller already belongs.",
    })
    .input(z.object({ placeId: z.uuid() }))
    .output(
      z.object({
        organizationId: z.string(),
        nodeId: z.uuid(),
        slug: z.string(),
        alreadyMember: z.boolean(),
      }),
    )
    .errors({ UNAUTHORIZED, NOT_FOUND, CONFLICT }),

  getCommunityJoinState: oc
    .route({
      method: "GET",
      path: "/nodes/{nodeId}/join-state",
      summary: "Whether a community can be joined, and whether the caller belongs",
      description:
        "Public. joinable is true when the community has a place, a standing join code and no inactive tenant. member is true when the caller belongs to the community's organization.",
    })
    .input(z.object({ nodeId: z.uuid() }))
    .output(z.object({ joinable: z.boolean(), member: z.boolean() })),

  listValidators: oc
    .route({
      method: "GET",
      path: "/validators",
      summary: "List validators with optional filters",
    })
    .input(
      z.object({
        nodeId: z.string().optional(),
        role: ValidatorRoleSchema.optional(),
      }),
    )
    .output(z.array(ValidatorSchema)),

  listValidatorsByNode: oc
    .route({
      method: "GET",
      path: "/validators/by-node/{nodeId}",
      summary: "List all validators directly attached to a node",
    })
    .input(z.object({ nodeId: z.string() }))
    .output(z.array(ValidatorSchema)),

  getValidator: oc
    .route({ method: "GET", path: "/validators/{validatorId}" })
    .input(z.object({ validatorId: z.string() }))
    .output(ValidatorSchema.nullable()),

  resolveValidatorByAccountId: oc
    .route({
      method: "GET",
      path: "/validators/resolve",
      summary: "Resolve a validator by accountId",
    })
    .input(z.object({ accountId: z.string() }))
    .output(ValidatorSchema.nullable()),

  getStakingPoolApproval: oc
    .route({
      method: "GET",
      path: "/validators/staking-pool-approval",
      summary: "Check whether an account is an approved staking pool",
      description:
        "Asks the network's staking pool whitelist (is_whitelisted) whether the account is an approved staking pool.",
    })
    .input(z.object({ accountId: z.string(), network: z.string().default("mainnet") }))
    .output(z.object({ approved: z.boolean() }))
    .errors({ BAD_REQUEST, CONNECTION_ERROR }),

  createValidator: oc
    .route({ method: "POST", path: "/validators" })
    .input(
      z.object({
        nodeId: z.string(),
        accountId: z.string(),
        network: z.string().default("mainnet"),
        protocol: ProtocolSchema,
        role: ValidatorRoleSchema.default("official"),
        isDefault: z.boolean().default(false),
        metadata: z.record(z.string(), z.unknown()).optional(),
      }),
    )
    .output(ValidatorSchema)
    .errors({ UNAUTHORIZED, FORBIDDEN, NOT_FOUND, BAD_REQUEST, CONNECTION_ERROR }),

  updateValidator: oc
    .route({ method: "PATCH", path: "/validators/{validatorId}" })
    .input(
      z.object({
        validatorId: z.string(),
        accountId: z.string().optional(),
        network: z.string().optional(),
        protocol: z.string().optional(),
        role: ValidatorRoleSchema.optional(),
        isDefault: z.boolean().optional(),
        metadata: z.record(z.string(), z.unknown()).optional(),
      }),
    )
    .output(ValidatorSchema)
    .errors({ UNAUTHORIZED, FORBIDDEN, NOT_FOUND, BAD_REQUEST, CONNECTION_ERROR }),

  deleteValidator: oc
    .route({ method: "POST", path: "/validators/{validatorId}/delete" })
    .input(z.object({ validatorId: z.string() }))
    .output(z.object({ success: z.literal(true) }))
    .errors({ UNAUTHORIZED, FORBIDDEN, NOT_FOUND }),

  setDefaultValidator: oc
    .route({ method: "POST", path: "/validators/{validatorId}/default" })
    .input(z.object({ validatorId: z.string() }))
    .output(ValidatorSchema)
    .errors({ UNAUTHORIZED, FORBIDDEN, NOT_FOUND, BAD_REQUEST, CONNECTION_ERROR }),

  testError: oc
    .route({
      method: "GET",
      path: "/errors",
      summary: "Trigger a specific error kind",
      description:
        "Regression-test helper that throws the requested error kind so the host error surface can be validated.",
      tags: ["Testing"],
    })
    .input(
      z.object({
        kind: ErrorTestKindSchema.describe("Which error kind to trigger"),
      }),
    )
    .output(
      z.object({
        ok: z.literal(true).describe("Always true when no error is thrown"),
      }),
    )
    .errors({ UNAUTHORIZED, FORBIDDEN, NOT_FOUND, BAD_REQUEST }),

  createEventOnboardingCode: oc
    .route({ method: "POST", path: "/onboarding/event-codes" })
    .input(
      z.object({
        eventId: z.uuid(),
        maxUses: z.number().int().min(1).max(500).optional(),
        expiresAt: z.iso.datetime().optional(),
      }),
    )
    .output(EventOnboardingCodeSchema)
    .errors({ UNAUTHORIZED, FORBIDDEN, NOT_FOUND, BAD_REQUEST, CONFLICT }),

  uploadStorageBundle: oc
    .route({ method: "POST", path: "/storage/bundles" })
    .input(
      z.object({
        account: z.string().min(1),
        gateway: z.string().min(1),
        workspace: z.string().min(1),
        files: z.array(BundleFileSchema).min(1).max(10_000),
      }),
    )
    .output(StorageUploadResultSchema)
    .errors({ UNAUTHORIZED, FORBIDDEN, BAD_REQUEST, CONNECTION_ERROR }),
  getMemberDirectoryOptIn: oc
    .route({ method: "GET", path: "/members/directory/opt-in" })
    .output(MemberDirectoryOptInSchema)
    .errors({ UNAUTHORIZED }),

  setMemberDirectoryOptIn: oc
    .route({ method: "POST", path: "/members/directory/opt-in" })
    .input(MemberDirectoryOptInSchema)
    .output(MemberDirectoryOptInSchema)
    .errors({ UNAUTHORIZED }),

  getMemberDirectory: oc
    .route({
      method: "GET",
      path: "/members/directory",
      summary: "List a community's member count and opted-in names",
      description:
        "Members only — returns the upstream member count and, one page of members at a time, the names of current members who opted in, without emails.",
    })
    .input(
      z.object({
        organizationId: z.string().min(1),
        limit: z.number().int().min(1).max(100).default(100),
        cursor: z.string().regex(/^\d+$/).optional(),
      }),
    )
    .output(MemberDirectorySchema)
    .errors({ UNAUTHORIZED, FORBIDDEN }),

  getNodeMemberCount: oc
    .route({
      method: "GET",
      path: "/nodes/{nodeId}/member-count",
      summary: "Get a community's last observed member count",
      description: "Public — the count a member's Overview last observed, with its time. No names.",
    })
    .input(z.object({ nodeId: z.string() }))
    .output(MemberCountSchema),

  getNodeDao: oc
    .route({
      method: "GET",
      path: "/nodes/{nodeId}/dao",
      summary: "Get the Node DAO that owns a community",
      description:
        "Public — the Sputnik DAO linked to the community: the DAO an approved Official Application linked to its organization, or the legacy tenant owner. Null when the community is not official.",
    })
    .input(z.object({ nodeId: z.string() }))
    .output(NodeDaoSchema),

  getOnboardCommunity: oc
    .route({
      method: "GET",
      path: "/communities/by-organization/{organizationId}",
      summary: "Get the community page and channels for an organization",
      description:
        "Public — for the auth plugin's joined screen: the community's City Node name, its page and its published discovery channels. Not found when the organization isn't an active community or has no City Node.",
    })
    .input(z.object({ organizationId: z.string().min(1) }))
    .output(OnboardCommunitySchema)
    .errors({ NOT_FOUND }),

  getShardDogDrops: oc
    .route({
      method: "GET",
      path: "/communities/by-organization/{organizationId}/sharddog-drops",
      summary: "Get a community's ShardDog drops",
      description:
        "Public — the community's membership drop and each of its events with the drop linked to it. canEdit is true for the community's owners and admins and for platform admins.",
    })
    .input(z.object({ organizationId: z.string().min(1) }))
    .output(ShardDogDropsSchema)
    .errors({ NOT_FOUND }),

  getNodeCollectibles: oc
    .route({
      method: "GET",
      path: "/nodes/{nodeId}/collectibles",
      summary: "Get a community's ShardDog collectibles",
      description:
        "Public — the community's membership ShardDog and the ShardDog of each public event, for the drops linked to them, each with a View in ShardDog link. Empty when ShardDog is off or nothing is linked.",
    })
    .input(z.object({ nodeId: z.uuid() }))
    .output(NodeCollectiblesSchema),

  setShardDogDrop: oc
    .route({
      method: "PUT",
      path: "/communities/by-organization/{organizationId}/sharddog-drops",
      summary: "Link or clear a community's or event's ShardDog drop",
      description:
        "Community owners and admins, and platform admins. Without eventId it sets the community's membership drop; with eventId it sets that event's drop. A null dropId clears it.",
    })
    .input(
      z.object({
        organizationId: z.string().min(1),
        eventId: z.string().min(1).optional(),
        dropId: ShardDogDropIdSchema.nullable(),
      }),
    )
    .output(ShardDogDropsSchema)
    .errors({ UNAUTHORIZED, FORBIDDEN, NOT_FOUND }),

  getMyCollectibles: oc
    .route({
      method: "GET",
      path: "/collectibles/me",
      summary: "List the caller's ShardDog collectibles from event check-ins",
      description:
        "Caller only — each membership and event ShardDog earned by checking in, with its View in ShardDog link once awarded, or a one-time claim link (status claim) when no NEAR account is known. First attaches the caller's primary NEAR account to awards with neither an account nor a claim link, and retries their pending awards. With organizationId, only that community.",
    })
    .input(z.object({ organizationId: z.string().min(1).optional() }))
    .output(MyCollectiblesSchema)
    .errors({ UNAUTHORIZED }),

  getAccountCollectibles: oc
    .route({
      method: "GET",
      path: "/collectibles/accounts/{accountId}",
      summary: "List the City Node ShardDogs awarded to a NEAR account",
      description:
        "Public — the membership and event ShardDogs this NEAR account has been awarded by checking in, newest first, each with its View in ShardDog link. Only live communities and published events are listed; pending awards are left out.",
    })
    .input(z.object({ accountId: z.string().min(1).max(64) }))
    .output(AccountCollectiblesSchema),

  getMyAttendance: oc
    .route({
      method: "GET",
      path: "/attendance/me",
      summary: "List the events the caller checked in at",
      description:
        "Caller only — distinct events per community, unclassified check-ins and each community's sync coverage. With organizationId, only that community, and only while the caller is a member.",
    })
    .input(z.object({ organizationId: z.string().min(1).optional() }))
    .output(AttendanceRecordSchema)
    .errors({ UNAUTHORIZED, FORBIDDEN }),

  listReportCommunities: oc
    .route({
      method: "GET",
      path: "/reports/communities",
      summary: "List the communities the caller reports for",
      description:
        "Caller only — active communities where the caller is an owner, an admin or on a team with the events area, each with the node its reports are kept on and every node whose events it reports. memberships counts every community the caller belongs to.",
    })
    .output(
      z.object({
        communities: z.array(
          z.object({
            organizationId: z.string(),
            slug: z.string(),
            name: z.string(),
            nodeId: z.uuid(),
            nodeIds: z.array(z.uuid()),
          }),
        ),
        memberships: z.number().int().nonnegative(),
      }),
    )
    .errors({ UNAUTHORIZED }),

  reconcileAttendance: oc
    .route({
      method: "POST",
      path: "/attendance/reconcile",
      summary: "Confirm a community's check-ins from its onboarding codes",
      description:
        "Organizers only — reads each community event's codes and their check-ins from auth and records them. Idempotent.",
    })
    .input(z.object({ organizationId: z.string().min(1) }))
    .output(AttendanceReconcileSchema)
    .errors({ UNAUTHORIZED, FORBIDDEN }),

  listCommunityJoinCodes: oc
    .route({
      method: "GET",
      path: "/admin/join-codes",
      summary: "List which communities have a standing join code",
      description:
        "Platform admins only. One row per community with a place: whether it has the standing join code members join with.",
    })
    .output(
      z.object({
        communities: z.array(z.object({ nodeId: z.uuid(), hasJoinCode: z.boolean() })),
      }),
    )
    .errors({ UNAUTHORIZED, FORBIDDEN }),

  repairCommunityJoin: oc
    .route({
      method: "POST",
      path: "/admin/nodes/{nodeId}/join-code",
      summary: "Give a community its standing join code",
      description:
        "Platform admins only. Links the node to its site's organization when the node has none, then mints and attaches the standing join code. Returns the code, or the reason it could not be made.",
    })
    .input(z.object({ nodeId: z.uuid() }))
    .output(z.object({ nodeId: z.uuid(), orgId: z.string(), joinCodeId: z.string() }))
    .errors({ UNAUTHORIZED, FORBIDDEN, NOT_FOUND, CONFLICT }),

  getPlatformAttendance: oc
    .route({
      method: "GET",
      path: "/admin/attendance",
      summary: "Count the people who checked in across the platform in one month",
      description:
        "Platform admins only — distinct people with a synced check-in during the UTC month, each counted once across communities, and how many of them had checked in at an earlier event.",
    })
    .input(z.object({ month: z.string().regex(/^\d{4}-(0[1-9]|1[0-2])$/) }))
    .output(PlatformAttendanceSchema)
    .errors({ UNAUTHORIZED, FORBIDDEN }),

  getCommunityEngagement: oc
    .route({
      method: "GET",
      path: "/admin/engagement",
      summary: "List each community's member count and check-ins on record",
      description:
        "Platform admins only — the last observed member count and the check-ins City Node has synced per organization, with how many people came to two or more events.",
    })
    .output(CommunityEngagementSchema)
    .errors({ UNAUTHORIZED, FORBIDDEN }),

  getAdminEvents: oc
    .route({
      method: "GET",
      path: "/admin/events",
      summary: "List every community's shown events with the check-ins City Node has synced",
      description:
        "Platform admins only — newest first. Check-ins and returning people come from check-ins organizers have synced; null means the event hasn't been synced.",
    })
    .output(AdminEventsSchema)
    .errors({ UNAUTHORIZED, FORBIDDEN }),

  getAdminMonthlyReports: oc
    .route({
      method: "GET",
      path: "/admin/reports/monthly",
      summary: "List every community's monthly report for one month",
      description:
        "Platform admins only — one row per community expected to report that month (active, not a platform node, activated before the month ended), with its report status, who submitted it, the saved numbers, and the month's ended events reported.",
    })
    .input(z.object({ month: reportMonthSchema }))
    .output(AdminMonthlyReportsSchema)
    .errors({ UNAUTHORIZED, FORBIDDEN, BAD_REQUEST }),

  getAdminOrganizations: oc
    .route({
      method: "GET",
      path: "/admin/organizations",
      summary: "List organizations with member counts and what uses each",
      description:
        "Platform admins only — every non-personal auth organization with its member count, the community (node) and site (tenant) linked to it, and whether it is the platform organization. Use it to find stray organizations that nothing uses.",
    })
    .input(z.object({ search: z.string().trim().max(100).optional() }))
    .output(z.object({ organizations: z.array(AdminOrganizationSchema), total: z.number().int() }))
    .errors({ UNAUTHORIZED, FORBIDDEN }),

  getAdminUserOrganizations: oc
    .route({
      method: "GET",
      path: "/admin/organizations/memberships",
      summary: "Find every organization a user belongs to",
      description:
        "Platform admins only — finds the person by user id, email or name through the auth plugin, then lists their memberships in every non-personal organization. A NEAR account only matches through the email auth derives for a top-level account (alice.near → alice@near.email); people who linked NEAR later, or use a sub-account or implicit account, are found by user id or name.",
    })
    .input(z.object({ query: z.string().trim().min(2).max(200) }))
    .output(z.object({ memberships: z.array(AdminOrganizationMembershipSchema) }))
    .errors({ UNAUTHORIZED, FORBIDDEN, BAD_REQUEST }),

  removeAdminOrganizationMember: oc
    .route({
      method: "POST",
      path: "/admin/organizations/{organizationId}/members/remove",
      summary: "Remove a user from an organization",
      description:
        "Platform admins only. The auth plugin refuses to remove an organization's only owner; delete the organization instead.",
    })
    .input(z.object({ organizationId: z.string().min(1), userId: z.string().min(1) }))
    .output(z.object({ success: z.literal(true) }))
    .errors({ UNAUTHORIZED, FORBIDDEN, NOT_FOUND, BAD_REQUEST }),

  deleteAdminOrganization: oc
    .route({
      method: "POST",
      path: "/admin/organizations/{organizationId}/delete",
      summary: "Delete an organization nothing uses",
      description:
        "Platform admins only. Refused while a community (node) or a live site (tenant) still uses the organization, and for the platform organization and personal organizations. Delete the community first.",
    })
    .input(z.object({ organizationId: z.string().min(1) }))
    .output(z.object({ success: z.literal(true) }))
    .errors({ UNAUTHORIZED, FORBIDDEN, NOT_FOUND, ...ORGANIZATION_IN_USE }),

  reviewMonthlyReport: oc
    .route({
      method: "POST",
      path: "/admin/reports/monthly/review",
      summary: "Mark a community's monthly report reviewed, or not reviewed",
      description:
        "Platform admins only. Reading and marking reviewed is the whole review: nothing is sent back to the community. Editing the report clears it, and `updatedAt` is the version that was read: a report edited since then is refused with a conflict.",
    })
    .input(
      z.object({
        nodeId: z.uuid(),
        month: reportMonthSchema,
        reviewed: z.boolean(),
        updatedAt: z.iso.datetime(),
      }),
    )
    .output(ReportReviewSchema)
    .errors({ UNAUTHORIZED, FORBIDDEN, NOT_FOUND, ...REPORT_CHANGED }),

  reviewEventReport: oc
    .route({
      method: "POST",
      path: "/admin/reports/events/review",
      summary: "Mark an event report reviewed, or not reviewed",
      description:
        "Platform admins only. Reading and marking reviewed is the whole review: nothing is sent back to the community. Editing the report clears it, and `updatedAt` is the version that was read: a report edited since then is refused with a conflict.",
    })
    .input(z.object({ activityId: z.uuid(), reviewed: z.boolean(), updatedAt: z.iso.datetime() }))
    .output(ReportReviewSchema)
    .errors({ UNAUTHORIZED, FORBIDDEN, NOT_FOUND, ...REPORT_CHANGED }),

  getCommunityTeamRequests: oc
    .route({
      method: "GET",
      path: "/admin/organizations/{organizationId}/team-requests",
      summary: "List the team requests City Node has recorded for one community",
      description:
        "Platform admins only — teams seen through join requests with their counts, and the requests waiting for a decision. Not the full team roster.",
    })
    .input(z.object({ organizationId: z.string().min(1) }))
    .output(AdminTeamRequestsSchema)
    .errors({ UNAUTHORIZED, FORBIDDEN }),

  getPlatformStations: oc
    .route({
      method: "GET",
      path: "/admin/stations",
      summary: "Read the platform organization that runs platform stations",
      description:
        "Platform admins only — the configured stations account, and the platform organization, its hidden node and the caller's role in it once set up.",
    })
    .output(PlatformStationsSchema)
    .errors({ UNAUTHORIZED, FORBIDDEN }),

  setUpPlatformStations: oc
    .route({
      method: "POST",
      path: "/admin/stations",
      summary: "Create the platform organization and its hidden node",
      description:
        "Platform admins only — creates an organization owned by the caller, a tenant under the configured stations account, and a platform node kept out of every public listing.",
    })
    .input(
      z.object({
        name: z.string().trim().min(1).max(80),
        slug: z
          .string()
          .min(1)
          .max(48)
          .regex(/^[a-z0-9]+(?:-[a-z0-9]+)*$/),
      }),
    )
    .output(PlatformStationsSchema)
    .errors({ UNAUTHORIZED, FORBIDDEN, BAD_REQUEST, ...PLATFORM_STATIONS_CONFLICT }),

  joinPlatformStations: oc
    .route({
      method: "POST",
      path: "/admin/stations/join",
      summary: "Add the calling platform admin to the platform organization",
      description:
        "Platform admins only — makes the caller an admin of the platform organization so they can run its stations.",
    })
    .output(PlatformStationsSchema)
    .errors({ UNAUTHORIZED, FORBIDDEN, NOT_FOUND }),

  getTeamJoinBoard: oc
    .route({
      method: "GET",
      path: "/members/teams",
      summary: "List a community's joinable teams and the team requests the caller may see",
      description:
        "Members only — teams with a recognized Feature Area, the caller's own requests, requests on teams the caller belongs to, and every request for owners and admins. No emails.",
    })
    .input(z.object({ organizationId: z.string().min(1) }))
    .output(TeamJoinBoardSchema)
    .errors({ UNAUTHORIZED, FORBIDDEN }),

  requestToJoinTeam: oc
    .route({ method: "POST", path: "/members/teams/requests", summary: "Ask to join a team" })
    .input(z.object({ organizationId: z.string().min(1), teamId: z.string().min(1) }))
    .output(TeamJoinRequestSchema)
    .errors({ UNAUTHORIZED, FORBIDDEN, BAD_REQUEST, ...TEAM_JOIN_CONFLICT }),

  withdrawTeamJoinRequest: oc
    .route({
      method: "POST",
      path: "/members/teams/requests/{requestId}/withdraw",
      summary: "Withdraw your own pending team request",
    })
    .input(z.object({ requestId: z.uuid() }))
    .output(TeamJoinRequestSchema)
    .errors({ UNAUTHORIZED, FORBIDDEN, NOT_FOUND, ...TEAM_JOIN_CONFLICT }),

  endorseTeamJoinRequest: oc
    .route({
      method: "POST",
      path: "/members/teams/requests/{requestId}/endorse",
      summary: "Endorse a pending request to join a team you belong to",
    })
    .input(z.object({ requestId: z.uuid() }))
    .output(TeamJoinRequestSchema)
    .errors({ UNAUTHORIZED, FORBIDDEN, NOT_FOUND, ...TEAM_JOIN_CONFLICT }),

  decideTeamJoinRequest: oc
    .route({
      method: "POST",
      path: "/members/teams/requests/{requestId}/decision",
      summary: "Approve or decline a team request",
      description:
        "Owners and admins only. Approval adds the requester to the team upstream in the approver's context and is recorded only when that succeeds.",
    })
    .input(z.object({ requestId: z.uuid(), decision: z.enum(["approve", "decline"]) }))
    .output(TeamJoinRequestSchema)
    .errors({ UNAUTHORIZED, FORBIDDEN, NOT_FOUND, CONNECTION_ERROR, ...TEAM_JOIN_CONFLICT }),

  dismissTeamJoinRequest: oc
    .route({
      method: "POST",
      path: "/members/teams/requests/{requestId}/dismiss",
      summary: "Dismiss the decision on your own team request",
      description:
        "Requester only. Hides an approved or declined request from Home on every device; approved requests also leave the requester's list.",
    })
    .input(z.object({ requestId: z.uuid() }))
    .output(TeamJoinRequestSchema)
    .errors({ UNAUTHORIZED, FORBIDDEN, NOT_FOUND, ...TEAM_JOIN_CONFLICT }),
});

export type ContractType = typeof contract;
