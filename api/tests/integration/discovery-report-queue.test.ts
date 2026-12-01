import { afterAll, expect, it } from "vitest";
import { activateTestNode, authedContext, getPluginClient, orgContext, teardown } from "../setup";

afterAll(teardown);

async function publishedCommunity(index: number) {
  const slug = `queue-city-${index}`;
  const { node } = await activateTestNode({ slug, name: slug, kind: "city", orgId: `org-${slug}` });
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
}

let address = 0;
async function report(targetId: string, reason: string) {
  address += 1;
  const sender = await getPluginClient({
    reqHeaders: { "x-real-ip": `10.${Math.floor(address / 250)}.${address % 250}.1` },
  });
  await sender.reportDiscoveryContent({
    targetId,
    kind: "profile",
    reason,
    token: crypto.randomUUID(),
  });
}

it("keeps every report reachable however many arrive after it", async () => {
  const admin = await getPluginClient(authedContext("queue-admin", "admin"));
  const targets: string[] = [];
  for (let index = 0; index < 5; index++) targets.push(await publishedCommunity(index));
  const [genuine, ...flooded] = targets;

  await report(genuine!, "Genuine report");
  for (let index = 0; index < 220; index++)
    await report(flooded[index % flooded.length]!, `Junk report ${index}`);

  const first = await admin.listDiscoveryReportQueue({ limit: 2 });
  expect(first.groups).toHaveLength(2);
  expect(first.groups[0]).toMatchObject({
    targetId: genuine,
    count: 1,
    reports: [{ reason: "Genuine report" }],
  });
  expect(first.groups[1]).toMatchObject({ targetId: flooded[0], count: 55 });
  expect(first.groups[1]!.reports.map((r) => r.reason)).toEqual(
    [0, 4, 8, 12, 16].map((index) => `Junk report ${index}`),
  );

  const groups = [...first.groups];
  let cursor = first.nextCursor;
  while (cursor) {
    const page = await admin.listDiscoveryReportQueue({ limit: 2, cursor });
    groups.push(...page.groups);
    cursor = page.nextCursor;
  }
  expect(groups.map((group) => group.targetId)).toEqual(targets);
  expect(groups.reduce((sum, group) => sum + group.count, 0)).toBe(221);

  const reasons: string[] = [];
  let next: string | null | undefined;
  do {
    const page = await admin.listDiscoveryReports({
      resolved: false,
      targetId: flooded[0],
      limit: 20,
      cursor: next ?? undefined,
    });
    reasons.push(...page.reports.map((r) => r.reason));
    next = page.nextCursor;
  } while (next);
  expect(reasons).toEqual(Array.from({ length: 55 }, (_, index) => `Junk report ${index * 4}`));

  await admin.moderateDiscoveryReport({
    reportId: first.groups[0]!.reports[0]!.id,
    action: "dismiss",
    note: "Checked",
  });
  const after = await admin.listDiscoveryReportQueue({});
  expect(after.groups.map((group) => group.targetId)).toEqual(flooded);
  expect(after.nextCursor).toBeNull();
  expect((await admin.listDiscoveryReports({ resolved: true })).reports).toEqual([
    expect.objectContaining({ reason: "Genuine report", note: "Checked", resolved: true }),
  ]);
}, 120_000);

it("shows the report queue to platform admins only", async () => {
  const anonymous = await getPluginClient();
  const member = await getPluginClient(authedContext("queue-member"));
  const curator = await getPluginClient(authedContext("queue-curator"));
  const admin = await getPluginClient(authedContext("queue-admin", "admin"));
  await admin.setDiscoveryCurator({ userId: "queue-curator", enabled: true });

  await expect(anonymous.listDiscoveryReportQueue({})).rejects.toMatchObject({
    code: "UNAUTHORIZED",
  });
  await expect(anonymous.listDiscoveryReports({ resolved: false })).rejects.toMatchObject({
    code: "UNAUTHORIZED",
  });
  for (const client of [member, curator]) {
    await expect(client.listDiscoveryReportQueue({})).rejects.toMatchObject({ code: "FORBIDDEN" });
    await expect(client.listDiscoveryReports({ resolved: true })).rejects.toMatchObject({
      code: "FORBIDDEN",
    });
  }
  await expect(admin.listDiscoveryReportQueue({ cursor: "-1" })).rejects.toMatchObject({
    code: "BAD_REQUEST",
  });
});
