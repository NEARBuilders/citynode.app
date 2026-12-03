import { expect, type Page, test } from "@playwright/test";
import { COMMUNITY_DOCS_FIXTURES } from "../../lib/community-docs-fixtures.mjs";
import { computeRegressionEnv } from "../../lib/regression-env.mjs";
import { seedNode, seedTenant } from "../../lib/seed-tenant.mjs";
import { collectErrors, expectNoHydrationFailure, waitForApp } from "../helpers/page-ready";

const { baseUrl } = computeRegressionEnv();
const origin = new URL(baseUrl).origin;
const mode = process.env.REGRESSION_MODE ?? "dev:ssr";

const withDocs = {
  slug: "community-docs-496",
  name: "Docs Verification City",
  nodeId: COMMUNITY_DOCS_FIXTURES.nodeId,
};
const otherWithDocs = {
  slug: "community-docs-496-other",
  name: "Docs Other City",
  nodeId: COMMUNITY_DOCS_FIXTURES.otherNodeId,
};
const withoutDocs = {
  slug: "community-docs-496-none",
  name: "Docs Empty City",
};

const docsPath = `/n/${withDocs.slug}/docs`;
const pagePath = `${docsPath}/${COMMUNITY_DOCS_FIXTURES.pageSlug}`;
const { marker, otherMarker, pageTitle, pageDescription } = COMMUNITY_DOCS_FIXTURES;

test.use({ trace: "on" });
test.skip(mode !== "dev:ssr", "community docs are verified against the dev:ssr host");

async function seedCommunity(community: { slug: string; name: string; nodeId?: string }) {
  const tenant = await seedTenant({
    subdomain: community.slug,
    name: community.name,
    accountId: `${community.slug}.sputnik-dao.near`,
  });
  return seedNode({
    id: community.nodeId,
    tenantId: tenant.id,
    slug: community.slug,
    name: community.name,
  });
}

function decodeEntities(value: string) {
  return value
    .replace(/&quot;/g, '"')
    .replace(/&#x27;|&#39;|&apos;/g, "'")
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&amp;/g, "&");
}

function metaContent(html: string, attribute: "property" | "name", key: string) {
  for (const tag of html.match(/<meta\b[^>]*>/gi) ?? []) {
    if (!new RegExp(`\\b${attribute}="${key}"`).test(tag)) continue;
    const content = /\bcontent="([^"]*)"/.exec(tag);
    if (content) return decodeEntities(content[1]);
  }
  return null;
}

function documentTitle(html: string) {
  const match = /<title[^>]*>([^<]*)<\/title>/i.exec(html);
  return match ? decodeEntities(match[1]) : null;
}

function renderedMarkup(html: string) {
  return html.replace(/<script\b[\s\S]*?<\/script>/gi, "");
}

async function expectNotFound(page: Page, path: string, pageErrors: string[]) {
  const response = await page.goto(path, { waitUntil: "domcontentloaded" });
  expect(response?.status(), `${path} status`).toBe(404);
  await waitForApp(page);
  await expect(page.getByTestId("community-docs.not-found-back")).toBeVisible({ timeout: 15000 });
  await expect(page.getByTestId("community-docs.page-body")).toHaveCount(0);
  await expect(page.getByTestId("community-docs.pages")).toHaveCount(0);
  const text = await page.locator("body").innerText();
  expect(text).not.toContain(marker);
  expect(text).not.toContain(otherMarker);
  expectNoHydrationFailure(pageErrors);
}

type WideBlockReport = {
  tag: string;
  fits: boolean;
  scroller: string | null;
  scrollerWithinViewport: boolean;
  scrollerOverflows: boolean;
  scrollerMoves: boolean;
};

type LayoutReport = {
  viewport: number;
  documentWidth: number;
  bodyWidth: number;
  draggedSideways: number;
  overflowingAncestors: string[];
  overflowingElements: string[];
  overflowingText: string[];
  clippedBlocks: string[];
  wideBlocks: WideBlockReport[];
};

