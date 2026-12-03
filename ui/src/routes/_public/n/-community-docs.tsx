import { BookOpenIcon } from "@phosphor-icons/react";
import { Link, notFound, useParams } from "@tanstack/react-router";
import type { ClientRuntimeConfig, RouterContext } from "@/app";
import { Button, EmptyState } from "@/components";
import { PageContainer } from "@/components/layout/page-container";
import { resolveAppLocale, translateAppMessage, useAppTranslation } from "@/i18n/runtime";
import {
  type CommunityPage,
  type CommunityPageSummary,
  listCommunityPages,
  resolveCommunityPage,
} from "@/lib/community-docs";
import type { CommunityPageSource } from "@/lib/community-docs-source";
import { pageTitle } from "@/lib/page-title";
import { nodeBySlugQueryOptions } from "@/lib/queries/nodes";
import { socialMeta } from "@/lib/social-meta";

export type CommunityDocsNode = { id: string; name: string; slug: string };

type NodeContext = Pick<RouterContext, "queryClient" | "apiClient">;
type RuntimeConfig = Partial<ClientRuntimeConfig> | null | undefined;

export async function requireCommunityNode(
  context: NodeContext,
  slug: string,
): Promise<CommunityDocsNode> {
  const node = await context.queryClient.ensureQueryData(
    nodeBySlugQueryOptions(context.apiClient, slug),
  );
  if (!node) throw notFound();
  return { id: node.id, name: node.name, slug: node.slug };
}

export async function loadCommunityDocsIndex(
  node: CommunityDocsNode,
  source?: CommunityPageSource,
): Promise<{ node: CommunityDocsNode; pages: CommunityPageSummary[] }> {
  const pages = await listCommunityPages(node.id, source);
  if (pages.length === 0) throw notFound();
  return { node, pages };
}

export async function loadCommunityDoc(
  node: CommunityDocsNode,
  doc: string,
  source?: CommunityPageSource,
): Promise<{ node: CommunityDocsNode; page: CommunityPage }> {
  const page = await resolveCommunityPage(node.id, doc, source);
  if (!page) throw notFound();
  return { node, page };
}

export function communityDocsIndexHead(
  node: CommunityDocsNode | undefined,
  runtimeConfig: RuntimeConfig,
  localeInput?: string | null,
) {
  const locale = resolveAppLocale(undefined, localeInput);
  const docs = translateAppMessage("docs.nav.label", undefined, locale);
  if (!node) return { meta: [{ title: pageTitle(docs, runtimeConfig) }] };
  const title = pageTitle(`${node.name} · ${docs}`, runtimeConfig);
  const description = translateAppMessage(
    "meta.communityDocsDescription",
    { name: node.name },
    locale,
  );
  return {
    meta: [
      { title },
      { name: "description", content: description },
      ...socialMeta({ title, description, path: `/n/${node.slug}/docs`, runtimeConfig }),
    ],
  };
}

export function communityDocHead(
  data: { node: CommunityDocsNode; page: CommunityPage } | undefined,
  runtimeConfig: RuntimeConfig,
  localeInput?: string | null,
) {
  const locale = resolveAppLocale(undefined, localeInput);
  if (!data) {
    const docs = translateAppMessage("docs.nav.label", undefined, locale);
    return { meta: [{ title: pageTitle(docs, runtimeConfig) }] };
  }
  const { node, page } = data;
  const title = pageTitle(`${page.title} · ${node.name}`, runtimeConfig);
  return {
    meta: [
      { title },
      { name: "description", content: page.description },
      ...socialMeta({
        title,
        description: page.description,
        path: `/n/${node.slug}/docs/${page.slug}`,
        runtimeConfig,
      }),
    ],
  };
}

export function CommunityDocsNotFound() {
  const translate = useAppTranslation();
  const { slug } = useParams({ strict: false });
  return (
    <PageContainer variant="default">
      <EmptyState
        icon={BookOpenIcon}
        title={translate("communityDocs.pageNotFound")}
        description={translate("community.notFoundDescription")}
        action={
          <Button
            nativeButton={false}
            render={
              slug ? (
                <Link to="/n/$slug" params={{ slug }} data-testid="community-docs.not-found-back" />
              ) : (
                <Link to="/explore" data-testid="community-docs.not-found-back" />
              )
            }
          >
            {translate(slug ? "communityDocs.backToCommunity" : "community.backExplore")}
          </Button>
        }
      />
    </PageContainer>
  );
}
