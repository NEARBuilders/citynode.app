import {
  BuildingsIcon,
  MagnifyingGlassIcon,
  TrashIcon,
  UserMinusIcon,
} from "@phosphor-icons/react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { createFileRoute, Link } from "@tanstack/react-router";
import { type FormEvent, useState } from "react";
import { toast } from "sonner";
import { type ApiClient, useApiClient } from "@/app";
import {
  Badge,
  Button,
  ConfirmDialog,
  EmptyState,
  Input,
  PageHeader,
  SectionHeader,
  Tabs,
  TabsList,
  TabsTrigger,
} from "@/components";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import { appErrorMessage } from "@/i18n/error-message";
import { resolveAppLocale, translateAppMessage, useAppTranslation } from "@/i18n/runtime";
import { pageTitle } from "@/lib/page-title";
import {
  adminOrganizationsQueryOptions,
  adminUserOrganizationsQueryOptions,
  invalidateAdminOrganizationList,
  updateCachedMemberships,
} from "@/lib/queries/admin-organizations";
import {
  type AdminOrganization,
  filterOrganizations,
  isUnusedOrganization,
  type OrganizationsFilter,
  organizationActionError,
  parseOrganizationsFilter,
  withoutMemberships,
} from "./-admin-organizations";
import { ListSkeleton, LoadError } from "./-admin-ui";

type MembershipLookupResult = Awaited<ReturnType<ApiClient["getAdminUserOrganizations"]>>;
type Membership = MembershipLookupResult["memberships"][number];

const ALL = "all";

export const Route = createFileRoute("/_admin/_dashboard/admin/organizations")({
  validateSearch: (search: Record<string, unknown>): { show?: OrganizationsFilter } => ({
    show: parseOrganizationsFilter(search.show),
  }),
  head: ({ match }) => ({
    meta: [
      {
        title: pageTitle(
          translateAppMessage(
            "admin.orgs.nav",
            undefined,
            resolveAppLocale(undefined, match.context.locale),
          ),
          match.context.runtimeConfig,
        ),
      },
    ],
  }),
  component: AdminOrganizations,
});

