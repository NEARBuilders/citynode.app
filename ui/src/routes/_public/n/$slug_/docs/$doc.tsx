import { ArrowLeftIcon, BookOpenIcon } from "@phosphor-icons/react";
import { createFileRoute, Link } from "@tanstack/react-router";
import { Button, PageContainer, PageHeader } from "@/components";
import { Markdown } from "@/components/markdown";
import { useAppTranslation } from "@/i18n/runtime";
import {
  CommunityDocsNotFound,
  communityDocHead,
  loadCommunityDoc,
  requireCommunityNode,
} from "../../-community-docs";

export const Route = createFileRoute("/_public/n/$slug_/docs/$doc")({
  loader: async ({ params, context }) => {
    const node = await requireCommunityNode(context, params.slug);
    const { page } = await loadCommunityDoc(node, params.doc);
    return { node, page, runtimeConfig: context.runtimeConfig };
  },
  head: ({ loaderData, match }) =>
    communityDocHead(
      loaderData,
      loaderData?.runtimeConfig ?? match.context.runtimeConfig,
      match.context.locale,
    ),
  notFoundComponent: CommunityDocsNotFound,
  component: CommunityDocPage,
});

function CommunityDocPage() {
  const translate = useAppTranslation();
  const { node, page } = Route.useLoaderData();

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
              to="/n/$slug/docs"
              params={{ slug: node.slug }}
              data-testid="community-docs.back-to-docs"
            />
          }
        >
          <ArrowLeftIcon />
          {translate("communityDocs.backToDocs")}
        </Button>
        <PageHeader
          headerTestId="community-docs.page-heading"
          icon={BookOpenIcon}
          label={node.name}
          title={page.title}
        />
      </div>
      <div className="min-w-0 overflow-x-auto" data-testid="community-docs.page-body">
        <Markdown content={page.body} className="min-w-0 wrap-anywhere" />
      </div>
    </PageContainer>
  );
}
