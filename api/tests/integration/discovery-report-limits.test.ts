import { afterAll, afterEach, describe, expect, it, vi } from "vitest";
import { activateTestNode, authedContext, getPluginClient, orgContext, teardown } from "../setup";

afterAll(teardown);
afterEach(() => vi.restoreAllMocks());

async function publishedCommunities(count: number) {
  return Promise.all(
    Array.from({ length: count }, async () => {
      const slug = `limits-${crypto.randomUUID().slice(0, 8)}`;
      const { node } = await activateTestNode({
        slug,
        name: slug,
        kind: "city",
        orgId: `org-${slug}`,
      });
      const owner = await getPluginClient(orgContext(`owner-${slug}`, `org-${slug}`));
      await owner.saveDiscoveryProfile({
        nodeId: node.id,
        summary: "A community",
        location: "",
        region: "",
        latitude: null,
        longitude: null,
        channels: [],
        published: true,
      });
      return node.id;
    }),
  );
}

const visitor = (address: string, context: Record<string, unknown> = {}) =>
  getPluginClient({ ...context, reqHeaders: { "x-real-ip": address } });

const send = (
  client: Awaited<ReturnType<typeof getPluginClient>>,
  targetId: string,
  token = crypto.randomUUID(),
) => client.reportDiscoveryContent({ targetId, kind: "profile", reason: "Please review", token });

const limited = { code: "TOO_MANY_REQUESTS" };

describe("discovery report limits", () => {
  it("limits one sender on one target without blocking anyone else", async () => {
    const [target] = await publishedCommunities(1);
    const flooder = await visitor("198.51.100.1");
    for (let index = 0; index < 3; index++) await send(flooder, target!);
    await expect(send(flooder, target!)).rejects.toMatchObject(limited);

    for (let index = 0; index < 25; index++)
      await send(await visitor(`203.0.113.${index + 1}`), target!);
    await expect(send(await visitor("192.0.2.1"), target!)).resolves.toEqual({ success: true });
  });

  it("limits one sender across targets, whatever token it sends", async () => {
    const targets = await publishedCommunities(8);
    const flooder = await visitor("198.51.100.2");
    for (let index = 0; index < 20; index++) await send(flooder, targets[index % 7]!);
    await expect(send(flooder, targets[7]!)).rejects.toMatchObject(limited);
    await expect(send(await visitor("198.51.100.3"), targets[7]!)).resolves.toEqual({
      success: true,
    });
  });

  it("lets the sender report again after an hour", async () => {
    const [target] = await publishedCommunities(1);
    const sender = await visitor("198.51.100.4");
    for (let index = 0; index < 3; index++) await send(sender, target!);
    await expect(send(sender, target!)).rejects.toMatchObject(limited);
    vi.spyOn(Date, "now").mockReturnValue(Date.now() + 61 * 60_000);
    await expect(send(sender, target!)).resolves.toEqual({ success: true });
  });

  it("accepts a repeated submission once without spending the allowance", async () => {
    const [target] = await publishedCommunities(1);
    const sender = await visitor("198.51.100.5");
    const token = crypto.randomUUID();
    for (let index = 0; index < 5; index++) await send(sender, target!, token);
    for (let index = 0; index < 2; index++) await send(sender, target!);
    await expect(send(sender, target!)).rejects.toMatchObject(limited);
    await expect(send(sender, target!, token)).resolves.toEqual({ success: true });
  });

  it("follows a signed-in sender across networks", async () => {
    const [target] = await publishedCommunities(1);
    const account = authedContext("report-account");
    for (let index = 0; index < 3; index++)
      await send(await visitor(`203.0.113.${100 + index}`, account), target!);
    await expect(send(await visitor("203.0.113.200", account), target!)).rejects.toMatchObject(
      limited,
    );
    await expect(
      send(await visitor("203.0.113.200", authedContext("another-account")), target!),
    ).resolves.toEqual({ success: true });
  });

  it("does not let new accounts on one network reset the limit", async () => {
    const [target] = await publishedCommunities(1);
    for (let index = 0; index < 3; index++)
      await send(await visitor("198.51.100.6", authedContext(`sybil-${index}`)), target!);
    await expect(
      send(await visitor("198.51.100.6", authedContext("sybil-new")), target!),
    ).rejects.toMatchObject(limited);
  });

  it("ignores the account of an anonymous session", async () => {
    const [target] = await publishedCommunities(1);
    const guest = { userId: "guest", user: { id: "guest", isAnonymous: true } };
    for (let index = 0; index < 3; index++)
      await send(await visitor(`198.51.100.${20 + index}`, guest), target!);
    await expect(send(await visitor("198.51.100.30", guest), target!)).resolves.toEqual({
      success: true,
    });
  });

  it("never returns who sent a report", async () => {
    const [target] = await publishedCommunities(1);
    await send(await visitor("198.51.100.7", authedContext("private-sender")), target!);
    const admin = await getPluginClient(authedContext("limits-admin", "admin"));
    const queued = (await admin.listDiscoveryReportQueue({ limit: 100 })).groups.find(
      (group) => group.targetId === target,
    )!;
    const listed = await admin.listDiscoveryReports({ resolved: false, targetId: target });
    for (const report of [queued.reports[0]!, listed.reports[0]!])
      expect(Object.keys(report).sort()).toEqual([
        "createdAt",
        "id",
        "kind",
        "note",
        "reason",
        "resolved",
        "targetId",
      ]);
  });
});
