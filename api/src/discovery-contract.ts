import "@orpc/openapi/extensions/route";
import { oc } from "@orpc/contract";
import { BAD_REQUEST, FORBIDDEN, NOT_FOUND, UNAUTHORIZED } from "every-plugin/errors";
import { z } from "zod";

export const webUrl = z
  .url()
  .max(2000)
  .refine((value) => /^https?:\/\//i.test(value), "Use an HTTP(S) URL");
export const profileSchema = z
  .object({
    nodeId: z.uuid(),
    summary: z.string().trim().max(1000),
    location: z.string().trim().max(120),
    region: z.string().trim().max(120),
    latitude: z.number().min(-85).max(85).nullable(),
    longitude: z.number().min(-180).max(180).nullable(),
    channels: z.array(z.object({ label: z.string().trim().min(1).max(80), url: webUrl })).max(10),
    published: z.boolean(),
    geocodedLocation: z.string().trim().max(120).nullable().optional(),
    geocodeHint: z.string().trim().max(200).nullable().optional(),
  })
  .refine(
    (p) => (p.latitude === null) === (p.longitude === null),
    "Provide both coordinates or neither",
  )
  .refine(
    (p) => p.latitude === null || p.location.length > 0 || p.region.length > 0,
    "Confirm the location label",
  );
export type DiscoveryProfile = z.infer<typeof profileSchema>;
export type StoredDiscoveryProfile = DiscoveryProfile;

export const EVENT_REPORT_AUDIENCES = [
  "general",
  "developers",
  "academic",
  "smb",
  "other",
] as const;

const reportText = z.string().trim().max(4000);
const requiredReportText = reportText.min(1);
const reportLinks = z.array(webUrl).max(20);

export const eventReportSchema = z
  .object({
    format: z.enum(["irl", "online"]),
    socialLinks: reportLinks.min(1),
    focus: z.enum(["ai", "crypto"]),
    audiences: z.array(z.enum(EVENT_REPORT_AUDIENCES)).min(1),
    audienceOther: z.string().trim().max(200),
    theme: requiredReportText,
    attendees: z.number().int().nonnegative().max(100_000),
    slideLinks: reportLinks,
    kpis: z.tuple([requiredReportText.max(300), requiredReportText.max(300), reportText.max(300)]),
    wentWell: requiredReportText,
    improvements: requiredReportText,
    talentAfter: requiredReportText,
    talentDuring: requiredReportText,
    materialsNeeded: reportText,
    hadPartners: z.boolean(),
    partners: reportText,
    nextActions: requiredReportText,
    insights: reportText,
    mediaLinks: reportLinks,
  })
  .refine((report) => !report.audiences.includes("other") || report.audienceOther.length > 0, {
    message: "Describe the other audience",
    path: ["audienceOther"],
  })
  .refine((report) => !report.hadPartners || report.partners.length > 0, {
    message: "Name the partners",
    path: ["partners"],
  });
export type EventReport = z.infer<typeof eventReportSchema>;

export const EVENT_REPORT_FORM_VERSION = 1;

export const EVENT_REPORT_SOURCES = ["app", "import"] as const;
export type EventReportSource = (typeof EVENT_REPORT_SOURCES)[number];

export const storedEventReportSchema = z.object({
  activityId: z.uuid(),
  formVersion: z.number().int().positive(),
  report: eventReportSchema,
  source: z.enum(EVENT_REPORT_SOURCES),
  submittedAt: z.iso.datetime(),
  updatedAt: z.iso.datetime(),
  reviewedAt: z.iso.datetime().nullable(),
});

export const MONTHLY_REPORT_NOTES_MAX = 20_000;

export const reportMonthSchema = z
  .string()
  .regex(/^\d{4}-(0[1-9]|1[0-2])$/, "Use a month like 2026-11");

export const monthlyReportStatsSchema = z.object({
  eventsHeld: z.number().int().nonnegative(),
  checkIns: z.number().int().nonnegative(),
  joins: z.number().int().nonnegative(),
  newMembers: z.number().int().nonnegative(),
});
export type MonthlyReportStats = z.infer<typeof monthlyReportStatsSchema>;

export const storedMonthlyReportSchema = z.object({
  nodeId: z.uuid(),
  month: reportMonthSchema,
  notes: z.string(),
  stats: monthlyReportStatsSchema,
  submittedBy: z.string(),
  submittedByName: z.string().nullable(),
  submittedAt: z.iso.datetime(),
  updatedAt: z.iso.datetime(),
  reviewedAt: z.iso.datetime().nullable(),
});

export const communityBuildersSchema = z.object({
  path: z.string(),
  baseUrl: z.string(),
  status: z.enum(["ok", "unavailable"]),
  builders: z.object({
    items: z.array(
      z.object({ nearAccount: z.string(), name: z.string().nullable(), url: z.string() }),
    ),
    total: z.number().int().nonnegative(),
    url: z.string(),
  }),
  projects: z.object({
    items: z.array(
      z.object({
        title: z.string(),
        description: z.string().nullable(),
        logoUrl: z.string().nullable(),
        url: z.string(),
      }),
    ),
    total: z.number().int().nonnegative(),
    url: z.string(),
  }),
});
export const activitySchema = z.object({
  id: z.uuid(),
  ownerNodeId: z.uuid(),
  placeId: z.uuid().nullable().optional(),
  luma: z
    .object({
      calendarId: z.string(),
      eventId: z.string(),
      placeMatch: z.enum(["coordinate", "address", "manual", "none"]).optional(),
      venueKey: z.string().optional(),
      removed: z.boolean().optional(),
    })
    .optional(),
  nodeIds: z.array(z.uuid()).min(1).max(30),
  kind: z.enum(["event", "social"]),
  title: z.string().trim().min(1).max(160),
  summary: z.string().trim().max(2000),
  url: webUrl,
  source: z.string().trim().min(1).max(120),
  publishedAt: z.iso.datetime(),
  startsAt: z.iso.datetime().nullable(),
  endsAt: z.iso.datetime().nullable(),
  timezone: z
    .string()
    .max(80)
    .refine((v) => {
      try {
        new Intl.DateTimeFormat("en", { timeZone: v });
        return true;
      } catch {
        return false;
      }
    }, "Use a valid timezone"),
  venue: z.string().trim().max(240),
  status: z.enum(["draft", "published", "cancelled"]),
});
export type DiscoveryActivity = z.infer<typeof activitySchema>;
export const publicActivitySchema = activitySchema.extend({
  ownerNodeId: z.uuid().nullable(),
  nodeIds: z.array(z.uuid()),
});
export type PublicActivity = z.infer<typeof publicActivitySchema>;
export const nodeActivitySchema = activitySchema.extend({ ownerNodeId: z.uuid().nullable() });
export type NodeActivity = z.infer<typeof nodeActivitySchema>;
export const lumaTriageEventSchema = z.object({
  id: z.uuid(),
  title: z.string(),
  url: webUrl,
  venue: z.string(),
  startsAt: z.iso.datetime().nullable(),
  endsAt: z.iso.datetime().nullable(),
  timezone: z.string(),
});
export const activityInput = activitySchema
  .omit({ id: true, luma: true, placeId: true })
  .extend({ id: z.uuid().optional() })
  .superRefine((v, ctx) => {
    if (!v.nodeIds.includes(v.ownerNodeId))
      ctx.addIssue({ code: "custom", message: "Include the owner node", path: ["nodeIds"] });
    if (v.kind === "event" && (!v.startsAt || !v.endsAt || v.endsAt < v.startsAt || !v.venue))
      ctx.addIssue({
        code: "custom",
        message: "Events need a venue and valid start/end times",
        path: ["startsAt"],
      });
    if (v.kind === "social" && (v.nodeIds.length !== 1 || v.status === "cancelled"))
      ctx.addIssue({
        code: "custom",
        message: "Social Updates belong to one node and cannot be cancelled",
        path: ["kind"],
      });
  });
export const discoveryNodeSchema = profileSchema.safeExtend({
  placeId: z.uuid().nullable(),
  placeSlug: z.string().nullable(),
  joinable: z.boolean(),
  featured: z.string().nullable(),
  active: z.boolean(),
  activityReason: z.string(),
  upcoming: z.boolean(),
  events: z.array(publicActivitySchema),
  updates: z.array(publicActivitySchema),
  name: z.string(),
  slug: z.string(),
  parentId: z.string().nullable(),
  kind: z.string().nullable(),
});
export const reportSchema = z.object({
  id: z.uuid(),
  targetId: z.uuid(),
  kind: z.enum(["profile", "activity"]),
  reason: z.string(),
  note: z.string(),
  resolved: z.boolean(),
  createdAt: z.string(),
});
export const reportPageInput = z.object({
  cursor: z
    .string()
    .regex(/^\d{1,9}$/)
    .optional(),
  limit: z.number().int().min(1).max(100).default(20),
});
export type ReportPage = z.infer<typeof reportPageInput>;
export const reportGroupSchema = z.object({
  targetId: reportSchema.shape.targetId,
  kind: reportSchema.shape.kind,
  count: z.number().int().positive(),
  reports: z.array(reportSchema),
});
export const featureInput = z.object({
  nodeId: z.uuid(),
  label: z.string().trim().min(1).max(80),
  expiresAt: z.iso.datetime(),
});
export const reportInput = z.object({
  targetId: z.uuid(),
  kind: z.enum(["profile", "activity"]),
  reason: z.string().trim().min(5).max(1000),
  token: z.uuid(),
});
export const measurementInput = z
  .object({
    visitId: z.uuid(),
    nodeId: z.uuid().nullable(),
    campaign: z
      .string()
      .max(80)
      .regex(/^[a-zA-Z0-9_-]*$/),
    kind: z.enum(["visit", "open", "event", "channel", "share"]),
    target: z.string().max(2000).default(""),
    consent: z.boolean(),
  })
  .superRefine((value, ctx) => {
    if (value.kind === "event" && !z.uuid().safeParse(value.target).success)
      ctx.addIssue({
        code: "custom",
        path: ["target"],
        message: "Event target must be an activity ID",
      });
  });
export type DiscoveryMeasurement = z.infer<typeof measurementInput>;
export const discoveryContract = {
  listDiscoveryLumaCalendars: oc
    .input(z.object({ nodeId: z.uuid() }))
    .output(
      z.object({
        calendars: z.array(z.object({ id: z.string(), name: z.string(), url: webUrl })),
        unavailableCount: z.number(),
        connection: z
          .object({ calendarId: z.string(), calendarName: z.string(), webhookPath: z.string() })
          .nullable(),
      }),
    )
    .errors({ UNAUTHORIZED, FORBIDDEN, NOT_FOUND, BAD_REQUEST }),
  disconnectDiscoveryLuma: oc
    .input(z.object({ nodeId: z.uuid() }))
    .output(z.object({ disconnected: z.boolean() }))
    .errors({ UNAUTHORIZED, FORBIDDEN, NOT_FOUND, BAD_REQUEST }),
  receiveLumaWebhook: oc
    .route({ method: "POST", path: "/webhooks/luma" })
    .input(z.unknown())
    .output(z.object({ result: z.enum(["associated", "unmatched", "removed", "ignored"]) }))
    .errors({ UNAUTHORIZED, NOT_FOUND, BAD_REQUEST }),
  receiveLumaCalendarWebhook: oc
    .route({ method: "POST", path: "/webhooks/luma/{calendarId}" })
    .input(z.object({ calendarId: z.string().min(1).max(200) }).loose())
    .output(z.object({ result: z.enum(["associated", "unmatched", "removed", "ignored"]) }))
    .errors({ UNAUTHORIZED, NOT_FOUND, BAD_REQUEST }),
  listDiscoveryLumaTriage: oc
    .output(z.object({ events: z.array(lumaTriageEventSchema) }))
    .errors({ UNAUTHORIZED, FORBIDDEN }),
  associateDiscoveryLumaEvent: oc
    .input(z.object({ activityId: z.uuid(), placeId: z.uuid() }))
    .output(publicActivitySchema)
    .errors({ UNAUTHORIZED, FORBIDDEN, NOT_FOUND, BAD_REQUEST }),
  backfillDiscoveryLumaPlaceEvents: oc
    .output(
      z.object({
        imported: z.number(),
        updated: z.number(),
        unmatched: z.number(),
        skipped: z.number(),
      }),
    )
    .errors({ UNAUTHORIZED, FORBIDDEN, BAD_REQUEST }),
  importDiscoveryLuma: oc
    .input(z.object({ nodeId: z.uuid(), calendarId: z.string().min(1).max(200) }))
    .output(
      z.object({
        imported: z.number(),
        updated: z.number(),
        withdrawn: z.number(),
        skipped: z.number(),
      }),
    )
    .errors({ UNAUTHORIZED, FORBIDDEN, NOT_FOUND, BAD_REQUEST }),
  trackDiscovery: oc
    .input(measurementInput)
    .output(z.object({ accepted: z.boolean() }))
    .errors({ BAD_REQUEST }),
  getDiscoveryMetrics: oc
    .output(
      z.object({
        visits: z.number(),
        activatedVisits: z.number(),
        rows: z.array(
          z.object({
            nodeId: z.string().nullable(),
            campaign: z.string(),
            kind: z.string(),
            count: z.number(),
          }),
        ),
      }),
    )
    .errors({ UNAUTHORIZED, FORBIDDEN }),
  getDiscoveryEventStats: oc
    .output(
      z.array(
        z.object({
          nodeId: z.string(),
          upcoming: z.number().int().nonnegative(),
          past: z.number().int().nonnegative(),
          lastActivityAt: z.string().nullable(),
        }),
      ),
    )
    .errors({ UNAUTHORIZED, FORBIDDEN }),
  getDiscoveryStudio: oc
    .output(
      z.object({
        isAdmin: z.boolean(),
        nodes: z.array(discoveryNodeSchema),
        openReports: z.number().int().nonnegative(),
        curators: z.array(z.string()),
      }),
    )
    .errors({ UNAUTHORIZED, FORBIDDEN }),
  setDiscoveryCurator: oc
    .input(z.object({ userId: z.string().trim().min(1).max(200), enabled: z.boolean() }))
    .output(z.object({ success: z.boolean() }))
    .errors({ UNAUTHORIZED, FORBIDDEN }),
  featureDiscoveryNode: oc
    .input(featureInput)
    .output(z.object({ success: z.boolean() }))
    .errors({ UNAUTHORIZED, FORBIDDEN, NOT_FOUND, BAD_REQUEST }),
  reportDiscoveryContent: oc
    .input(reportInput)
    .output(z.object({ success: z.boolean() }))
    .errors({ NOT_FOUND, BAD_REQUEST, TOO_MANY_REQUESTS: {} }),
  listDiscoveryReportQueue: oc
    .input(reportPageInput)
    .output(z.object({ groups: z.array(reportGroupSchema), nextCursor: z.string().nullable() }))
    .errors({ UNAUTHORIZED, FORBIDDEN }),
  listDiscoveryReports: oc
    .input(reportPageInput.extend({ resolved: z.boolean(), targetId: z.uuid().optional() }))
    .output(z.object({ reports: z.array(reportSchema), nextCursor: z.string().nullable() }))
    .errors({ UNAUTHORIZED, FORBIDDEN }),
  moderateDiscoveryReport: oc
    .input(
      z.object({
        reportId: z.uuid(),
        action: z.enum(["dismiss", "unpublish"]),
        note: z.string().trim().min(1).max(1000),
      }),
    )
    .output(z.object({ success: z.boolean() }))
    .errors({ UNAUTHORIZED, FORBIDDEN, NOT_FOUND }),
  getDiscoveryHistory: oc
    .input(z.object({ nodeId: z.uuid() }))
    .output(
      z.array(
        z.object({
          id: z.uuid(),
          targetId: z.string(),
          actorId: z.string(),
          action: z.string(),
          recordedAt: z.string(),
        }),
      ),
    )
    .errors({ UNAUTHORIZED, FORBIDDEN, NOT_FOUND }),
  saveDiscoveryActivity: oc
    .input(activityInput)
    .output(activitySchema)
    .errors({ UNAUTHORIZED, FORBIDDEN, NOT_FOUND, BAD_REQUEST }),
  listDiscoveryActivities: oc
    .input(z.object({ nodeId: z.uuid() }))
    .output(z.array(nodeActivitySchema))
    .errors({ UNAUTHORIZED, FORBIDDEN, NOT_FOUND }),
  getEventReport: oc
    .input(z.object({ activityId: z.uuid() }))
    .output(
      z.object({
        report: storedEventReportSchema.nullable(),
        canEdit: z.boolean(),
        canReview: z.boolean(),
      }),
    )
    .errors({ UNAUTHORIZED, FORBIDDEN, NOT_FOUND }),
  saveEventReport: oc
    .input(z.object({ activityId: z.uuid(), report: eventReportSchema }))
    .output(storedEventReportSchema)
    .errors({ UNAUTHORIZED, FORBIDDEN, NOT_FOUND, BAD_REQUEST }),
  listEventReportStatuses: oc
    .input(z.object({ nodeId: z.uuid() }))
    .output(
      z.array(
        z.object({
          activityId: z.uuid(),
          submittedAt: z.iso.datetime(),
          source: z.enum(EVENT_REPORT_SOURCES),
          reviewedAt: z.iso.datetime().nullable(),
        }),
      ),
    )
    .errors({ UNAUTHORIZED, FORBIDDEN, NOT_FOUND }),
  getMonthlyReport: oc
    .input(z.object({ nodeId: z.uuid(), month: reportMonthSchema }))
    .output(
      z.object({
        report: storedMonthlyReportSchema.nullable(),
        organizationId: z.string().nullable(),
        canEdit: z.boolean(),
        canReview: z.boolean(),
        open: z.boolean(),
        closesAt: z.iso.datetime(),
        stats: monthlyReportStatsSchema.nullable(),
        checkInsSyncedAt: z.iso.datetime().nullable(),
      }),
    )
    .errors({ UNAUTHORIZED, FORBIDDEN, NOT_FOUND, BAD_REQUEST }),
  saveMonthlyReport: oc
    .input(
      z.object({
        nodeId: z.uuid(),
        month: reportMonthSchema,
        notes: z.string().trim().min(1).max(MONTHLY_REPORT_NOTES_MAX),
      }),
    )
    .output(storedMonthlyReportSchema)
    .errors({ UNAUTHORIZED, FORBIDDEN, NOT_FOUND, BAD_REQUEST }),
  listMonthlyReportStatuses: oc
    .input(z.object({ nodeId: z.uuid() }))
    .output(
      z.object({
        firstMonth: reportMonthSchema,
        statuses: z.array(
          z.object({
            month: reportMonthSchema,
            submittedAt: z.iso.datetime(),
            updatedAt: z.iso.datetime(),
            reviewedAt: z.iso.datetime().nullable(),
          }),
        ),
      }),
    )
    .errors({ UNAUTHORIZED, FORBIDDEN, NOT_FOUND }),
  getDiscoveryActivity: oc
    .input(z.object({ id: z.uuid() }))
    .output(publicActivitySchema.nullable()),
  listDiscovery: oc
    .input(
      z.object({
        query: z.string().max(120).optional(),
        region: z.string().max(120).optional(),
        active: z.boolean().optional(),
        upcoming: z.boolean().optional(),
      }),
    )
    .output(z.array(discoveryNodeSchema)),
  getDiscoveryNode: oc.input(z.object({ nodeId: z.uuid() })).output(discoveryNodeSchema.nullable()),
  getCommunityBuilders: oc
    .input(z.object({ nodeId: z.uuid() }))
    .output(communityBuildersSchema.nullable()),
  getDiscoveryProfile: oc
    .input(z.object({ nodeId: z.uuid() }))
    .output(profileSchema.nullable())
    .errors({ UNAUTHORIZED, FORBIDDEN, NOT_FOUND }),
  saveDiscoveryProfile: oc
    .input(profileSchema)
    .output(profileSchema)
    .errors({ UNAUTHORIZED, FORBIDDEN, NOT_FOUND, BAD_REQUEST }),
};
