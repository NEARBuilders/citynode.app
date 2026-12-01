import {
  existsSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  rmdirSync,
  unlinkSync,
  writeFileSync,
} from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

export const COMMUNITY_DOCS_FIXTURE_SOURCE = fileURLToPath(
  new URL("../fixtures/community-docs", import.meta.url),
);

export const COMMUNITY_DOCS_FIXTURES = {
  nodeId: "00000496-0000-4000-8000-000000000001",
  otherNodeId: "00000496-0000-4000-8000-000000000002",
  pageSlug: "ci-docs-verification-guide",
  pageTitle: "CI Docs Verification Guide",
  pageDescription: "This is a temporary test-only document for Issue #496.",
  marker: "COMMUNITY_DOCS_REAL_HOST_VERIFIED_496",
  otherPageSlug: "other-community-note",
  otherPageTitle: "Other Community Note",
  otherMarker: "OTHER_COMMUNITY_DOCS_MARKER_496",
};

const NODE_ID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
const PAGE_FILENAME = /^(?:\d+-)?[a-z0-9]+(?:-[a-z0-9]+)*\.txt$/;

function planFixtures(sourceRoot, targetRoot) {
  const planned = [];
  for (const folder of readdirSync(sourceRoot, { withFileTypes: true })) {
    if (!folder.isDirectory()) continue;
    if (!NODE_ID.test(folder.name)) {
      throw new Error(`community docs fixture folder is not a node id: ${folder.name}`);
    }
    for (const file of readdirSync(path.join(sourceRoot, folder.name))) {
      if (!PAGE_FILENAME.test(file)) {
        throw new Error(`community docs fixture is not a valid page file: ${folder.name}/${file}`);
      }
      planned.push({
        dir: path.join(targetRoot, folder.name),
        file: path.join(targetRoot, folder.name, file),
        content: readFileSync(path.join(sourceRoot, folder.name, file)),
      });
    }
  }
  return planned;
}

export function installCommunityDocsFixtures({
  repoRoot,
  sourceRoot = COMMUNITY_DOCS_FIXTURE_SOURCE,
  log = () => {},
  fileSystem = {},
}) {
  const io = { mkdirSync, writeFileSync, ...fileSystem };
  const targetRoot = path.join(repoRoot, "ui", "src", "content", "communities");
  const planned = planFixtures(sourceRoot, targetRoot);

  for (const item of planned) {
    if (existsSync(item.file) && !readFileSync(item.file).equals(item.content)) {
      throw new Error(
        `refusing to overwrite ${item.file}: it already exists with different content`,
      );
    }
  }

  const installed = [];
  const dirs = new Set();
  let inFlight = null;
  let cleaned = false;

  const cleanup = () => {
    if (cleaned) return;
    cleaned = true;
    if (inFlight) {
      try {
        unlinkSync(inFlight);
      } catch {}
      inFlight = null;
    }
    for (const item of installed) {
      try {
        if (readFileSync(item.file).equals(item.content)) unlinkSync(item.file);
      } catch {}
    }
    for (const dir of dirs) {
      try {
        rmdirSync(dir);
      } catch {}
    }
    log("removed community docs fixture pages");
  };

  try {
    io.mkdirSync(targetRoot, { recursive: true });
    for (const item of planned) {
      if (!existsSync(item.dir)) {
        io.mkdirSync(item.dir, { recursive: true });
        dirs.add(item.dir);
      }
      if (existsSync(item.file)) {
        dirs.add(item.dir);
        installed.push(item);
        continue;
      }
      dirs.add(item.dir);
      inFlight = item.file;
      try {
        io.writeFileSync(item.file, item.content, { flag: "wx" });
      } catch (error) {
        if (error?.code === "EEXIST") inFlight = null;
        throw error;
      }
      inFlight = null;
      installed.push(item);
    }
  } catch (error) {
    cleanup();
    throw error;
  }
  log(`installed ${installed.length} community docs fixture page(s) under ${targetRoot}`);

  return { cleanup, files: installed.map((item) => item.file), targetRoot };
}
