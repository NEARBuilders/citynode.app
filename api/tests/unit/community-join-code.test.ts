import { afterEach, describe, expect, it, vi } from "vitest";
import { communityJoinCode } from "@/lib/community-join-code";

function captureLogs() {
  const logged: string[] = [];
  const capture = (...args: unknown[]) => {
    logged.push(args.map((arg) => (typeof arg === "string" ? arg : JSON.stringify(arg))).join(" "));
  };
  for (const method of ["log", "info", "warn", "error"] as const) {
    vi.spyOn(console, method).mockImplementation(capture);
  }
  return logged;
}

afterEach(() => {
  vi.restoreAllMocks();
});

describe("communityJoinCode", () => {
  it("returns the stored standing join code", () => {
    const logged = captureLogs();
    expect(
      communityJoinCode({
        id: "node-lagos",
        orgId: "org-lagos",
        kind: "city",
        metadata: { joinCodeId: "join-lagos" },
      }),
    ).toBe("join-lagos");
    expect(logged).toEqual([]);
  });

  it("logs loudly when a community with an organization has no join code", () => {
    const logged = captureLogs();
    expect(
      communityJoinCode({ id: "node-lagos", orgId: "org-lagos", kind: "city", metadata: {} }),
    ).toBeNull();
    const output = logged.join("\n");
    expect(output).toContain("node-lagos");
    expect(output).toContain("no join code");
  });

  it("logs a community on a place that lost its organization link", () => {
    const logged = captureLogs();
    expect(
      communityJoinCode({
        id: "node-chicago",
        orgId: null,
        placeId: "place-chicago",
        kind: "city",
        metadata: {},
      }),
    ).toBeNull();
    expect(logged.join("\n")).toContain("node-chicago");
  });

  it("stays quiet for nodes that are not joinable communities", () => {
    const logged = captureLogs();
    expect(
      communityJoinCode({ id: "p", orgId: "org-p", kind: "platform", metadata: {} }),
    ).toBeNull();
    expect(communityJoinCode({ id: "n", orgId: null, kind: "city", metadata: {} })).toBeNull();
    expect(logged).toEqual([]);
  });
});