async function inspectLayout(page: Page, rootTestId: string): Promise<LayoutReport> {
  return page.evaluate((testId) => {
    const documentElement = document.documentElement;
    const viewport = documentElement.clientWidth;
    const describe = (element: Element) =>
      `${element.tagName.toLowerCase()}: ${(element.textContent ?? "").trim().slice(0, 40)}`;
    const isVisible = (element: Element) => {
      const rect = element.getBoundingClientRect();
      const style = getComputedStyle(element);
      return (
        rect.width > 0 &&
        rect.height > 0 &&
        style.visibility !== "hidden" &&
        style.display !== "none"
      );
    };
    const isBeyondViewport = (rect: { left: number; right: number }) =>
      rect.left < -1 || rect.right > viewport + 1;
    const isScroller = (element: Element) => {
      const overflow = getComputedStyle(element).overflowX;
      return overflow === "auto" || overflow === "scroll";
    };
    const isWideBlockContent = (element: Element) => element.closest("table, pre") !== null;

    window.scrollTo(1000, 0);
    const draggedSideways = window.scrollX;
    window.scrollTo(0, 0);

    const root = document.querySelector(`[data-testid="${testId}"]`);
    if (!root) throw new Error(`${testId} is missing`);

    const overflowingAncestors: string[] = [];
    for (
      let ancestor = root.parentElement;
      ancestor && ancestor !== documentElement;
      ancestor = ancestor.parentElement
    ) {
      if (isBeyondViewport(ancestor.getBoundingClientRect())) {
        overflowingAncestors.push(describe(ancestor));
      }
    }

    const overflowingElements: string[] = [];
    const clippedBlocks: string[] = [];
    for (const element of [root, ...root.querySelectorAll("*")]) {
      if (!isVisible(element) || isWideBlockContent(element)) continue;
      if (isBeyondViewport(element.getBoundingClientRect())) {
        overflowingElements.push(describe(element));
      }
      const isInline = getComputedStyle(element).display === "inline";
      if (!isInline && !isScroller(element) && element.scrollWidth > element.clientWidth + 1) {
        clippedBlocks.push(describe(element));
      }
    }

    const overflowingText: string[] = [];
    const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
    for (let node = walker.nextNode(); node; node = walker.nextNode()) {
      const text = node.textContent?.trim();
      const parent = node.parentElement;
      if (!text || !parent || isWideBlockContent(parent) || !isVisible(parent)) continue;
      const range = document.createRange();
      range.selectNodeContents(node);
      const rect = range.getBoundingClientRect();
      if (rect.width > 0 && isBeyondViewport(rect)) overflowingText.push(text.slice(0, 40));
    }

    const wideBlocks = [...root.querySelectorAll("table, pre")].map((element) => {
      const rect = element.getBoundingClientRect();
      let scroller: Element | null = null;
      for (
        let current: Element | null = element.tagName === "PRE" ? element : element.parentElement;
        current;
        current = current.parentElement
      ) {
        if (isScroller(current)) {
          scroller = current;
          break;
        }
        if (current === root) break;
      }
      let scrollerOverflows = false;
      let scrollerMoves = false;
      if (scroller) {
        scrollerOverflows = scroller.scrollWidth > scroller.clientWidth + 1;
        scroller.scrollLeft = 40;
        scrollerMoves = scroller.scrollLeft > 0;
        scroller.scrollLeft = 0;
      }
      return {
        tag: element.tagName,
        fits: !isBeyondViewport(rect),
        scroller: scroller ? describe(scroller) : null,
        scrollerWithinViewport: scroller
          ? !isBeyondViewport(scroller.getBoundingClientRect())
          : false,
        scrollerOverflows,
        scrollerMoves,
      };
    });

    return {
      viewport,
      documentWidth: documentElement.scrollWidth,
      bodyWidth: document.body.scrollWidth,
      draggedSideways,
      overflowingAncestors,
      overflowingElements,
      overflowingText,
      clippedBlocks,
      wideBlocks,
    };
  }, rootTestId);
}

