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

it("keeps existing bindings and reserves only the routed ones", async () => {
  dir = mkdtempSync(join(tmpdir(), "api-hostname-reservation-"));
  const storage = getMigrationStorage("api");
  const { migrations } = await Effect.runPromise(loadMigrations);
  const index = migrations.findIndex(({ tag }) => tag.endsWith("verified-hostname-reservation"));
  const driver = await createDatabaseDriver(`pglite:${dir}`, SCHEMA);
  try {
    const run = (upTo: number) =>
      Effect.runPromise(migrate(driver.db, migrations.slice(0, upTo), storage, SCHEMA));
    await run(index);
    for (const [id, account] of [
      ["00000000-0000-4000-8000-000000000001", "first.near"],
      ["00000000-0000-4000-8000-000000000002", "second.near"],
    ])
      await driver.db.execute(
        sql`INSERT INTO tenants (id, name, account_id) VALUES (${id}, ${account}, ${account})`,
      );
    const bind = (tenant: 1 | 2, hostname: string, verified: boolean) =>
      driver.db.execute(
        sql`INSERT INTO domain_bindings (tenant_id, hostname, is_verified, verification_token)
            VALUES (${`00000000-0000-4000-8000-00000000000${tenant}`}, ${hostname}, ${verified}, 'token')`,
      );
    await bind(1, "pending.org", false);
    await bind(1, "live.org", true);
    await expect(bind(2, "pending.org", false)).rejects.toThrow();

    await run(index + 1);

    await bind(2, "pending.org", false);
    await bind(2, "live.org", false);
    await expect(bind(2, "live.org", true)).rejects.toThrow();
    await expect(bind(1, "pending.org", false)).rejects.toThrow();
    await bind(1, "alias", false);
    await expect(bind(2, "alias", false)).rejects.toThrow();
  } finally {
    await driver.close();
  }
});
