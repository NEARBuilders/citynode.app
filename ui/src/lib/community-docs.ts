import { bundledCommunityPageSource, type CommunityPageSource } from "@/lib/community-docs-source";
import {
  descriptionFromMarkdown,
  humanizeSlug,
  stripLeadingHeading,
  titleFromMarkdown,
} from "@/lib/docs-guides";

export type CommunityPageSummary = {
  slug: string;
  title: string;
  description: string;
};

export type CommunityPage = CommunityPageSummary & {
  body: string;
};

export type ParsedCommunityPagePath = {
  nodeId: string;
  slug: string;
  order: number | null;
};

const NODE_ID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
const PAGE_FILENAME = /^(?:(\d+)-)?([a-z0-9]+(?:-[a-z0-9]+)*)\.txt$/;

export function isCommunityNodeId(value: string): boolean {
  return NODE_ID.test(value);
}

export function parseCommunityPagePath(path: string): ParsedCommunityPagePath | null {
  const segments = path.split(/[/\\]/);
  const file = segments.pop() ?? "";
  const nodeId = segments.pop() ?? "";
  const match = PAGE_FILENAME.exec(file);
  if (!match || !isCommunityNodeId(nodeId)) return null;
  return { nodeId, slug: match[2], order: match[1] === undefined ? null : Number(match[1]) };
}

function compareEntries(
  left: { slug: string; order: number | null },
  right: { slug: string; order: number | null },
): number {
  if (left.order !== right.order) {
    if (left.order === null) return 1;
    if (right.order === null) return -1;
    return left.order - right.order;
  }
  return left.slug.localeCompare(right.slug);
}

function entriesFor(nodeId: string, source: CommunityPageSource) {
  return Object.entries(source)
    .flatMap(([path, load]) => {
      const parsed = parseCommunityPagePath(path);
      return parsed?.nodeId === nodeId ? [{ ...parsed, load }] : [];
    })
    .sort(compareEntries);
}

function pageFromMarkdown(slug: string, markdown: string): CommunityPage {
  const title = titleFromMarkdown(markdown, humanizeSlug(slug));
  return {
    slug,
    title,
    description: descriptionFromMarkdown(markdown, title),
    body: stripLeadingHeading(markdown),
  };
}

export function communityHasPages(
  nodeId: string,
  source: CommunityPageSource = bundledCommunityPageSource,
): boolean {
  return entriesFor(nodeId, source).length > 0;
}

export async function listCommunityPages(
  nodeId: string,
  source: CommunityPageSource = bundledCommunityPageSource,
): Promise<CommunityPageSummary[]> {
  const pages = await Promise.all(
    entriesFor(nodeId, source).map(async (entry) =>
      pageFromMarkdown(entry.slug, await entry.load()),
    ),
  );
  return pages.map(({ slug, title, description }) => ({ slug, title, description }));
}

export async function resolveCommunityPage(
  nodeId: string,
  slug: string,
  source: CommunityPageSource = bundledCommunityPageSource,
): Promise<CommunityPage | null> {
  const entry = entriesFor(nodeId, source).find((candidate) => candidate.slug === slug);
  return entry ? pageFromMarkdown(entry.slug, await entry.load()) : null;
}