function expectLayoutWithinViewport(report: LayoutReport, label: string) {
  expect(report.documentWidth, `${label}: document scrollWidth`).toBeLessThanOrEqual(
    report.viewport,
  );
  expect(report.bodyWidth, `${label}: body scrollWidth`).toBeLessThanOrEqual(report.viewport);
  expect(report.draggedSideways, `${label}: the page scrolls sideways`).toBe(0);
  expect(report.overflowingAncestors, `${label}: containers wider than the screen`).toEqual([]);
  expect(report.overflowingElements, `${label}: elements past the screen edge`).toEqual([]);
  expect(report.overflowingText, `${label}: text past the screen edge`).toEqual([]);
  expect(report.clippedBlocks, `${label}: blocks whose content is wider than the block`).toEqual(
    [],
  );
  for (const block of report.wideBlocks) {
    if (block.fits) continue;
    const name = `${label}: ${block.tag} wider than the screen`;
    expect(block.scroller, `${name} has a scroll container`).not.toBeNull();
    expect(block.scrollerWithinViewport, `${name}: its scroll container fits the screen`).toBe(
      true,
    );
    expect(block.scrollerOverflows, `${name}: its scroll container holds the extra width`).toBe(
      true,
    );
    expect(block.scrollerMoves, `${name}: its scroll container actually scrolls`).toBe(true);
  }
}

async function expectClearOfPinnedChrome(
  page: Page,
  regions: { topTestId: string; bottomTestId: string },
) {
  const result = await page.evaluate(({ topTestId, bottomTestId }) => {
    const top = document.querySelector(`[data-testid="${topTestId}"]`);
    const bottom = document.querySelector(`[data-testid="${bottomTestId}"]`);
    if (!top || !bottom) throw new Error("content regions are missing");
    const viewportHeight = window.innerHeight;
    const pinnedBars = () =>
      [...document.body.querySelectorAll("*")]
        .filter((element) => {
          const style = getComputedStyle(element);
          if (style.position !== "fixed" && style.position !== "sticky") return false;
          if (style.visibility === "hidden" || style.display === "none") return false;
          if (element.contains(top) || element.contains(bottom)) return false;
          if (top.contains(element) || bottom.contains(element)) return false;
          const rect = element.getBoundingClientRect();
          return rect.width > 0 && rect.height > 0 && rect.height <= viewportHeight / 2;
        })
        .map((element) => element.getBoundingClientRect());

    window.scrollTo(0, 0);
    const topBars = pinnedBars().filter((rect) => rect.top <= 1 && rect.bottom > 0);
    const chromeBottom = Math.max(0, ...topBars.map((rect) => rect.bottom));
    const heading = top.querySelector("h1");
    if (!heading) throw new Error("heading is missing");
    const headingRect = heading.getBoundingClientRect();
    const hit = document.elementFromPoint(
      Math.min(Math.max(headingRect.left + headingRect.width / 2, 0), window.innerWidth - 1),
      Math.min(Math.max(headingRect.top + headingRect.height / 2, 0), viewportHeight - 1),
    );

    window.scrollTo(0, document.documentElement.scrollHeight);
    const bottomBars = pinnedBars().filter(
      (rect) => rect.bottom >= viewportHeight - 1 && rect.top < viewportHeight,
    );
    const chromeTop = Math.min(viewportHeight, ...bottomBars.map((rect) => rect.top));
    const contentBottom = bottom.getBoundingClientRect().bottom;
    window.scrollTo(0, 0);

    return {
      topBars: topBars.length,
      bottomBars: bottomBars.length,
      chromeBottom,
      headingTop: headingRect.top,
      headingCovered: !(hit && heading.contains(hit)),
      chromeTop,
      contentBottom,
    };
  }, regions);

  test.info().annotations.push({
    type: "pinned-chrome",
    description: `${result.topBars} pinned at the top, ${result.bottomBars} pinned at the bottom`,
  });
  expect(result.headingCovered, "the page heading is covered by another element").toBe(false);
  expect(result.headingTop, "heading starts below the pinned top bar").toBeGreaterThanOrEqual(
    result.chromeBottom - 1,
  );
  if (result.bottomBars > 0) {
    expect(result.contentBottom, "content ends above the pinned bottom bar").toBeLessThanOrEqual(
      result.chromeTop + 1,
    );
  }
}

