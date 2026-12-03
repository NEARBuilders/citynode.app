import { existsSync, readdirSync, readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import {
  communityHasPages,
  isCommunityNodeId,
  listCommunityPages,
  parseCommunityPagePath,
  resolveCommunityPage,
} from "./community-docs";
import type { CommunityPageSource } from "./community-docs-source";

const chicago = "00000000-0000-4000-8000-000000000002";
const illinois = "00000000-0000-4000-8000-000000000001";
const empty = "00000000-0000-4000-8000-000000000003";
const upper = "A3B6C0DE-0000-4000-8000-000000000000";

function sourceOf(files: Record<string, string>): CommunityPageSource {
  return Object.fromEntries(
    Object.entries(files).map(([path, text]) => [path, () => Promise.resolve(text)]),
  );
}

const fixtures = sourceOf({
  [`../content/communities/${chicago}/02-get-involved.txt`]:
    "# Get involved\n\nCome to a monthly meetup.\n",
  [`../content/communities/${chicago}/01-how-we-run.txt`]:
    "# How we run\n\nVolunteers run every meetup.\n\nSecond paragraph.",
  [`../content/communities/${chicago}/teams.txt`]: "No heading here, only a paragraph.",
  [`../content/communities/${illinois}/how-we-run.txt`]: "# Illinois way\n\nStatewide.",
});

describe("parseCommunityPagePath", () => {
  it("reads node, slug and optional order from the path", () => {
    expect(parseCommunityPagePath(`../content/communities/${chicago}/01-how-we-run.txt`)).toEqual({
      nodeId: chicago,
      slug: "how-we-run",
      order: 1,
    });
    expect(parseCommunityPagePath(`${chicago}\\teams.txt`)).toEqual({
      nodeId: chicago,
      slug: "teams",
      order: null,
    });
    expect(parseCommunityPagePath(`${chicago}/2024.txt`)).toMatchObject({ slug: "2024" });
  });

  it("ignores locale suffixes, markdown files, odd names and non-node folders", () => {
    expect(parseCommunityPagePath(`${chicago}/teams.es.txt`)).toBeNull();
    expect(parseCommunityPagePath(`${chicago}/teams.md`)).toBeNull();
    expect(parseCommunityPagePath(`${chicago}/Teams.txt`)).toBeNull();
    expect(parseCommunityPagePath(`${chicago}/01-.txt`)).toBeNull();
    expect(parseCommunityPagePath("chicago/teams.txt")).toBeNull();
    expect(parseCommunityPagePath(`${upper}/teams.txt`)).toBeNull();
  });
});

describe("isCommunityNodeId", () => {
  it("accepts canonical lowercase node ids and nothing else", () => {
    expect(isCommunityNodeId(chicago)).toBe(true);
    expect(isCommunityNodeId("a3b6c0de-0000-0000-0000-000000000000")).toBe(true);
    expect(isCommunityNodeId(upper)).toBe(false);
    expect(isCommunityNodeId("chicago")).toBe(false);
    expect(isCommunityNodeId(`${chicago}/x`)).toBe(false);
  });
});

describe("communityHasPages", () => {
  it("is true only for a community that has pages", () => {
    expect(communityHasPages(chicago, fixtures)).toBe(true);
    expect(communityHasPages(empty, fixtures)).toBe(false);
    expect(communityHasPages(chicago, {})).toBe(false);
  });

  it("does not load any page text", () => {
    const loads: string[] = [];
    const spy: CommunityPageSource = {
      [`${chicago}/teams.txt`]: () => {
        loads.push("teams");
        return Promise.resolve("# Teams");
      },
    };
    expect(communityHasPages(chicago, spy)).toBe(true);
    expect(loads).toEqual([]);
  });
});

describe("listCommunityPages", () => {
  it("orders by numeric prefix, then unprefixed pages by slug, with titles from the heading", async () => {
    expect(await listCommunityPages(chicago, fixtures)).toEqual([
      { slug: "how-we-run", title: "How we run", description: "Volunteers run every meetup." },
      { slug: "get-involved", title: "Get involved", description: "Come to a monthly meetup." },
      { slug: "teams", title: "Teams", description: "No heading here, only a paragraph." },
    ]);
  });

  it("returns only that community's pages", async () => {
    expect((await listCommunityPages(illinois, fixtures)).map((page) => page.slug)).toEqual([
      "how-we-run",
    ]);
    expect(await listCommunityPages(empty, fixtures)).toEqual([]);
  });

  it("loads only the visited community's files", async () => {
    const loaded: string[] = [];
    const tracked: CommunityPageSource = Object.fromEntries(
      Object.entries(fixtures).map(([path, load]) => [
        path,
        () => {
          loaded.push(path);
          return load();
        },
      ]),
    );
    await listCommunityPages(illinois, tracked);
    expect(loaded).toEqual([`../content/communities/${illinois}/how-we-run.txt`]);
  });
});

describe("resolveCommunityPage", () => {
  it("returns the page body without the leading heading", async () => {
    expect(await resolveCommunityPage(chicago, "how-we-run", fixtures)).toEqual({
      slug: "how-we-run",
      title: "How we run",
      description: "Volunteers run every meetup.",
      body: "Volunteers run every meetup.\n\nSecond paragraph.",
    });
  });

  it("returns null for an unknown page or community", async () => {
    expect(await resolveCommunityPage(chicago, "missing", fixtures)).toBeNull();
    expect(await resolveCommunityPage(empty, "how-we-run", fixtures)).toBeNull();
    expect(await resolveCommunityPage(chicago, "01-how-we-run", fixtures)).toBeNull();
  });

  it("keeps pages with the node id when its slug or parent change", async () => {
    const page = await resolveCommunityPage(chicago, "teams", fixtures);
    expect(page?.title).toBe("Teams");
    expect(await resolveCommunityPage(illinois, "teams", fixtures)).toBeNull();
  });
});

describe("shipped community pages", () => {
  const root = join(dirname(fileURLToPath(import.meta.url)), "../content/communities");
  const folders = existsSync(root) ? readdirSync(root, { withFileTypes: true }) : [];

  it("uses lowercase node-id folders only", () => {
    expect(folders.filter((entry) => !entry.isDirectory() && entry.name !== ".gitkeep")).toEqual(
      [],
    );
    expect(
      folders.filter((entry) => entry.isDirectory() && !isCommunityNodeId(entry.name)),
    ).toEqual([]);
  });

  it("holds only valid .txt pages with a leading heading and unique slugs", () => {
    for (const folder of folders.filter((entry) => entry.isDirectory())) {
      const files = readdirSync(join(root, folder.name));
      const slugs: string[] = [];
      for (const file of files) {
        const parsed = parseCommunityPagePath(`${folder.name}/${file}`);
        expect(parsed, `${folder.name}/${file}`).not.toBeNull();
        if (!parsed) continue;
        slugs.push(parsed.slug);
        const first = readFileSync(join(root, folder.name, file), "utf8")
          .split("\n")
          .find((line) => line.trim() !== "");
        expect(first, `${folder.name}/${file} starts with a heading`).toMatch(/^\s*#{1,6}\s+\S/);
      }
      expect(new Set(slugs).size, `${folder.name} slugs`).toBe(slugs.length);
    }
  });
});
