import assert from "node:assert/strict";
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, it } from "node:test";
import {
  COMMUNITY_DOCS_FIXTURE_SOURCE,
  COMMUNITY_DOCS_FIXTURES,
  installCommunityDocsFixtures,
} from "./community-docs-fixtures.mjs";

const NODE_ID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;

let repoRoot;
let sourceRoot;
let contentRoot;

function writeSource(nodeId, file, content) {
  mkdirSync(path.join(sourceRoot, nodeId), { recursive: true });
  writeFileSync(path.join(sourceRoot, nodeId, file), content);
}

beforeEach(() => {
  const base = mkdtempSync(path.join(tmpdir(), "community-docs-fixtures-"));
  repoRoot = path.join(base, "repo");
  sourceRoot = path.join(base, "source");
  contentRoot = path.join(repoRoot, "ui", "src", "content", "communities");
  mkdirSync(contentRoot, { recursive: true });
  writeFileSync(path.join(contentRoot, ".gitkeep"), "");
  mkdirSync(sourceRoot, { recursive: true });
  writeSource(COMMUNITY_DOCS_FIXTURES.nodeId, "01-guide.txt", "# Guide\n\nBody.\n");
  writeSource(COMMUNITY_DOCS_FIXTURES.otherNodeId, "note.txt", "# Note\n");
});

afterEach(() => {
  rmSync(path.dirname(repoRoot), { recursive: true, force: true });
});

describe("community docs fixtures", () => {
  it("installs each page under its node id folder", () => {
    const { files, cleanup } = installCommunityDocsFixtures({ repoRoot, sourceRoot });
    try {
      assert.equal(files.length, 2);
      assert.equal(
        readFileSync(
          path.join(contentRoot, COMMUNITY_DOCS_FIXTURES.nodeId, "01-guide.txt"),
          "utf8",
        ),
        "# Guide\n\nBody.\n",
      );
    } finally {
      cleanup();
    }
  });

  it("removes only what it installed and keeps .gitkeep and other content", () => {
    const otherId = "11111111-1111-4111-8111-111111111111";
    mkdirSync(path.join(contentRoot, otherId));
    writeFileSync(path.join(contentRoot, otherId, "mine.txt"), "# Mine\n");

    const { cleanup } = installCommunityDocsFixtures({ repoRoot, sourceRoot });
    cleanup();

    assert.deepEqual(readdirSync(contentRoot).sort(), [".gitkeep", otherId]);
    assert.equal(readFileSync(path.join(contentRoot, otherId, "mine.txt"), "utf8"), "# Mine\n");
  });

  it("cleans up more than once without error", () => {
    const { cleanup } = installCommunityDocsFixtures({ repoRoot, sourceRoot });
    cleanup();
    cleanup();
    assert.deepEqual(readdirSync(contentRoot), [".gitkeep"]);
  });

  it("refuses to overwrite a different file at the same path", () => {
    const folder = path.join(contentRoot, COMMUNITY_DOCS_FIXTURES.nodeId);
    mkdirSync(folder);
    writeFileSync(path.join(folder, "01-guide.txt"), "# Someone else\n");

    assert.throws(
      () => installCommunityDocsFixtures({ repoRoot, sourceRoot }),
      /refusing to overwrite/,
    );
    assert.equal(readFileSync(path.join(folder, "01-guide.txt"), "utf8"), "# Someone else\n");
    assert.equal(existsSync(path.join(contentRoot, COMMUNITY_DOCS_FIXTURES.otherNodeId)), false);
  });

  it("adopts an identical leftover from a crashed run and removes it", () => {
    const folder = path.join(contentRoot, COMMUNITY_DOCS_FIXTURES.nodeId);
    mkdirSync(folder);
    writeFileSync(path.join(folder, "01-guide.txt"), "# Guide\n\nBody.\n");

    const { cleanup } = installCommunityDocsFixtures({ repoRoot, sourceRoot });
    cleanup();

    assert.deepEqual(readdirSync(contentRoot), [".gitkeep"]);
  });

  it("leaves a fixture file alone if it changed while the stack ran", () => {
    const { cleanup } = installCommunityDocsFixtures({ repoRoot, sourceRoot });
    const edited = path.join(contentRoot, COMMUNITY_DOCS_FIXTURES.nodeId, "01-guide.txt");
    writeFileSync(edited, "# Edited by a person\n");
    cleanup();

    assert.equal(readFileSync(edited, "utf8"), "# Edited by a person\n");
  });

  it("rejects source folders that are not node ids and files that are not pages", () => {
    writeSource("not-a-node-id", "page.txt", "# Page\n");
    assert.throws(() => installCommunityDocsFixtures({ repoRoot, sourceRoot }), /not a node id/);
    rmSync(path.join(sourceRoot, "not-a-node-id"), { recursive: true });

    writeSource(COMMUNITY_DOCS_FIXTURES.nodeId, "Bad Name.md", "# Page\n");
    assert.throws(
      () => installCommunityDocsFixtures({ repoRoot, sourceRoot }),
      /not a valid page file/,
    );
  });
});