function AdminOrganizations() {
  const translate = useAppTranslation();
  const apiClient = useApiClient();
  const queryClient = useQueryClient();
  const navigate = Route.useNavigate();
  const { show } = Route.useSearch();
  const [name, setName] = useState("");
  const [deleting, setDeleting] = useState<AdminOrganization | null>(null);
  const organizationsQuery = useQuery(adminOrganizationsQueryOptions(apiClient));
  const all = organizationsQuery.data?.organizations ?? [];
  const visible = filterOrganizations(all, { name, show });
  const remove = useMutation({
    mutationFn: (organization: AdminOrganization) =>
      apiClient.deleteAdminOrganization({ organizationId: organization.id }),
    onSuccess: async (_result, organization) => {
      updateCachedMemberships<MembershipLookupResult>(queryClient, (data) =>
        withoutMemberships(data, { organizationId: organization.id }),
      );
      await invalidateAdminOrganizationList(queryClient);
      setDeleting(null);
      toast.success(translate("admin.orgs.deleted"));
    },
    onError: (error: Error) => {
      const known = organizationActionError("delete", error);
      toast.error(
        !known
          ? appErrorMessage(error, translate)
          : "text" in known
            ? known.text
            : translate(known.messageId),
      );
    },
  });

  return (
    <>
      <PageHeader
        title={translate("admin.orgs.title")}
        description={translate("admin.orgs.description")}
        headerTestId="admin-organizations.heading"
      />

      <section className="flex flex-col gap-6">
        <div className="flex flex-col gap-3 sm:flex-row sm:items-center">
          <Input
            value={name}
            onChange={(event) => setName(event.target.value)}
            placeholder={translate("admin.orgs.filter")}
            aria-label={translate("admin.orgs.filter")}
            className="sm:max-w-xs"
            data-testid="admin-organizations-filter"
          />
          <Tabs
            value={show ?? ALL}
            onValueChange={(value) =>
              void navigate({ search: { show: parseOrganizationsFilter(value) } })
            }
          >
            <TabsList>
              <TabsTrigger value={ALL} data-testid="admin-organizations-show-all">
                {translate("admin.orgs.all")}
              </TabsTrigger>
              <TabsTrigger value="unused" data-testid="admin-organizations-show-unused">
                {translate("admin.orgs.unusedOnly")}
              </TabsTrigger>
            </TabsList>
          </Tabs>
        </div>

        {organizationsQuery.isError ? (
          <LoadError
            message={translate("admin.orgs.failed")}
            onRetry={() => void organizationsQuery.refetch()}
            testId="admin-organizations-error"
          />
        ) : organizationsQuery.isLoading ? (
          <ListSkeleton rows={5} />
        ) : (
          <>
            <p className="text-sm text-muted-foreground" data-testid="admin-organizations-summary">
              {translate("admin.orgs.summary", {
                total: all.length,
                unused: all.filter(isUnusedOrganization).length,
              })}
            </p>
            {visible.length === 0 ? (
              <EmptyState
                icon={BuildingsIcon}
                title={translate("admin.orgs.empty")}
                className="py-10"
              />
            ) : (
              <Table data-testid="admin-organizations">
                <TableHeader>
                  <TableRow>
                    <TableHead>{translate("admin.orgs.name")}</TableHead>
                    <TableHead className="hidden sm:table-cell">
                      {translate("admin.orgs.members")}
                    </TableHead>
                    <TableHead className="hidden md:table-cell">
                      {translate("admin.orgs.usedBy")}
                    </TableHead>
                    <TableHead className="text-right">
                      <span className="sr-only">{translate("admin.orgs.actions")}</span>
                    </TableHead>
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {visible.map((organization) => (
                    <TableRow
                      key={organization.id}
                      data-testid={`admin-organization-${organization.slug}`}
                    >
                      <TableCell className="whitespace-normal">
                        <OrganizationName organization={organization} />
                        <div className="mt-1 flex flex-wrap gap-2 md:hidden">
                          <span className="text-xs text-muted-foreground sm:hidden">
                            {translate("admin.orgs.members")}: {organization.memberCount}
                          </span>
                          <UsedBy organization={organization} />
                        </div>
                      </TableCell>
                      <TableCell className="hidden sm:table-cell">
                        {organization.memberCount}
                      </TableCell>
                      <TableCell className="hidden whitespace-normal md:table-cell">
                        <UsedBy organization={organization} />
                      </TableCell>
                      <TableCell className="text-right">
                        {isUnusedOrganization(organization) && (
                          <Button
                            size="sm"
                            variant="ghost"
                            onClick={() => setDeleting(organization)}
                            data-testid={`admin-organization-delete-${organization.slug}`}
                          >
                            <TrashIcon />
                            {translate("admin.orgs.delete")}
                          </Button>
                        )}
                      </TableCell>
                    </TableRow>
                  ))}
                </TableBody>
              </Table>
            )}
          </>
        )}
      </section>

      <MembershipLookup />

      <ConfirmDialog
        open={!!deleting}
        onOpenChange={(open) => {
          if (!open) setDeleting(null);
        }}
        title={translate("admin.orgs.deleteTitle", { name: deleting?.name ?? "" })}
        description={translate("admin.orgs.deleteDescription", {
          count: deleting?.memberCount ?? 0,
        })}
        confirmLabel={translate("admin.orgs.delete")}
        variant="destructive"
        isPending={remove.isPending}
        onConfirm={() => {
          if (deleting) remove.mutate(deleting);
        }}
      />
    </>
  );
}

