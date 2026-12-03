import { afterAll, describe, expect, it } from "vitest";
import { activateTestNode, getPluginClient, orgContext, teardown } from "../setup";

afterAll(teardown);

type Overrides = {
  title?: string;
  status?: "draft" | "published" | "cancelled";
  publishedAt?: string;
};

async function community({
  listed = true,
  parentPlaceId,
}: {
  listed?: boolean;
  parentPlaceId?: string;
} = {}) {
  const slug = `links-${crypto.randomUUID().slice(0, 8)}`;
  const { node, place } = await activateTestNode({
    slug,
    name: slug,
    kind: "city",
    orgId: `org-${slug}`,
    parentPlaceId,
  });
  const owner = await getPluginClient(orgContext(`owner-${slug}`, `org-${slug}`));
  const publishProfile = (published: boolean) =>
    owner.saveDiscoveryProfile({
      nodeId: node.id,
      summary: "A community",
      location: "",
      region: "",
      latitude: null,
      longitude: null,
      channels: [],
      published,
    });
  await publishProfile(listed);
  const event = (url: string, overrides: Overrides = {}) => ({
    ownerNodeId: node.id,
    nodeIds: [node.id],
    kind: "event" as const,
    title: "Meetup",
    summary: "Meet the builders",
    url,
    source: "Community",
    publishedAt: "2026-01-01T00:00:00Z",
    startsAt: "2099-02-01T12:00:00Z",
    endsAt: "2099-02-01T13:00:00Z",
    timezone: "UTC",
    venue: "Town Hall",
    status: "published" as const,
    ...overrides,
  });
  const save = (url: string, overrides?: Overrides) =>
    owner.saveDiscoveryActivity(event(url, overrides));
  return { node, place, owner, event, save, publishProfile };
}

const freshLink = () => `https://luma.com/meetup-${crypto.randomUUID()}`;

const takenElsewhere = {
  code: "BAD_REQUEST",
  message: expect.stringMatching(/^Another community's event already uses this link/),
};

describe("event links across communities", () => {
  it.each([
    ["a draft", { status: "draft" as const }],
    ["a scheduled event", { publishedAt: "2099-01-01T00:00:00Z" }],
  ])("are not held by %s", async (_label, overrides) => {
    const first = await community();
    const second = await community();
    const link = freshLink();
    await first.save(link, overrides);

    await expect(second.save(`${link}?utm_source=x`)).resolves.toMatchObject({ url: link });
  });

  it("are not held by a community whose page is unpublished", async () => {
    const hidden = await community({ listed: false });
    const second = await community();
    const link = freshLink();
    await hidden.save(link);

    await expect(second.save(link)).resolves.toMatchObject({ url: link });
  });

  it.each(["published", "cancelled"] as const)("are held by a public %s event", async (status) => {
    const first = await community();
    const second = await community();
    const link = freshLink();
    await first.save(link, { title: "Their title", status });

    await expect(second.save(link)).rejects.toMatchObject(takenElsewhere);
    const own = await second.save(freshLink());
    await expect(
      second.owner.saveDiscoveryActivity({ ...second.event(link), id: own.id }),
    ).rejects.toMatchObject(takenElsewhere);
  });

  it("can be drafted while held elsewhere, but not published", async () => {
    const first = await community();
    const second = await community();
    const link = freshLink();
    await first.save(link);

    const draft = await second.save(link, { status: "draft" });
    await expect(
      second.owner.saveDiscoveryActivity({ ...second.event(link), id: draft.id }),
    ).rejects.toMatchObject(takenElsewhere);
  });

  it("stay editable on an event that is already public", async () => {
    const earlier = await community({ listed: false });
    const second = await community();
    const link = freshLink();
    await earlier.save(link);
    const ours = await second.save(link);
    await earlier.publishProfile(true);
    const edit = (overrides: Overrides) =>
      second.owner.saveDiscoveryActivity({ ...second.event(link, overrides), id: ours.id });

    await expect(edit({ title: "Fixed typo" })).resolves.toMatchObject({ title: "Fixed typo" });
    await expect(edit({ status: "cancelled" })).resolves.toMatchObject({ status: "cancelled" });
    await edit({ status: "draft" });
    await expect(edit({ status: "published" })).rejects.toMatchObject(takenElsewhere);
  });

  it("show each community its own event when two public ones share a link", async () => {
    const parent = await community();
    const child = await community({ listed: false, parentPlaceId: parent.place.id });
    const link = freshLink();
    await child.save(link, { title: "Child copy" });
    await parent.save(link, { title: "Parent copy" });
    await child.publishProfile(true);

    const titles = async (nodeId: string) =>
      (await parent.owner.getDiscoveryNode({ nodeId }))?.events.map((event) => event.title);
    expect(await titles(parent.node.id)).toEqual(["Parent copy"]);
    expect(await titles(child.node.id)).toEqual(["Child copy"]);
  });

  it("stay unique inside one community, drafts included", async () => {
    const { save } = await community();
    const link = freshLink();
    await save(link, { title: "First meetup", status: "draft" });

    await expect(save(link, { title: "Second meetup" })).rejects.toMatchObject({
      code: "BAD_REQUEST",
      message: expect.stringMatching(/^"First meetup" already uses this link/),
    });
  });
});
