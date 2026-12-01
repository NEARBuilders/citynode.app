import { ArrowLeftIcon, ArrowRightIcon, BookOpenIcon } from "@phosphor-icons/react";
import { createFileRoute, Link } from "@tanstack/react-router";
import { Button, PageContainer, PageHeader } from "@/components";
import { useAppTranslation } from "@/i18n/runtime";
import {
  CommunityDocsNotFound,
  communityDocsIndexHead,
  loadCommunityDocsIndex,
  requireCommunityNode,
} from "../../-community-docs";

export const Route = createFileRoute("/_public/n/$slug_/docs/")({
  loader: async ({ params, context }) => {
    const node = await requireCommunityNode(context, params.slug);
    const { pages } = await loadCommunityDocsIndex(node);
    return { node, pages, runtimeConfig: context.runtimeConfig };
  },
  head: ({ loaderData, match }) =>
    communityDocsIndexHead(
      loaderData?.node,
      loaderData?.runtimeConfig ?? match.context.runtimeConfig,
      match.context.locale,
    ),
  notFoundComponent: CommunityDocsNotFound,
  component: CommunityDocsIndex,
});

function CommunityDocsIndex() {
  const translate = useAppTranslation();
  const { node, pages } = Route.useLoaderData();

  return (
    <PageContainer variant="default" className="min-w-0">
      <div className="flex flex-col gap-6">
        <Button
          variant="ghost"
          size="sm"
          className="self-start"
          nativeButton={false}
          render={
            <Link
              to="/n/$slug"
              params={{ slug: node.slug }}
              data-testid="community-docs.back-to-community"
            />
          }
        >
          <ArrowLeftIcon />
          {translate("communityDocs.back", { community: node.name })}
        </Button>
        <PageHeader
          headerTestId="community-docs.heading"
          icon={BookOpenIcon}
          label={node.name}
          title={translate("docs.nav.label")}
          description={translate("communityDocs.description", { name: node.name })}
        />
      </div>
      <ul className="flex min-w-0 flex-col gap-3" data-testid="community-docs.pages">
        {pages.map((page) => (
          <li key={page.slug} className="min-w-0">
            <Link
              to="/n/$slug/docs/$doc"
              params={{ slug: node.slug, doc: page.slug }}
              data-testid={`community-docs.page-${page.slug}`}
              className="group flex min-w-0 items-center justify-between gap-4 rounded-2xl border border-border bg-card p-5 transition-colors hover:bg-muted"
            >
              <span className="flex min-w-0 flex-col gap-1">
                <span className="font-semibold wrap-anywhere text-foreground">{page.title}</span>
                <span className="line-clamp-2 text-sm wrap-anywhere text-muted-foreground">
                  {page.description}
                </span>
              </span>
              <ArrowRightIcon className="size-4 shrink-0 text-muted-foreground" />
            </Link>
          </li>
        ))}
      </ul>
    </PageContainer>
  );
}
