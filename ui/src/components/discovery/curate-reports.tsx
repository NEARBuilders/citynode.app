import { ArrowUpRightIcon, ShieldCheckIcon } from "@phosphor-icons/react";
import { useInfiniteQuery } from "@tanstack/react-query";
import { Link } from "@tanstack/react-router";
import { useState } from "react";
import { type ApiClient, useApiClient } from "@/app";
import { EmptyState } from "@/components/empty-state";
import { SectionHeader } from "@/components/layout/section-header";
import { LocalDate } from "@/components/local-date";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Field, FieldLabel, FieldLegend, FieldSet } from "@/components/ui/field";
import {
  Item,
  ItemActions,
  ItemContent,
  ItemDescription,
  ItemGroup,
  ItemTitle,
} from "@/components/ui/item";
import { RadioGroup, RadioGroupItem } from "@/components/ui/radio-group";
import { Skeleton } from "@/components/ui/skeleton";
import { Textarea } from "@/components/ui/textarea";
import { useAppTranslation } from "@/i18n/runtime";
import {
  reportListQueryOptions,
  reportQueueQueryOptions,
  uniqueBy,
} from "@/lib/queries/discovery-reports";
import { DiscoveryAction } from "./discovery-action";

type Studio = Awaited<ReturnType<ApiClient["getDiscoveryStudio"]>>;
type ReportGroup = Awaited<ReturnType<ApiClient["listDiscoveryReportQueue"]>>["groups"][number];
type Report = ReportGroup["reports"][number];

function targetLink(target: Pick<Report, "kind" | "targetId">) {
  return target.kind === "profile" ? (
    <Link to="/explore" search={{ node: target.targetId }} target="_blank" />
  ) : (
    <Link to="/activity/$activityId" params={{ activityId: target.targetId }} target="_blank" />
  );
}

function LoadFailed({ onRetry }: { onRetry: () => void }) {
  const translate = useAppTranslation();
  return (
    <div role="alert" className="flex flex-wrap items-center gap-2 text-sm text-destructive">
      <span>{translate("reports.queueLoadFailed")}</span>
      <Button variant="outline" size="sm" onClick={onRetry}>
        {translate("common.retry")}
      </Button>
    </div>
  );
}

function MoreButton({
  label,
  loading,
  onClick,
  testId,
}: {
  label: string;
  loading: boolean;
  onClick: () => void;
  testId: string;
}) {
  const translate = useAppTranslation();
  return (
    <Button
      variant="outline"
      size="sm"
      className="self-start"
      disabled={loading}
      onClick={onClick}
      data-testid={testId}
    >
      {loading ? translate("common.loadingEllipsis") : label}
    </Button>
  );
}

function OpenReportGroup({
  group,
  name,
  primary,
  onResolve,
}: {
  group: ReportGroup;
  name: string;
  primary: boolean;
  onResolve: (report: Report) => void;
}) {
  const translate = useAppTranslation();
  const api = useApiClient();
  const [expanded, setExpanded] = useState(false);
  const all = useInfiniteQuery({
    ...reportListQueryOptions(api, { resolved: false, targetId: group.targetId }),
    enabled: expanded,
  });
  const reports =
    expanded && all.data
      ? uniqueBy(
          all.data.pages.flatMap((page) => page.reports),
          (report) => report.id,
        )
      : group.reports;
  return (
    <div className="flex flex-col gap-2" data-testid={`curate-report-group-${group.targetId}`}>
      <div className="flex flex-wrap items-center gap-2">
        <h3 className="min-w-0 truncate font-medium">{name}</h3>
        <Badge variant="outline">
          {group.kind === "profile" ? translate("reports.community") : translate("reports.event")}
        </Badge>
        <Badge variant="warning">{translate("reports.count", { count: group.count })}</Badge>
        <Button
          size="sm"
          variant="ghost"
          className="ml-auto"
          nativeButton={false}
          render={targetLink(group)}
        >
          {translate("common.view")}
          <ArrowUpRightIcon />
        </Button>
      </div>
      <ItemGroup>
        {reports.map((report, index) => (
          <Item key={report.id} variant="outline" data-testid={`curate-report-${report.id}`}>
            <ItemContent>
              <ItemDescription>
                “{report.reason}” · <LocalDate value={report.createdAt} format="relative" />
              </ItemDescription>
            </ItemContent>
            <ItemActions>
              <Button
                size="sm"
                variant={primary && index === 0 ? "default" : "outline"}
                data-testid={`discovery-report-open-${report.id}`}
                onClick={() => onResolve(report)}
              >
                {translate("reports.resolve")}
              </Button>
            </ItemActions>
          </Item>
        ))}
      </ItemGroup>
      {!expanded && group.count > group.reports.length && (
        <MoreButton
          label={translate("reports.showAll", { count: group.count })}
          loading={false}
          onClick={() => setExpanded(true)}
          testId={`curate-report-show-all-${group.targetId}`}
        />
      )}
      {expanded && all.isError && (
        <LoadFailed
          onRetry={() => void (all.isFetchNextPageError ? all.fetchNextPage() : all.refetch())}
        />
      )}
      {expanded && (all.isPending || all.hasNextPage) && (
        <MoreButton
          label={translate("common.loadMore")}
          loading={all.isPending || all.isFetchingNextPage}
          onClick={() => void all.fetchNextPage()}
          testId={`curate-report-load-more-${group.targetId}`}
        />
      )}
    </div>
  );
}