function diskFull(message = "ENOSPC: no space left on device") {
  return Object.assign(new Error(message), { code: "ENOSPC" });
}

function faultyFileSystem({ failOnWrite, leavePartial = false, beforeFailure, failOnMkdir } = {}) {
  const written = [];
  const flags = [];
  let writes = 0;
  let mkdirs = 0;
  return {
    written,
    flags,
    mkdirSync(directory, options) {
      mkdirs += 1;
      if (mkdirs === failOnMkdir) throw diskFull("EACCES: permission denied");
      return mkdirSync(directory, options);
    },
    writeFileSync(file, content, options) {
      writes += 1;
      flags.push(options?.flag);
      if (writes === failOnWrite) {
        beforeFailure?.(file, written);
        if (leavePartial) writeFileSync(file, content.subarray(0, 4), options);
        throw diskFull();
      }
      writeFileSync(file, content, options);
      written.push(file);
    },
  };
}

function install(fileSystem) {
  return installCommunityDocsFixtures({ repoRoot, sourceRoot, fileSystem });
}

describe("community docs fixtures after a partial failure", () => {
  it("leaves nothing behind when the first write fails", () => {
    const fileSystem = faultyFileSystem({ failOnWrite: 1 });
    assert.throws(() => install(fileSystem), /ENOSPC/);
    assert.deepEqual(fileSystem.written, []);
    assert.deepEqual(readdirSync(contentRoot), [".gitkeep"]);
  });

  it("removes the page that was written when a later write fails", () => {
    const fileSystem = faultyFileSystem({ failOnWrite: 2 });
    assert.throws(() => install(fileSystem), /ENOSPC/);
    assert.equal(fileSystem.written.length, 1);
    assert.deepEqual(readdirSync(contentRoot), [".gitkeep"]);
  });

  it("creates every page exclusively so an existing file can never be overwritten", () => {
    const fileSystem = faultyFileSystem();
    const { cleanup } = install(fileSystem);
    cleanup();
    assert.deepEqual(fileSystem.flags, ["wx", "wx"]);
  });

  it("removes a half-written file left by the failing write", () => {
    for (const failOnWrite of [1, 2]) {
      const fileSystem = faultyFileSystem({ failOnWrite, leavePartial: true });
      assert.throws(() => install(fileSystem), /ENOSPC/);
      assert.deepEqual(readdirSync(contentRoot, { recursive: true }), [".gitkeep"]);
    }
  });

  it("removes the folders it created when a folder cannot be made", () => {
    const fileSystem = faultyFileSystem({ failOnMkdir: 3 });
    assert.throws(() => install(fileSystem), /EACCES/);
    assert.equal(fileSystem.written.length, 1);
    assert.deepEqual(readdirSync(contentRoot), [".gitkeep"]);
  });

  it("writes nothing at all when an existing file has different content", () => {
    const folder = path.join(contentRoot, COMMUNITY_DOCS_FIXTURES.otherNodeId);
    mkdirSync(folder);
    writeFileSync(path.join(folder, "note.txt"), "# Someone else\n");
    const fileSystem = faultyFileSystem();

    assert.throws(() => install(fileSystem), /refusing to overwrite/);
    assert.deepEqual(fileSystem.written, []);
    assert.equal(readFileSync(path.join(folder, "note.txt"), "utf8"), "# Someone else\n");
    assert.equal(existsSync(path.join(contentRoot, COMMUNITY_DOCS_FIXTURES.nodeId)), false);
  });

  it("never deletes unrelated files in a fixture folder, after a failure or a success", () => {
    const folder = path.join(contentRoot, COMMUNITY_DOCS_FIXTURES.nodeId);
    mkdirSync(folder);
    writeFileSync(path.join(folder, "mine.txt"), "# Mine\n");

    for (const failOnWrite of [1, 2]) {
      assert.throws(() => install(faultyFileSystem({ failOnWrite })), /ENOSPC/);
      assert.equal(readFileSync(path.join(folder, "mine.txt"), "utf8"), "# Mine\n");
      assert.deepEqual(readdirSync(folder), ["mine.txt"]);
    }

    const { cleanup } = install(faultyFileSystem());
    cleanup();
    assert.deepEqual(readdirSync(folder), ["mine.txt"]);
    assert.deepEqual(readdirSync(contentRoot).sort(), [".gitkeep", COMMUNITY_DOCS_FIXTURES.nodeId]);
  });

  it("does not delete a page that changed before the failure was handled", () => {
    let edited;
    const fileSystem = faultyFileSystem({
      failOnWrite: 2,
      beforeFailure: (_file, written) => {
        edited = written[0];
        writeFileSync(edited, "# Edited by a person\n");
      },
    });

    assert.throws(() => install(fileSystem), /ENOSPC/);
    assert.equal(readFileSync(edited, "utf8"), "# Edited by a person\n");
    assert.deepEqual(
      readdirSync(contentRoot, { recursive: true }).filter((entry) => entry.endsWith(".txt")),
      [path.relative(contentRoot, edited)],
    );
  });

  it("leaves alone a file that appeared between the check and the write", () => {
    let competitor;
    const fileSystem = faultyFileSystem({ failOnWrite: 1 });
    const failingWrite = fileSystem.writeFileSync;
    fileSystem.writeFileSync = (file, content, options) => {
      competitor = file;
      writeFileSync(file, "# Won the race\n");
      try {
        failingWrite(file, content, options);
      } catch {
        throw Object.assign(new Error("EEXIST: file already exists"), { code: "EEXIST" });
      }
    };

    assert.throws(() => install(fileSystem), /EEXIST/);
    assert.equal(readFileSync(competitor, "utf8"), "# Won the race\n");
  });

  it("still removes an identical leftover from a killed run when a later write fails", () => {
    const folder = path.join(contentRoot, COMMUNITY_DOCS_FIXTURES.nodeId);
    mkdirSync(folder);
    writeFileSync(path.join(folder, "01-guide.txt"), "# Guide\n\nBody.\n");

    assert.throws(() => install(faultyFileSystem({ failOnWrite: 1 })), /ENOSPC/);
    assert.deepEqual(readdirSync(contentRoot, { recursive: true }), [".gitkeep"]);
  });

  it("can be retried after a failure and then cleans up normally", () => {
    assert.throws(() => install(faultyFileSystem({ failOnWrite: 2 })), /ENOSPC/);
    assert.deepEqual(readdirSync(contentRoot), [".gitkeep"]);

    const { files, cleanup } = install(faultyFileSystem());
    assert.equal(files.length, 2);
    for (const file of files) assert.equal(existsSync(file), true);
    cleanup();
    assert.deepEqual(readdirSync(contentRoot), [".gitkeep"]);
  });
});

