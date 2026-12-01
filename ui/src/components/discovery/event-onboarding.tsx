import { DotsThreeIcon, QrCodeIcon, UsersThreeIcon } from "@phosphor-icons/react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Link, useLocation, useNavigate } from "@tanstack/react-router";
import { useState } from "react";
import { toast } from "sonner";
import { type ApiClient, useApiClient } from "@/app";
import { ConfirmDialog } from "@/components/confirm-dialog";
import { EmptyState } from "@/components/empty-state";
import { SectionHeader } from "@/components/layout/section-header";
import { LocalDate } from "@/components/local-date";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { Field, FieldLabel } from "@/components/ui/field";
import { Input } from "@/components/ui/input";
import {
  Item,
  ItemActions,
  ItemContent,
  ItemDescription,
  ItemGroup,
  ItemMedia,
  ItemTitle,
} from "@/components/ui/item";
import { Skeleton } from "@/components/ui/skeleton";
import { useClientValue } from "@/hooks";
import type { AppTranslator } from "@/i18n/catalogs";
import { appErrorMessage, isConflictError } from "@/i18n/error-message";
import { useAppLocale, useAppTranslation } from "@/i18n/runtime";
import { formatRemaining, onboardingCodeState } from "@/lib/onboarding-codes";

export type DiscoveryActivity = Awaited<ReturnType<ApiClient["listDiscoveryActivities"]>>[number];
type OnboardingCode = Awaited<ReturnType<ApiClient["auth"]["listOnboardingCodes"]>>[number];

export function upcomingEvents(activities: readonly DiscoveryActivity[], now: number) {
  return activities
    .filter((activity) => activity.kind === "event" && activity.status !== "cancelled")
    .filter((activity) => {
      const boundary = activity.endsAt ?? activity.startsAt;
      return !boundary || Date.parse(boundary) >= now;
    })
    .sort(
      (a, b) =>
        (a.startsAt ? Date.parse(a.startsAt) : Number.POSITIVE_INFINITY) -
        (b.startsAt ? Date.parse(b.startsAt) : Number.POSITIVE_INFINITY),
    );
}

export function parseMaxJoins(value: string): number | undefined {
  const parsed = Number.parseInt(value, 10);
  return Number.isInteger(parsed) && parsed > 0 ? Math.min(parsed, 500) : undefined;
}

function stationErrorMessage(error: unknown, translate: AppTranslator) {
  return isConflictError(error)
    ? translate("station.communityPaused")
    : appErrorMessage(error, translate, "station.startError");
}

function useStationMutation<Variables>(
  organizationId: string | null | undefined,
  mutationFn: (variables: Variables) => Promise<{ id: string }>,
) {
  const translate = useAppTranslation();
  const navigate = useNavigate();
  const location = useLocation();
  return useMutation({
    mutationFn,
    onSuccess: (code) =>
      navigate({
        to: "/onboarding/station/$codeId",
        params: { codeId: code.id },
        search: { org: organizationId ?? undefined, from: location.href },
      }),
    onError: (error: Error) => toast.error(stationErrorMessage(error, translate)),
  });
}

export function useStartOnboarding(organizationId?: string | null) {
  const api = useApiClient();
  return useStationMutation(
    organizationId,
    ({ eventId, maxUses }: { eventId: string; maxUses?: number }) =>
      api.createEventOnboardingCode({ eventId, ...(maxUses ? { maxUses } : {}) }),
  );
}

export function useOpenEventStation(organizationId?: string | null) {
  const api = useApiClient();
  return useStationMutation(organizationId, async ({ eventId }: { eventId: string }) => {
    const codes = await api.auth.listOnboardingCodes({
      eventId,
      ...(organizationId ? { organizationId } : {}),
    });
    const live = codes.find((code) => onboardingCodeState(code) === "active");
    return live ?? api.createEventOnboardingCode({ eventId });
  });
}

export function OpenEventStationButton({
  event,
  organizationId,
}: {
  event: DiscoveryActivity;
  organizationId?: string | null;
}) {
  const translate = useAppTranslation();
  const open = useOpenEventStation(organizationId);
  return (
    <Button
      size="sm"
      variant="outline"
      data-testid={`dashboard-node.open-station-${event.id}`}
      aria-label={translate("station.onboardingNamed", { event: event.title ?? "" })}
      disabled={open.isPending}
      onClick={() => open.mutate({ eventId: event.id })}
    >
      <QrCodeIcon />
      <span className="hidden sm:inline">{translate("org.openStation")}</span>
    </Button>
  );
}