function MembershipLookup() {
  const translate = useAppTranslation();
  const apiClient = useApiClient();
  const queryClient = useQueryClient();
  const [draft, setDraft] = useState("");
  const [query, setQuery] = useState("");
  const [removing, setRemoving] = useState<Membership | null>(null);
  const lookup = useQuery(adminUserOrganizationsQueryOptions(apiClient, query));
  const memberships = lookup.data?.memberships ?? [];
  const remove = useMutation({
    mutationFn: (membership: Membership) =>
      apiClient.removeAdminOrganizationMember({
        organizationId: membership.organization.id,
        userId: membership.user.id,
      }),
    onSuccess: async (_result, membership) => {
      updateCachedMemberships<MembershipLookupResult>(queryClient, (data) =>
        withoutMemberships(data, {
          organizationId: membership.organization.id,
          userId: membership.user.id,
        }),
      );
      await invalidateAdminOrganizationList(queryClient);
      setRemoving(null);
      toast.success(translate("admin.orgs.removed"));
    },
    onError: (error: Error) => {
      const known = organizationActionError("remove", error);
      toast.error(
        !known
          ? appErrorMessage(error, translate)
          : "text" in known
            ? known.text
            : translate(known.messageId),
      );
    },
  });
  const submit = (event: FormEvent) => {
    event.preventDefault();
    setQuery(draft.trim());
  };

  return (
    <section className="flex flex-col gap-6">
      <SectionHeader
        title={translate("admin.orgs.lookupTitle")}
        description={translate("admin.orgs.lookupDescription")}
        sectionTestId="admin-organizations-lookup.heading"
      />
      <form className="flex flex-col gap-3 sm:flex-row" onSubmit={submit}>
        <Input
          value={draft}
          onChange={(event) => setDraft(event.target.value)}
          placeholder={translate("admin.orgs.lookupLabel")}
          aria-label={translate("admin.orgs.lookupLabel")}
          className="sm:max-w-sm"
          data-testid="admin-organizations-lookup-input"
        />
        <Button
          type="submit"
          variant="outline"
          disabled={draft.trim().length < 2 || lookup.isFetching}
          data-testid="admin-organizations-lookup-submit"
        >
          <MagnifyingGlassIcon />
          {translate("admin.orgs.lookup")}
        </Button>
      </form>

      {query.length < 2 ? null : lookup.isError ? (
        <LoadError
          message={translate("admin.orgs.lookupFailed")}
          onRetry={() => void lookup.refetch()}
          testId="admin-organizations-lookup-error"
        />
      ) : lookup.isLoading ? (
        <ListSkeleton rows={2} />
      ) : memberships.length === 0 ? (
        <EmptyState
          icon={MagnifyingGlassIcon}
          title={translate("admin.orgs.lookupEmpty", { query })}
          className="py-10"
        />
      ) : (
        <Table data-testid="admin-organizations-memberships">
          <TableHeader>
            <TableRow>
              <TableHead>{translate("admin.orgs.name")}</TableHead>
              <TableHead className="hidden sm:table-cell">
                {translate("admin.orgs.person")}
              </TableHead>
              <TableHead className="hidden sm:table-cell">{translate("admin.orgs.role")}</TableHead>
              <TableHead className="hidden md:table-cell">
                {translate("admin.orgs.usedBy")}
              </TableHead>
              <TableHead className="text-right">
                <span className="sr-only">{translate("admin.orgs.actions")}</span>
              </TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            {memberships.map((membership) => (
              <TableRow
                key={`${membership.organization.id}:${membership.user.id}`}
                data-testid={`admin-membership-${membership.organization.slug}`}
              >
                <TableCell className="whitespace-normal">
                  <OrganizationName organization={membership.organization} />
                  <div className="mt-1 text-xs text-muted-foreground sm:hidden">
                    {personLabel(membership)} · {membership.role}
                  </div>
                </TableCell>
                <TableCell className="hidden whitespace-normal sm:table-cell">
                  {personLabel(membership)}
                </TableCell>
                <TableCell className="hidden sm:table-cell">
                  <Badge variant="outline">{membership.role}</Badge>
                </TableCell>
                <TableCell className="hidden whitespace-normal md:table-cell">
                  <UsedBy organization={membership.organization} />
                </TableCell>
                <TableCell className="text-right">
                  <Button
                    size="sm"
                    variant="ghost"
                    onClick={() => setRemoving(membership)}
                    data-testid={`admin-membership-remove-${membership.organization.slug}`}
                  >
                    <UserMinusIcon />
                    {translate("common.remove")}
                  </Button>
                </TableCell>
              </TableRow>
            ))}
          </TableBody>
        </Table>
      )}

      <ConfirmDialog
        open={!!removing}
        onOpenChange={(open) => {
          if (!open) setRemoving(null);
        }}
        title={translate("admin.orgs.removeTitle", {
          user: removing ? personLabel(removing) : "",
          name: removing?.organization.name ?? "",
        })}
        description={translate("admin.orgs.removeDescription")}
        confirmLabel={translate("common.remove")}
        variant="destructive"
        isPending={remove.isPending}
        onConfirm={() => {
          if (removing) remove.mutate(removing);
        }}
      />
    </section>
  );
}

function personLabel(membership: Membership) {
  return membership.user.name ?? membership.user.email ?? membership.user.id;
}

function OrganizationName({ organization }: { organization: AdminOrganization }) {
  return (
    <div className="flex min-w-0 flex-col">
      <span className="font-medium text-foreground">{organization.name}</span>
      <span className="truncate font-mono text-xs text-muted-foreground">{organization.slug}</span>
    </div>
  );
}

function UsedBy({ organization }: { organization: AdminOrganization }) {
  const translate = useAppTranslation();
  if (organization.platform) {
    return <Badge variant="secondary">{translate("admin.orgs.platform")}</Badge>;
  }
  if (organization.community) {
    return (
      <Link
        to="/admin/nodes/$nodeId"
        params={{ nodeId: organization.community.nodeId }}
        search={{}}
        className="text-foreground hover:underline"
      >
        {organization.community.name}
      </Link>
    );
  }
  if (organization.site) {
    return (
      <span className="text-muted-foreground">
        {translate(
          organization.site.status === "pending_deletion"
            ? "admin.orgs.sitePendingDeletion"
            : "admin.orgs.site",
          { account: organization.site.accountId },
        )}
      </span>
    );
  }
  return <Badge variant="warning">{translate("admin.orgs.unused")}</Badge>;
}