export function CurateReports({ studio }: { studio: Studio }) {
  const translate = useAppTranslation();
  const api = useApiClient();
  const [resolving, setResolving] = useState<Report | null>(null);
  const [action, setAction] = useState<"dismiss" | "unpublish">("dismiss");
  const queue = useInfiniteQuery(reportQueueQueryOptions(api));
  const history = useInfiniteQuery(reportListQueryOptions(api, { resolved: true }));
  const groups = uniqueBy(
    queue.data?.pages.flatMap((page) => page.groups) ?? [],
    (group) => `${group.kind}:${group.targetId}`,
  );
  const resolved = uniqueBy(
    history.data?.pages.flatMap((page) => page.reports) ?? [],
    (report) => report.id,
  );
  const targetName = (target: Pick<Report, "kind" | "targetId">) => {
    if (target.kind === "profile")
      return (
        studio.nodes.find((node) => node.nodeId === target.targetId)?.name ??
        translate("community.fallbackName")
      );
    for (const node of studio.nodes) {
      const match = [...node.events, ...node.updates].find((item) => item.id === target.targetId);
      if (match) return match.title;
    }
    return translate("reports.eventOrPost");
  };

  return (
    <div className="flex flex-col gap-12">
      <section className="flex flex-col gap-4">
        <SectionHeader title={translate("reports.open")} />
        {queue.isPending ? (
          <Skeleton className="h-16 w-full" />
        ) : queue.data && groups.length === 0 ? (
          <EmptyState
            icon={ShieldCheckIcon}
            title={translate("reports.caughtUp")}
            description={translate("reports.emptyHint")}
          />
        ) : (
          <div className="flex flex-col gap-8" data-testid="curate-reports-open">
            {groups.map((group, index) => (
              <OpenReportGroup
                key={`${group.kind}:${group.targetId}`}
                group={group}
                name={targetName(group)}
                primary={index === 0}
                onResolve={(report) => {
                  setAction("dismiss");
                  setResolving(report);
                }}
              />
            ))}
          </div>
        )}
        {queue.isError && (
          <LoadFailed
            onRetry={() =>
              void (queue.isFetchNextPageError ? queue.fetchNextPage() : queue.refetch())
            }
          />
        )}
        {queue.hasNextPage && (
          <MoreButton
            label={translate("common.loadMore")}
            loading={queue.isFetchingNextPage}
            onClick={() => void queue.fetchNextPage()}
            testId="curate-reports-load-more"
          />
        )}
      </section>

      {(resolved.length > 0 || history.isError) && (
        <section className="flex flex-col gap-4">
          <SectionHeader title={translate("reports.resolved")} />
          <ItemGroup data-testid="curate-reports-resolved">
            {resolved.map((report) => (
              <Item key={report.id} variant="muted" size="sm">
                <ItemContent>
                  <ItemTitle>{targetName(report)}</ItemTitle>
                  <ItemDescription>{report.note || report.reason}</ItemDescription>
                </ItemContent>
                <ItemActions>
                  <span className="text-sm text-muted-foreground">
                    <LocalDate value={report.createdAt} />
                  </span>
                </ItemActions>
              </Item>
            ))}
          </ItemGroup>
          {history.isError && (
            <LoadFailed
              onRetry={() =>
                void (history.isFetchNextPageError ? history.fetchNextPage() : history.refetch())
              }
            />
          )}
          {history.hasNextPage && (
            <MoreButton
              label={translate("common.loadMore")}
              loading={history.isFetchingNextPage}
              onClick={() => void history.fetchNextPage()}
              testId="curate-reports-resolved-load-more"
            />
          )}
        </section>
      )}

      <Dialog
        open={!!resolving}
        onOpenChange={(next) => {
          if (!next) setResolving(null);
        }}
      >
        <DialogContent>
          <DialogHeader>
            <DialogTitle>{translate("reports.resolveTitle")}</DialogTitle>
            <DialogDescription>
              {resolving ? `“${resolving.reason}”` : translate("reports.resolveDescription")}
            </DialogDescription>
          </DialogHeader>
          {resolving && (
            <DiscoveryAction
              testId={`discovery-resolve-report-${resolving.id}`}
              label={
                action === "unpublish"
                  ? translate("reports.hideResolve")
                  : translate("reports.keepResolve")
              }
              variant={action === "unpublish" ? "destructive" : "default"}
              successMessage={translate("community.reportResolved")}
              onDone={() => setResolving(null)}
              run={(data) =>
                api.moderateDiscoveryReport({
                  reportId: resolving.id,
                  action,
                  note: typeof data.get("note") === "string" ? (data.get("note") as string) : "",
                })
              }
            >
              <FieldSet>
                <FieldLegend variant="label">{translate("reports.actionQuestion")}</FieldLegend>
                <RadioGroup
                  value={action}
                  onValueChange={(value) =>
                    setAction(value === "unpublish" ? "unpublish" : "dismiss")
                  }
                >
                  <Field orientation="horizontal">
                    <RadioGroupItem id="report-action-dismiss" value="dismiss" />
                    <FieldLabel htmlFor="report-action-dismiss">
                      {translate("reports.keep")}
                    </FieldLabel>
                  </Field>
                  <Field orientation="horizontal">
                    <RadioGroupItem id="report-action-unpublish" value="unpublish" />
                    <FieldLabel htmlFor="report-action-unpublish">
                      {translate("reports.hide")}
                    </FieldLabel>
                  </Field>
                </RadioGroup>
              </FieldSet>
              <Field>
                <FieldLabel htmlFor={`note-${resolving.id}`}>
                  {translate("reports.teamNote")}
                </FieldLabel>
                <Textarea id={`note-${resolving.id}`} name="note" required maxLength={1000} />
              </Field>
            </DiscoveryAction>
          )}
        </DialogContent>
      </Dialog>
    </div>
  );
}