test.describe("community docs on the real host", () => {
  let pageErrors: string[];

  test.beforeAll(async () => {
    await seedCommunity(withDocs);
    await seedCommunity(otherWithDocs);
    await seedCommunity(withoutDocs);
  });

  test.beforeEach(({ page }) => {
    pageErrors = collectErrors(page);
  });

  test("the listing shows the community's own docs and nothing from another community", async ({
    page,
  }) => {
    const response = await page.goto(docsPath, { waitUntil: "domcontentloaded" });
    expect(response?.status()).toBe(200);
    await waitForApp(page);

    await expect(page.getByTestId("community-docs.heading")).toContainText(withDocs.name, {
      timeout: 15000,
    });
    await expect(page.getByTestId("community-docs.heading").locator("h1")).toHaveText(/docs/i);
    const entry = page.getByTestId(`community-docs.page-${COMMUNITY_DOCS_FIXTURES.pageSlug}`);
    await expect(entry).toBeVisible();
    await expect(entry).toContainText(pageTitle);
    await expect(entry).toContainText(pageDescription);
    await expect(entry).toHaveAttribute("href", pagePath);
    await expect(page.getByTestId("community-docs.pages").locator("li")).toHaveCount(1);
    await expect(page.getByTestId("community-docs.back-to-community")).toHaveAttribute(
      "href",
      `/n/${withDocs.slug}`,
    );

    const text = await page.locator("body").innerText();
    expect(text).not.toContain(otherMarker);
    expect(text).not.toContain(COMMUNITY_DOCS_FIXTURES.otherPageTitle);
    expectNoHydrationFailure(pageErrors);
  });

  test("a docs page renders its Markdown from the community's own folder", async ({ page }) => {
    const response = await page.goto(pagePath, { waitUntil: "domcontentloaded" });
    expect(response?.status()).toBe(200);
    await waitForApp(page);

    await expect(page.getByTestId("community-docs.page-heading").locator("h1")).toHaveText(
      pageTitle,
      { timeout: 15000 },
    );
    const body = page.getByTestId("community-docs.page-body");
    await expect(body).toContainText(pageDescription);
    await expect(body).toContainText(marker);
    await expect(body.getByRole("heading", { name: "Verification section" })).toBeVisible();
    await expect(body.getByRole("heading", { name: "Layout section" })).toBeVisible();
    await expect(body.getByRole("listitem")).toHaveText([
      "First documentation item",
      "Second documentation item",
    ]);
    await expect(body.getByRole("link", { name: "Example link" })).toHaveAttribute(
      "href",
      "https://example.com",
    );
    await expect(body).not.toContainText(otherMarker);
    await expect(page.getByTestId("community-docs.back-to-docs")).toHaveAttribute("href", docsPath);

    await page.getByTestId("community-docs.back-to-docs").click();
    await expect(page.getByTestId("community-docs.pages")).toBeVisible({ timeout: 15000 });
    expect(new URL(page.url()).pathname).toBe(docsPath);
    expectNoHydrationFailure(pageErrors);
  });

  test("a second community's docs page shows only that community's content", async ({ page }) => {
    const path = `/n/${otherWithDocs.slug}/docs/${COMMUNITY_DOCS_FIXTURES.otherPageSlug}`;
    const response = await page.goto(path, { waitUntil: "domcontentloaded" });
    expect(response?.status()).toBe(200);
    await waitForApp(page);

    const body = page.getByTestId("community-docs.page-body");
    await expect(body).toContainText(otherMarker, { timeout: 15000 });
    await expect(body).not.toContainText(marker);
    await expect(page.getByTestId("community-docs.page-heading")).toContainText(otherWithDocs.name);
    expectNoHydrationFailure(pageErrors);
  });

  test("the initial HTML of a docs page carries the content and its metadata", async ({
    request,
  }) => {
    const response = await request.get(pagePath);
    expect(response.status()).toBe(200);
    expect(response.headers()["content-type"]).toContain("text/html");
    const html = await response.text();

    expect(renderedMarkup(html)).toContain(marker);
    expect(renderedMarkup(html)).toContain("Verification section");
    expect(html).not.toContain(otherMarker);

    const title = documentTitle(html);
    expect(title).toContain(`${pageTitle} · ${withDocs.name}`);
    expect(metaContent(html, "property", "og:title")).toBe(title);
    expect(metaContent(html, "name", "twitter:title")).toBe(title);
    expect(metaContent(html, "name", "description")).toBe(pageDescription);
    expect(metaContent(html, "property", "og:description")).toBe(pageDescription);
    expect(metaContent(html, "name", "twitter:description")).toBe(pageDescription);
    expect(metaContent(html, "property", "og:url")).toBe(`${origin}${pagePath}`);
  });

  test("the initial HTML of the docs listing carries the content and its metadata", async ({
    request,
  }) => {
    const response = await request.get(docsPath);
    expect(response.status()).toBe(200);
    const html = await response.text();

    expect(renderedMarkup(html)).toContain(pageTitle);
    expect(html).not.toContain(otherMarker);

    const title = documentTitle(html);
    expect(title).toContain(`${withDocs.name} · Docs`);
    expect(metaContent(html, "property", "og:title")).toBe(title);
    expect(metaContent(html, "name", "twitter:title")).toBe(title);
    const description = metaContent(html, "name", "description");
    expect(description).toBeTruthy();
    expect(description).toContain(withDocs.name);
    expect(metaContent(html, "property", "og:description")).toBe(description);
    expect(metaContent(html, "property", "og:url")).toBe(`${origin}${docsPath}`);
  });

  test("missing communities, pages and docs answer 404 with the docs not-found view", async ({
    page,
  }) => {
    await expectNotFound(page, "/n/community-docs-496-missing/docs", pageErrors);
    await expectNotFound(page, `${docsPath}/no-such-page`, pageErrors);
    await expectNotFound(page, `/n/${withoutDocs.slug}/docs`, pageErrors);
    await expectNotFound(
      page,
      `/n/${withoutDocs.slug}/docs/${COMMUNITY_DOCS_FIXTURES.pageSlug}`,
      pageErrors,
    );
    await expectNotFound(
      page,
      `/n/${otherWithDocs.slug}/docs/${COMMUNITY_DOCS_FIXTURES.pageSlug}`,
      pageErrors,
    );
    await expectNotFound(page, `${docsPath}/${COMMUNITY_DOCS_FIXTURES.otherPageSlug}`, pageErrors);
  });

  test("the not-found view links back to the community", async ({ page }) => {
    await expectNotFound(page, `${docsPath}/no-such-page`, pageErrors);
    await expect(page.getByTestId("community-docs.not-found-back")).toHaveAttribute(
      "href",
      `/n/${withDocs.slug}`,
    );
  });

  test("the community page links to docs only when the community has docs", async ({ page }) => {
    await page.goto(`/n/${withDocs.slug}`, { waitUntil: "domcontentloaded" });
    await waitForApp(page);
    const link = page.getByTestId("node-page.docs");
    await expect(link).toBeVisible({ timeout: 15000 });
    await expect(link).toHaveAttribute("href", docsPath);
    await link.click();
    await expect(page.getByTestId("community-docs.pages")).toBeVisible({ timeout: 15000 });
    expect(new URL(page.url()).pathname).toBe(docsPath);

    await page.goto(`/n/${otherWithDocs.slug}`, { waitUntil: "domcontentloaded" });
    await waitForApp(page);
    await expect(page.getByTestId("node-page.docs")).toHaveAttribute(
      "href",
      `/n/${otherWithDocs.slug}/docs`,
      { timeout: 15000 },
    );

    await page.goto(`/n/${withoutDocs.slug}`, { waitUntil: "domcontentloaded" });
    await waitForApp(page);
    await expect(page.getByTestId("node-page.header")).toBeVisible({ timeout: 15000 });
    await page.waitForLoadState("networkidle");
    await expect(page.getByTestId("node-page.docs")).toHaveCount(0);
    expectNoHydrationFailure(pageErrors);
  });

  test.describe("at 375px", () => {
    test.use({ viewport: { width: 375, height: 800 } });

    test("the listing fits without horizontal scrolling", async ({ page }) => {
      await page.goto(docsPath, { waitUntil: "domcontentloaded" });
      await waitForApp(page);
      await expect(page.getByTestId("community-docs.pages")).toBeVisible({ timeout: 15000 });

      expectLayoutWithinViewport(await inspectLayout(page, "community-docs.heading"), "heading");
      expectLayoutWithinViewport(await inspectLayout(page, "community-docs.pages"), "entries");
      await expectClearOfPinnedChrome(page, {
        topTestId: "community-docs.heading",
        bottomTestId: "community-docs.pages",
      });
      expectNoHydrationFailure(pageErrors);
    });

    test("a docs page wraps long text and keeps wide blocks in their own scroll area", async ({
      page,
    }) => {
      await page.goto(pagePath, { waitUntil: "domcontentloaded" });
      await waitForApp(page);
      const body = page.getByTestId("community-docs.page-body");
      await expect(body).toContainText(marker, { timeout: 15000 });
      await expect(body).toContainText("https://example.com/aaaaaaaaaaaaaaaa");

      expectLayoutWithinViewport(
        await inspectLayout(page, "community-docs.page-heading"),
        "page title",
      );
      const layout = await inspectLayout(page, "community-docs.page-body");
      expectLayoutWithinViewport(layout, "page body");
      const tags = layout.wideBlocks.map((block) => block.tag);
      expect(tags).toContain("TABLE");
      expect(tags).toContain("PRE");
      test.info().annotations.push({
        type: "wide-blocks",
        description: layout.wideBlocks
          .map((block) => `${block.tag}: ${block.fits ? "fits" : "scrolls in its container"}`)
          .join(", "),
      });
      await expectClearOfPinnedChrome(page, {
        topTestId: "community-docs.page-heading",
        bottomTestId: "community-docs.page-body",
      });
      expectNoHydrationFailure(pageErrors);
    });

    test("the community page keeps the docs link clear of its sibling buttons", async ({
      page,
    }) => {
      await page.goto(`/n/${withDocs.slug}`, { waitUntil: "domcontentloaded" });
      await waitForApp(page);
      const link = page.getByTestId("node-page.docs");
      await expect(link).toBeVisible({ timeout: 15000 });
      await link.scrollIntoViewIfNeeded();

      const widths = await page.evaluate(() => ({
        viewport: document.documentElement.clientWidth,
        document: document.documentElement.scrollWidth,
        body: document.body.scrollWidth,
      }));
      expect(widths.document, "document scrollWidth").toBeLessThanOrEqual(widths.viewport);
      expect(widths.body, "body scrollWidth").toBeLessThanOrEqual(widths.viewport);

      const arrangement = await page.evaluate(() => {
        const docs = document.querySelector('[data-testid="node-page.docs"]');
        const container = docs?.parentElement;
        if (!docs || !container) throw new Error("docs link missing");
        const viewport = document.documentElement.clientWidth;
        const controls = [...container.querySelectorAll("a, button")].filter((element) => {
          const rect = element.getBoundingClientRect();
          const style = getComputedStyle(element);
          return rect.width > 0 && rect.height > 0 && style.visibility !== "hidden";
        });
        const name = (element: Element) => element.textContent?.trim() || element.tagName;
        const rects = controls.map((element) => ({
          name: name(element),
          rect: element.getBoundingClientRect(),
        }));
        const overlapping: string[] = [];
        for (let first = 0; first < rects.length; first++) {
          for (let second = first + 1; second < rects.length; second++) {
            const a = rects[first].rect;
            const b = rects[second].rect;
            if (
              a.left < b.right - 1 &&
              b.left < a.right - 1 &&
              a.top < b.bottom - 1 &&
              b.top < a.bottom - 1
            ) {
              overlapping.push(`${rects[first].name} / ${rects[second].name}`);
            }
          }
        }
        const own = docs.getBoundingClientRect();
        const containerRect = container.getBoundingClientRect();
        const hit = document.elementFromPoint(own.left + own.width / 2, own.top + own.height / 2);
        return {
          controls: controls.length,
          overlapping,
          viewport,
          left: own.left,
          right: own.right,
          outsideContainer: rects
            .filter(
              ({ rect }) =>
                rect.left < containerRect.left - 1 || rect.right > containerRect.right + 1,
            )
            .map(({ name: label }) => label),
          labelClipped: docs.scrollWidth > docs.clientWidth + 1,
          covered: !(hit && docs.contains(hit)),
        };
      });

      test.info().annotations.push({
        type: "header-controls",
        description: `${arrangement.controls} controls checked for overlap`,
      });
      expect(arrangement.controls).toBeGreaterThanOrEqual(1);
      expect(arrangement.left).toBeGreaterThanOrEqual(0);
      expect(arrangement.right).toBeLessThanOrEqual(arrangement.viewport);
      expect(arrangement.overlapping, "controls overlapping each other").toEqual([]);
      expect(arrangement.outsideContainer, "controls outside their header").toEqual([]);
      expect(arrangement.labelClipped, "the Docs label is clipped").toBe(false);
      expect(arrangement.covered, "the Docs link is covered by another element").toBe(false);
      expectNoHydrationFailure(pageErrors);
    });
  });
});