export function EventDate({ value, timeZone }: { value: string | null; timeZone?: string }) {
  const { locale } = useAppLocale();
  const translate = useAppTranslation();
  const label = useClientValue(() => {
    if (!value) return "";
    const date = new Date(value);
    const month = new Intl.DateTimeFormat(locale, { month: "short", timeZone }).format(date);
    const day = new Intl.DateTimeFormat(locale, { day: "numeric", timeZone }).format(date);
    return `${month}|${day}`;
  }, "");
  const [month, day] = label ? label.split("|") : [];
  return (
    <div className="flex size-12 shrink-0 flex-col items-center justify-center rounded-xl bg-muted">
      {label ? (
        <>
          <span className="text-xs font-medium text-muted-foreground">{month}</span>
          <span className="text-lg font-semibold leading-none tabular-nums">{day}</span>
        </>
      ) : (
        <span className="text-xs text-muted-foreground">
          {value ? "" : translate("events.tba")}
        </span>
      )}
    </div>
  );
}

function StationRow({
  code,
  organizationId,
  primary,
  canOpen,
  onRevoke,
}: {
  code: OnboardingCode;
  organizationId: string;
  primary: boolean;
  canOpen: boolean;
  onRevoke: () => void;
}) {
  const translate = useAppTranslation();
  const { locale } = useAppLocale();
  const location = useLocation();
  const [open, setOpen] = useState(false);
  return (
    <Item
      variant="outline"
      className="flex-wrap"
      data-testid={`community-onboarding.station-${code.id}`}
    >
      <ItemMedia variant="icon">
        <QrCodeIcon />
      </ItemMedia>
      <ItemContent>
        <ItemTitle>{code.eventName}</ItemTitle>
        <ItemDescription>
          {code.expiresAt
            ? translate("station.joinedCount", {
                used: code.usedCount,
                max: code.maxUses,
                time: formatRemaining(code.expiresAt, Date.now(), translate, locale),
              })
            : translate("station.joinedCountNoExpiry", {
                used: code.usedCount,
                max: code.maxUses,
              })}
        </ItemDescription>
      </ItemContent>
      <ItemActions>
        {canOpen && (
          <Button
            size="sm"
            variant={primary ? "default" : "outline"}
            nativeButton={false}
            render={
              <Link
                to="/onboarding/station/$codeId"
                params={{ codeId: code.id }}
                search={{ org: organizationId, from: location.href }}
              />
            }
            data-testid={`community-onboarding.open-station-${code.id}`}
          >
            {translate("org.openStation")}
          </Button>
        )}
        <DropdownMenu>
          <DropdownMenuTrigger
            render={
              <Button
                variant="ghost"
                size="icon-sm"
                aria-label={translate("common.moreNamed", { name: code.eventName ?? "" })}
              />
            }
          >
            <DotsThreeIcon />
          </DropdownMenuTrigger>
          <DropdownMenuContent align="end">
            <DropdownMenuItem onClick={() => setOpen((value) => !value)}>
              {open ? translate("checkIn.hide") : translate("checkIn.seeWho")}
            </DropdownMenuItem>
            <DropdownMenuItem variant="destructive" onClick={onRevoke}>
              {translate("station.close")}
            </DropdownMenuItem>
          </DropdownMenuContent>
        </DropdownMenu>
      </ItemActions>
      {open && (
        <div className="basis-full pt-2">
          <WhoJoined codeId={code.id} organizationId={organizationId} />
        </div>
      )}
    </Item>
  );
}

