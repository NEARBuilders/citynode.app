import path from "node:path";
import { fileURLToPath } from "node:url";
import pg from "pg";
import { computeRegressionEnv, findRepoRoot } from "./regression-env.mjs";

function parsePostgresUrl(url) {
  const parsed = new URL(url);
  return {
    host: parsed.hostname,
    port: Number(parsed.port || "5432"),
    user: decodeURIComponent(parsed.username),
    password: decodeURIComponent(parsed.password),
    database: parsed.pathname.replace(/^\//, ""),
  };
}

function randomId() {
  return (
    globalThis.crypto?.randomUUID?.() ?? `${Date.now()}-${Math.random().toString(16).slice(2)}`
  );
}

export async function seedTenant(input) {
  const {
    subdomain,
    name,
    accountId,
    orgId = null,
    allowUiOverrides = true,
    allowBackendOverrides = false,
    allowSsr = false,
    ownerKind = "platform",
    status = "active",
  } = input;

  const root = findRepoRoot();
  if (!root) throw new Error("bos.config.json not found in any parent directory");
  const resolved = computeRegressionEnv({ repoRoot: root });
  const url = resolved.dbUrls.API_DATABASE_URL;
  if (!url) throw new Error("API_DATABASE_URL is not configured for this workspace");
  const target = parsePostgresUrl(url);

  const client = new pg.Client({
    host: target.host,
    port: target.port,
    user: target.user,
    password: target.password,
    database: target.database,
  });
  await client.connect();
  try {
    const located = await client.query(
      "SELECT table_schema FROM information_schema.tables WHERE table_name = 'tenants' AND table_schema NOT IN ('pg_catalog', 'information_schema') ORDER BY table_schema LIMIT 1",
    );
    const schema = located.rows[0]?.table_schema;
    if (!schema)
      throw new Error("tenants table not found in api database — did API migrations run?");
    await client.query(`SET search_path TO "${schema}", public`);

    const existing = await client.query(
      "SELECT id FROM tenants WHERE account_id = $1 AND deleted_at IS NULL LIMIT 1",
      [accountId],
    );
    if (existing.rows.length > 0) {
      const id = existing.rows[0].id;
      const binding = await client.query(
        "SELECT id FROM domain_bindings WHERE hostname = $1 LIMIT 1",
        [subdomain],
      );
      if (binding.rows.length === 0) {
        await client.query(
          "INSERT INTO domain_bindings (id, tenant_id, hostname, is_primary, is_verified, verification_token) VALUES ($1, $2, $3, true, true, $4)",
          [randomId(), id, subdomain, `regression-${randomId()}`],
        );
      }
      return { id, subdomain, accountId, orgId: null, reused: true };
    }

    const id = randomId();
    await client.query(
      "INSERT INTO tenants (id, account_id, org_id, name, status, owner_kind, allow_ui_overrides, allow_backend_overrides, allow_ssr) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9)",
      [
        id,
        accountId,
        orgId,
        name,
        status,
        ownerKind,
        allowUiOverrides,
        allowBackendOverrides,
        allowSsr,
      ],
    );
    await client.query(
      "INSERT INTO domain_bindings (id, tenant_id, hostname, is_primary, is_verified, verification_token) VALUES ($1, $2, $3, true, true, $4)",
      [randomId(), id, subdomain, `regression-${randomId()}`],
    );
    return { id, subdomain, accountId, orgId, reused: false };
  } finally {
    await client.end();
  }
}

export async function seedNode(input) {
  const { id: requestedId = null, tenantId, slug, name, kind = "city", parentId = null } = input;
  if (!tenantId) throw new Error("seedNode requires tenantId");
  if (!slug) throw new Error("seedNode requires slug");
  if (!name) throw new Error("seedNode requires name");

  const root = findRepoRoot();
  if (!root) throw new Error("bos.config.json not found in any parent directory");
  const resolved = computeRegressionEnv({ repoRoot: root });
  const url = resolved.dbUrls.API_DATABASE_URL;
  if (!url) throw new Error("API_DATABASE_URL is not configured for this workspace");
  const target = parsePostgresUrl(url);

  const client = new pg.Client({
    host: target.host,
    port: target.port,
    user: target.user,
    password: target.password,
    database: target.database,
  });
  await client.connect();
  try {
    const located = await client.query(
      "SELECT table_schema FROM information_schema.tables WHERE table_name = 'nodes' AND table_schema NOT IN ('pg_catalog', 'information_schema') ORDER BY table_schema LIMIT 1",
    );
    const schema = located.rows[0]?.table_schema;
    if (!schema) throw new Error("nodes table not found in api database — did API migrations run?");
    await client.query(`SET search_path TO "${schema}", public`);

    const existing = await client.query(
      "SELECT n.id FROM nodes n INNER JOIN places p ON p.id = n.place_id WHERE p.slug = $1 LIMIT 1",
      [slug],
    );
    if (existing.rows.length > 0) {
      if (requestedId && existing.rows[0].id !== requestedId) {
        throw new Error(
          `seedNode: slug "${slug}" already belongs to node ${existing.rows[0].id}, not the requested ${requestedId}`,
        );
      }
      return { id: existing.rows[0].id, slug, name, tenantId, reused: true };
    }

    const parentPlace = parentId
      ? (await client.query("SELECT place_id FROM nodes WHERE id = $1", [parentId])).rows[0]
          ?.place_id
      : null;
    const place = await client.query(
      "INSERT INTO places (slug, name, parent_id) VALUES ($1, $2, $3) ON CONFLICT (slug) DO UPDATE SET slug = EXCLUDED.slug RETURNING id",
      [slug, name, parentPlace ?? null],
    );
    const id = requestedId ?? randomId();
    await client.query(
      "INSERT INTO nodes (id, place_id, tenant_id, activated_at, metadata) VALUES ($1, $2, $3, now(), $4::jsonb)",
      [id, place.rows[0].id, tenantId, JSON.stringify({ kind })],
    );
    return { id, slug, name, tenantId, reused: false };
  } finally {
    await client.end();
  }
}

async function withApiTable(table, run) {
  const root = findRepoRoot();
  if (!root) throw new Error("bos.config.json not found in any parent directory");
  const resolved = computeRegressionEnv({ repoRoot: root });
  const url = resolved.dbUrls.API_DATABASE_URL;
  if (!url) throw new Error("API_DATABASE_URL is not configured for this workspace");
  const client = new pg.Client(parsePostgresUrl(url));
  await client.connect();
  try {
    const located = await client.query(
      "SELECT table_schema FROM information_schema.tables WHERE table_name = $1 AND table_schema NOT IN ('pg_catalog', 'information_schema') ORDER BY table_schema LIMIT 1",
      [table],
    );
    const schema = located.rows[0]?.table_schema;
    if (!schema)
      throw new Error(`${table} table not found in api database — did API migrations run?`);
    await client.query(`SET search_path TO "${schema}", public`);
    return await run(client);
  } finally {
    await client.end();
  }
}

export async function seedPlace(input) {
  const { slug, name, label = "city", latitude = null, longitude = null } = input;
  if (!slug) throw new Error("seedPlace requires slug");
  if (!name) throw new Error("seedPlace requires name");
  if ((latitude === null) !== (longitude === null)) {
    throw new Error("seedPlace requires both coordinates or neither");
  }
  return withApiTable("places", async (client) => {
    const existing = await client.query("SELECT id FROM places WHERE slug = $1 LIMIT 1", [slug]);
    if (existing.rows.length > 0) {
      return { id: existing.rows[0].id, slug, name, reused: true };
    }
    const id = randomId();
    await client.query(
      "INSERT INTO places (id, slug, name, label, latitude, longitude) VALUES ($1, $2, $3, $4, $5, $6)",
      [id, slug, name, label, latitude, longitude],
    );
    return { id, slug, name, reused: false };
  });
}

export async function seedDiscoveryProfile(input) {
  const { nodeId, published, latitude = null, longitude = null } = input;
  if (!nodeId) throw new Error("seedDiscoveryProfile requires nodeId");
  if ((latitude === null) !== (longitude === null))
    throw new Error("seedDiscoveryProfile requires both coordinates or neither");
  const data = {
    nodeId,
    summary: "",
    location: input.location ?? (latitude === null ? "" : "Regression City"),
    region: "",
    latitude,
    longitude,
    channels: [],
    published: Boolean(published),
  };
  return withApiTable("discovery_profiles", async (client) => {
    await client.query(
      "INSERT INTO discovery_profiles (node_id, data) VALUES ($1, $2::jsonb) ON CONFLICT (node_id) DO UPDATE SET data = EXCLUDED.data",
      [nodeId, JSON.stringify(data)],
    );
    return data;
  });
}

export async function seedDiscoveryActivity(input) {
  const { nodeId, title, status, startsAt, endsAt, luma } = input;
  if (!nodeId) throw new Error("seedDiscoveryActivity requires nodeId");
  const publishedAt = input.publishedAt ?? new Date(Date.now() - 60_000).toISOString();
  const id = randomId();
  const url = `https://example.com/regression/${id}`;
  const data = {
    id,
    ownerNodeId: nodeId,
    nodeIds: [nodeId],
    kind: "event",
    title,
    summary: "",
    url,
    source: luma ? "Luma · Regression" : "Regression",
    publishedAt,
    startsAt,
    endsAt,
    timezone: "UTC",
    venue: "Online",
    status,
    ...(luma
      ? {
          luma: {
            calendarId: "cal-regression",
            eventId: `evt-${id}`,
            ...luma,
          },
        }
      : {}),
  };
  return withApiTable("discovery_activities", async (client) => {
    await client.query(
      "INSERT INTO discovery_activities (id, owner_node_id, canonical_url, data) VALUES ($1, $2, $3, $4::jsonb)",
      [id, nodeId, url, JSON.stringify(data)],
    );
    return data;
  });
}

export async function seedNodeProposal(input) {
  const { slug, name, placeId, submitterAccountId, accountId, motivation } = input;
  if (!slug || !name) throw new Error("seedNodeProposal requires slug and name");
  const id = randomId();
  const payload = {
    ...(placeId ? { placeId } : {}),
    name,
    slug,
    motivation: motivation ?? "Monthly meetups",
    accountId: accountId ?? `${slug}.sputnik-dao.near`,
    submitterAccountId: submitterAccountId ?? `${slug}-lead.near`,
  };
  return withApiTable("proposals", async (client) => {
    await client.query(
      "INSERT INTO proposals (id, plugin_id, entity_id, payload, created_by) VALUES ($1, 'node', $2, $3, $4)",
      [id, slug, JSON.stringify(payload), payload.submitterAccountId],
    );
    await client.query(
      "INSERT INTO proposal_submissions (id, proposal_id, plugin_id, entity_id, submitted_by, source, payload) VALUES ($1, $2, 'node', $3, $4, '/apply', $5)",
      [randomId(), id, slug, payload.submitterAccountId, JSON.stringify(payload)],
    );
    return { id, ...payload };
  });
}

const thisFile = path.resolve(fileURLToPath(import.meta.url));
if (process.argv[1] && path.resolve(process.argv[1]) === thisFile) {
  const payload = process.argv[2];
  if (!payload) {
    console.error("usage: node tests/regression/lib/seed-tenant.mjs '<json>'");
    process.exit(1);
  }
  seedTenant(JSON.parse(payload))
    .then((result) => {
      console.log(JSON.stringify(result));
      process.exit(0);
    })
    .catch((error) => {
      console.error(`[seed-tenant] ${error instanceof Error ? error.message : String(error)}`);
      process.exit(1);
    });
}
