import { createHash } from "node:crypto";
import type { ORPCError } from "@orpc/server";
import { Effect, Layer } from "effect";
import { PluginIdTag } from "every-plugin";
import { afterEach, describe, expect, it } from "vitest";
import type { Database, DatabaseError } from "@/db";
import { DatabaseLive, DatabaseTag } from "@/db/layer";
import { discoveryProfiles, discoveryReports, nodes, places, tenants } from "@/db/schema";
import { DiscoveryLive, type DiscoveryService, DiscoveryTag } from "@/services/discovery";
import { createServiceHarness, createTempDb } from "./test-harness";

const SENDER = { network: "203.0.113.7", userId: "user-1" };

let cleanup: (() => void) | null = null;
afterEach(() => {
  cleanup?.();
  cleanup = null;
});

function database() {
  const temp = createTempDb("api-report-sender-");
  cleanup = temp.cleanup;
  return temp.url;
}

const layerFor = (url: string, reportSenderSecret?: string) => {
  const db = DatabaseLive(url);
  return Layer.mergeAll(DiscoveryLive({ reportSenderSecret }).pipe(Layer.provide(db)), db).pipe(
    Layer.provide(Layer.succeed(PluginIdTag, "api")),
  ) as Layer.Layer<DiscoveryTag | DatabaseTag, DatabaseError, never>;
};

const { run } = createServiceHarness<
  { discovery: DiscoveryService; db: Database },
  DiscoveryTag | DatabaseTag,
  DatabaseError,
  ORPCError<string, unknown>
>(
  Effect.gen(function* () {
    return { discovery: yield* DiscoveryTag, db: yield* DatabaseTag };
  }),
);

async function publishedCommunity(db: Database) {
  const [place] = await db.insert(places).values({ slug: "sender-city", name: "City" }).returning();
  const [tenant] = await db
    .insert(tenants)
    .values({ accountId: "sender.near", name: "Sender city" })
    .returning();
  const [node] = await db
    .insert(nodes)
    .values({ tenantId: tenant!.id, placeId: place!.id })
    .returning();
  await db.insert(discoveryProfiles).values({
    nodeId: node!.id,
    data: {
      nodeId: node!.id,
      summary: "",
      location: "",
      region: "",
      latitude: null,
      longitude: null,
      channels: [],
      published: true,
    },
  });
  return node!.id;
}

async function storedSenders(secrets: (string | undefined)[]) {
  const url = database();
  const targetId = await run(layerFor(url), ({ db }) => publishedCommunity(db));
  for (const secret of secrets)
    await run(layerFor(url, secret), ({ discovery }) =>
      discovery.report(
        { targetId, kind: "profile", reason: "Please review", token: crypto.randomUUID() },
        SENDER,
      ),
    );
  return run(layerFor(url), async ({ db }) =>
    db
      .select({ network: discoveryReports.senderNetwork, user: discoveryReports.senderUser })
      .from(discoveryReports)
      .orderBy(discoveryReports.createdAt),
  );
}

const unkeyed = [
  SENDER.network,
  `network:${SENDER.network}`,
  `discovery-report-sender:network:${SENDER.network}`,
  SENDER.userId,
  `user:${SENDER.userId}`,
  `discovery-report-sender:user:${SENDER.userId}`,
].map((value) => createHash("sha256").update(value).digest("hex"));

describe("stored report senders", () => {
  it("cannot be matched against a hash computed without the key", async () => {
    const [row] = await storedSenders(["server-secret"]);

    for (const stored of [row!.network, row!.user]) {
      expect(stored).toMatch(/^[0-9a-f]{64}$/);
      expect(unkeyed).not.toContain(stored);
    }
  });

  it("stay the same across restarts with one secret and differ between secrets", async () => {
    const [first, restarted, rotated] = await storedSenders([
      "server-secret",
      "server-secret",
      "rotated-secret",
    ]);

    expect(restarted).toEqual(first);
    expect(rotated!.network).not.toBe(first!.network);
    expect(rotated!.user).not.toBe(first!.user);
  });

  it("use a fresh random key when no secret is configured", async () => {
    const [first, second] = await storedSenders([undefined, ""]);

    expect(unkeyed).not.toContain(first!.network);
    expect(second!.network).not.toBe(first!.network);
    expect(second!.user).not.toBe(first!.user);
  });
});