function WhoJoined({ codeId, organizationId }: { codeId: string; organizationId: string }) {
  const translate = useAppTranslation();
  const api = useApiClient();
  const status = useQuery({
    queryKey: ["onboarding-attendees", codeId],
    queryFn: () => api.auth.getOnboardingStatus({ codeId, organizationId }),
    retry: false,
  });
  if (status.isPending) return <Skeleton className="h-10 w-full" />;
  if (status.isError) {
    return (
      <p role="alert" className="text-sm text-muted-foreground">
        {appErrorMessage(status.error, translate)}
      </p>
    );
  }
  if (status.data.joined.length === 0) {
    return <p className="text-sm text-muted-foreground">{translate("checkIn.nobody")}</p>;
  }
  return (
    <ul className="flex flex-col gap-2" data-testid={`check-in-attendees-${codeId}`}>
      {status.data.joined.map((entry) => (
        <li key={entry.userId} className="flex min-w-0 items-center justify-between gap-4 text-sm">
          <span className="min-w-0 truncate text-foreground">
            {entry.userName ?? translate("org.newMember")}
            {entry.accountId ? (
              <span className="text-muted-foreground"> · {entry.accountId}</span>
            ) : null}
          </span>
          <span className="shrink-0 text-muted-foreground">
            <LocalDate value={entry.createdAt} format="datetime" />
          </span>
        </li>
      ))}
    </ul>
  );
}

function PastCheckInRow({
  code,
  organizationId,
}: {
  code: OnboardingCode;
  organizationId: string;
}) {
  const translate = useAppTranslation();
  const [open, setOpen] = useState(false);
  return (
    <Item variant="outline" className="flex-wrap" data-testid={`check-in-past-${code.id}`}>
      <ItemMedia variant="icon">
        <UsersThreeIcon />
      </ItemMedia>
      <ItemContent>
        <ItemTitle>{code.eventName}</ItemTitle>
        <ItemDescription>
          {translate("checkIn.joined", { count: code.usedCount })} ·{" "}
          <LocalDate value={code.createdAt} format="date" />
        </ItemDescription>
      </ItemContent>
      <ItemActions>
        <Button
          size="sm"
          variant="outline"
          aria-expanded={open}
          onClick={() => setOpen((value) => !value)}
          data-testid={`check-in-toggle-${code.id}`}
        >
          {open ? translate("checkIn.hide") : translate("checkIn.seeWho")}
        </Button>
      </ItemActions>
      {open && (
        <div className="basis-full pt-2">
          <WhoJoined codeId={code.id} organizationId={organizationId} />
        </div>
      )}
    </Item>
  );
}