describe("shipped community docs fixtures", () => {
  it("uses valid node ids and leading headings with the expected title and marker", () => {
    const folders = readdirSync(COMMUNITY_DOCS_FIXTURE_SOURCE, { withFileTypes: true }).filter(
      (entry) => entry.isDirectory(),
    );
    assert.deepEqual(
      folders.map((entry) => entry.name).sort(),
      [COMMUNITY_DOCS_FIXTURES.nodeId, COMMUNITY_DOCS_FIXTURES.otherNodeId].sort(),
    );
    for (const folder of folders) assert.match(folder.name, NODE_ID);

    const guide = readFileSync(
      path.join(
        COMMUNITY_DOCS_FIXTURE_SOURCE,
        COMMUNITY_DOCS_FIXTURES.nodeId,
        `01-${COMMUNITY_DOCS_FIXTURES.pageSlug}.txt`,
      ),
      "utf8",
    ).replace(/\r\n/g, "\n");
    assert.ok(guide.startsWith(`# ${COMMUNITY_DOCS_FIXTURES.pageTitle}\n`));
    assert.ok(guide.includes(COMMUNITY_DOCS_FIXTURES.marker));
    assert.ok(guide.includes(`\n${COMMUNITY_DOCS_FIXTURES.pageDescription}\n`));

    const other = readFileSync(
      path.join(
        COMMUNITY_DOCS_FIXTURE_SOURCE,
        COMMUNITY_DOCS_FIXTURES.otherNodeId,
        `01-${COMMUNITY_DOCS_FIXTURES.otherPageSlug}.txt`,
      ),
      "utf8",
    ).replace(/\r\n/g, "\n");
    assert.ok(other.startsWith(`# ${COMMUNITY_DOCS_FIXTURES.otherPageTitle}\n`));
    assert.ok(other.includes(COMMUNITY_DOCS_FIXTURES.otherMarker));
  });
});
