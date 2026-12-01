import { isNotFound } from "@tanstack/react-router";
import { describe, expect, it } from "vitest";
import type { CommunityPageSource } from "@/lib/community-docs-source";
import { pageTitle } from "@/lib/page-title";
import {
  communityDocHead,
  communityDocsIndexHead,
  loadCommunityDoc,
  loadCommunityDocsIndex,
} from "./-community-docs";

const node = { id: "00000000-0000-4000-8000-000000000002", name: "Chicago", slug: "chicago" };
const source: CommunityPageSource = {
  [`../content/communities/${node.id}/01-how-we-run.txt`]: () =>
    Promise.resolve("# How we run\n\nVolunteers run every meetup.\n"),
};
const runtimeConfig = { hostUrl: "https://citynode.app" };

async function rejection(promise: Promise<unknown>) {
  try {
    await promise;
  } catch (error) {
    return error;
  }
  return null;
}

describe("community docs route loaders", () => {
  it("lists the pages of a community", async () => {
    const data = await loadCommunityDocsIndex(node, source);
    expect(data.pages.map((page) => page.slug)).toEqual(["how-we-run"]);
  });

  it("is not found for a community without pages", async () => {
    const other = { ...node, id: "00000000-0000-4000-8000-000000000009" };
    expect(isNotFound(await rejection(loadCommunityDocsIndex(other, source)))).toBe(true);
  });

  it("loads a page by slug and is not found for an unknown page", async () => {
    const data = await loadCommunityDoc(node, "how-we-run", source);
    expect(data.page.title).toBe("How we run");
    expect(isNotFound(await rejection(loadCommunityDoc(node, "missing", source)))).toBe(true);
  });
});

describe("community docs head", () => {
  it("sets the page title, description and link preview from the page", async () => {
    const data = await loadCommunityDoc(node, "how-we-run", source);
    const meta = communityDocHead(data, runtimeConfig, "en").meta;
    expect(meta).toEqual(
      expect.arrayContaining([
        { title: pageTitle("How we run · Chicago", runtimeConfig) },
        { name: "description", content: "Volunteers run every meetup." },
        expect.objectContaining({
          property: "og:title",
          content: pageTitle("How we run · Chicago", runtimeConfig),
        }),
        expect.objectContaining({
          property: "og:description",
          content: "Volunteers run every meetup.",
        }),
        expect.objectContaining({
          property: "og:url",
          content: "https://citynode.app/n/chicago/docs/how-we-run",
        }),
        expect.objectContaining({ name: "twitter:title" }),
      ]),
    );
  });

  it("sets the docs index title and a translated description", () => {
    const meta = communityDocsIndexHead(node, runtimeConfig, "es").meta;
    expect(meta).toEqual(
      expect.arrayContaining([
        { title: pageTitle("Chicago · Documentación", runtimeConfig) },
        { name: "description", content: "Documentación publicada por Chicago en CityNode." },
        expect.objectContaining({
          property: "og:url",
          content: "https://citynode.app/n/chicago/docs",
        }),
      ]),
    );
  });

  it("falls back to a plain title when nothing loaded", () => {
    expect(communityDocHead(undefined, runtimeConfig, "en").meta).toEqual([
      { title: pageTitle("Docs", runtimeConfig) },
    ]);
    expect(communityDocsIndexHead(undefined, runtimeConfig, "en").meta).toEqual([
      { title: pageTitle("Docs", runtimeConfig) },
    ]);
  });
});
