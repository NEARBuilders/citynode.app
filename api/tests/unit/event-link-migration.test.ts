import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { sql } from "drizzle-orm";
import { Effect } from "effect";
import { getMigrationStorage } from "everything-dev/db";
import { afterEach, expect, it } from "vitest";
import { createDatabaseDriver } from "@/db";
import { loadMigrations, migrate } from "@/db/migrate";

const SCHEMA = "plugin_api";
let dir: string | null = null;

afterEach(() => {
  if (dir) rmSync(dir, { recursive: true, force: true });
  dir = null;
});

it("keeps existing events and makes a manual link unique per community", async () => {
  dir = mkdtempSync(join(tmpdir(), "api-event-link-"));
  const storage = getMigrationStorage("api");
  const { migrations } = await Effect.runPromise(loadMigrations);
  const index = migrations.findIndex(({ tag }) => tag.endsWith("event-link-per-community"));
  const driver = await createDatabaseDriver(`pglite:${dir}`, SCHEMA);
  try {
    const run = (upTo: number) =>
      Effect.runPromise(migrate(driver.db, migrations.slice(0, upTo), storage, SCHEMA));
    await run(index);
    const nodeIds = [1, 2].map((n) => `00000000-0000-4000-8000-00000000000${n}`);
    for (const [position, nodeId] of nodeIds.entries()) {
      const placeId = `00000000-0000-4000-8000-00000000001${position}`;
      await driver.db.execute(
        sql`INSERT INTO places (id, slug, name) VALUES (${placeId}, ${`city-${position}`}, 'City')`,
      );
      await driver.db.execute(sql`INSERT INTO nodes (id, place_id) VALUES (${nodeId}, ${placeId})`);
    }
    const add = (node: number) =>
      driver.db.execute(
        sql`INSERT INTO discovery_activities (id, owner_node_id, canonical_url, data)
            VALUES (gen_random_uuid(), ${nodeIds[node]}, 'https://luma.com/night', '{}'::jsonb)`,
      );
    await add(0);
    await expect(add(1)).rejects.toThrow();

    await run(index + 1);

    await add(1);
    await expect(add(0)).rejects.toThrow();
    await expect(add(1)).rejects.toThrow();
  } finally {
    await driver.close();
  }
});