export function EventOnboardingPanel({
  nodeId,
  organizationId,
  stationsOpen = true,
}: {
  nodeId: string;
  organizationId: string | null;
  stationsOpen?: boolean;
}) {
  const translate = useAppTranslation();
  const api = useApiClient();
  const queryClient = useQueryClient();
  const [maxJoins, setMaxJoins] = useState("");
  const [revoking, setRevoking] = useState<OnboardingCode | null>(null);
  const [now] = useState(() => Date.now());
  const start = useStartOnboarding(organizationId);
  const activities = useQuery({
    queryKey: ["discovery-activities", nodeId],
    queryFn: () => api.listDiscoveryActivities({ nodeId }),
    retry: false,
  });
  const codesKey = ["community-onboarding-codes", organizationId] as const;
  const codes = useQuery({
    queryKey: codesKey,
    queryFn: () => api.auth.listOnboardingCodes({ organizationId: organizationId ?? "" }),
    enabled: !!organizationId,
    retry: false,
    refetchInterval: 10_000,
  });
  const revoke = useMutation({
    mutationFn: (codeId: string) =>
      api.auth.revokeOnboardingCode({ codeId, organizationId: organizationId ?? "" }),
    onSuccess: () => {
      toast.success(translate("station.closed"));
      setRevoking(null);
      return queryClient.invalidateQueries({ queryKey: codesKey });
    },
    onError: (error: Error) => toast.error(appErrorMessage(error, translate)),
  });

  const events = upcomingEvents(
    (activities.data ?? []).filter((activity) => activity.ownerNodeId),
    now,
  );
  const nodeEventIds = new Set((activities.data ?? []).map((activity) => activity.id));
  const nodeCodes = (codes.data ?? []).filter(
    (code) => !code.eventId || nodeEventIds.has(code.eventId),
  );
  const live = nodeCodes.filter((code) => onboardingCodeState(code) === "active");
  const past = nodeCodes.filter(
    (code) => onboardingCodeState(code) !== "active" && code.usedCount > 0,
  );

  return (
    <div className="flex flex-col gap-12">
      {live.length > 0 && (
        <section className="flex flex-col gap-4">
          <SectionHeader title={translate("station.live")} />
          <ItemGroup>
            {live.map((code, index) => (
              <StationRow
                key={code.id}
                code={code}
                organizationId={organizationId ?? ""}
                primary={index === 0}
                canOpen={stationsOpen}
                onRevoke={() => setRevoking(code)}
              />
            ))}
          </ItemGroup>
        </section>
      )}

      <section className="flex flex-col gap-4">
        <SectionHeader
          title={translate("community.upcoming")}
          description={translate("station.description")}
          action={
            stationsOpen && events.length > 0 ? (
              <Field orientation="horizontal" className="w-auto">
                <FieldLabel htmlFor="discovery-onboarding-max-joins">
                  {translate("station.maxJoins")}
                </FieldLabel>
                <Input
                  id="discovery-onboarding-max-joins"
                  data-testid="discovery-onboarding-max-joins"
                  className="w-20"
                  inputMode="numeric"
                  placeholder="300"
                  value={maxJoins}
                  onChange={(event) => setMaxJoins(event.target.value)}
                />
              </Field>
            ) : null
          }
        />
        {!stationsOpen ? (
          <p className="text-sm text-muted-foreground" data-testid="discovery-stations-paused">
            {translate("station.communityPaused")}
          </p>
        ) : activities.isPending ? (
          <Skeleton className="h-20 w-full" />
        ) : activities.isError ? (
          <p role="alert" className="text-sm text-muted-foreground">
            {translate("station.eventLoadError")}
          </p>
        ) : events.length === 0 ? (
          <EmptyState
            icon={QrCodeIcon}
            title={translate("station.noEvents")}
            description={translate("station.addEventHint")}
            action={
              <Button
                nativeButton={false}
                render={
                  <Link
                    to="/nodes/$nodeId/content"
                    params={{ nodeId }}
                    search={{ tab: "events" }}
                  />
                }
              >
                {translate("station.addEvent")}
              </Button>
            }
          />
        ) : (
          <ItemGroup>
            {events.map((event, index) => (
              <Item key={event.id} variant="outline">
                <ItemMedia>
                  <EventDate value={event.startsAt} />
                </ItemMedia>
                <ItemContent>
                  <ItemTitle className="flex-wrap">
                    <span className="min-w-0 truncate">{event.title}</span>
                    {event.status === "draft" && (
                      <Badge variant="secondary">{translate("events.draft")}</Badge>
                    )}
                  </ItemTitle>
                  <ItemDescription>
                    {event.startsAt ? <LocalDate value={event.startsAt} format="datetime" /> : null}
                    {event.venue ? ` · ${event.venue}` : ""}
                  </ItemDescription>
                </ItemContent>
                <ItemActions>
                  <Button
                    size="sm"
                    variant={index === 0 && live.length === 0 ? "default" : "outline"}
                    data-testid={`discovery-start-onboarding-${event.id}`}
                    disabled={start.isPending}
                    onClick={() =>
                      start.mutate({ eventId: event.id, maxUses: parseMaxJoins(maxJoins) })
                    }
                  >
                    <QrCodeIcon />
                    {translate("events.startOnboarding")}
                  </Button>
                </ItemActions>
              </Item>
            ))}
          </ItemGroup>
        )}
        {start.isError && (
          <p
            role="alert"
            className="text-sm text-destructive"
            data-testid="discovery-start-onboarding-error"
          >
            {stationErrorMessage(start.error, translate)}
          </p>
        )}
      </section>

      {past.length > 0 && (
        <section className="flex flex-col gap-4">
          <SectionHeader
            title={translate("checkIn.pastTitle")}
            description={translate("checkIn.pastHint")}
          />
          <ItemGroup>
            {past.map((code) => (
              <PastCheckInRow key={code.id} code={code} organizationId={organizationId ?? ""} />
            ))}
          </ItemGroup>
        </section>
      )}

      <ConfirmDialog
        open={!!revoking}
        onOpenChange={(open) => {
          if (!open) setRevoking(null);
        }}
        title={translate("station.closeTitle")}
        description={translate("station.closeDescription")}
        confirmLabel={translate("station.closeAction")}
        cancelLabel={translate("station.keepOpen")}
        variant="destructive"
        isPending={revoke.isPending}
        onConfirm={() => {
          if (revoking) revoke.mutate(revoking.id);
        }}
      />
    </div>
  );
}
