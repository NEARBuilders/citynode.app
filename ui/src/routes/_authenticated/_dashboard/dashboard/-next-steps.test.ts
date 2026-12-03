import { describe, expect, it } from "vitest";
import {
  getNextSteps,
  getNodeSetupSteps,
  MAX_NEXT_STEPS,
  type NextStepsState,
  type NodeSetupState,
} from "./-next-steps";

const base: NextStepsState = {
  isAnonymous: false,
  hasPasskey: true,
  hasNear: true,
  membership: "active",
  communityCount: 0,
  community: null,
  canManageCommunity: false,
  canOrganizeEvents: false,
  inFinanceTeam: false,
  isAdmin: false,
};

const harbor = { name: "Harbor City", tenantId: "t1" };

const ids = (state: Partial<NextStepsState>) =>
  getNextSteps({ ...base, ...state }).map((step) => step.id);

describe("home next steps", () => {
  it("asks an anonymous user without a sign-in method to save the account first", () => {
    expect(ids({ isAnonymous: true, hasPasskey: false, hasNear: false })[0]).toBe("save-account");
    expect(ids({ isAnonymous: true, hasPasskey: false, hasNear: true })).not.toContain(
      "save-account",
    );
  });

  it("suggests Explore before Make a community official to someone without a community", () => {
    expect(ids({ membership: "none" })).toEqual(["explore", "start-community", "stake"]);
    expect(ids({ membership: "none", isAnonymous: true, hasPasskey: true })[0]).toBe("explore");
  });

  it("asks to choose a community, not an organization", () => {
    const steps = getNextSteps({ ...base, membership: "choose", communityCount: 2 });
    expect(steps[0]?.id).toBe("choose-org");
    expect(steps[0]?.title).toBe("Choose a community");
    expect(steps[0]?.description).toBe("You belong to 2 communities. Pick the one to open.");
  });

  it("offers no community action while organizations are unknown", () => {
    expect(ids({ membership: "unknown" })).toEqual(["stake", "explore"]);
  });

  it("suggests Explore before Make a community official when the active organization has no community", () => {
    expect(ids({})).toEqual(["explore", "start-community", "stake"]);
  });

  it("keeps Explore after Stake for a member who still has to choose a community", () => {
    expect(ids({ membership: "choose", communityCount: 2 })).toEqual([
      "choose-org",
      "stake",
      "explore",
    ]);
  });

  it("opens a plain member's community first, naming only what members can open", () => {
    const steps = getNextSteps({ ...base, community: harbor });
    expect(steps.map((step) => step.id)).toEqual(["open-community", "stake"]);
    expect(steps[0]?.title).toBe("Open Harbor City");
    expect(steps[0]?.description).toBe("See its Overview and Proposals.");
  });

  it("asks a member without a NEAR account to set one up before the community steps", () => {
    expect(ids({ community: harbor, hasNear: false, hasPasskey: true })).toEqual([
      "link-near",
      "open-community",
      "stake",
    ]);
  });

  it("asks someone who signed in with email or social to get a NEAR account first", () => {
    const steps = getNextSteps({ ...base, hasNear: false, hasPasskey: false });
    expect(steps[0]?.id).toBe("link-near");
    expect(steps[0]?.title).toBe("Get your NEAR account");
  });

  it("does not ask a guest to link NEAR, only to save the account", () => {
    const steps = ids({ isAnonymous: true, hasPasskey: false, hasNear: false });
    expect(steps[0]).toBe("save-account");
    expect(steps).not.toContain("link-near");
  });

  it("drops the NEAR step once an account is linked", () => {
    expect(ids({ community: harbor, hasNear: true })).not.toContain("link-near");
  });

  it("keeps the owner steps for owners, with payouts", () => {
    const steps = getNextSteps({ ...base, community: harbor, canManageCommunity: true });
    expect(steps.map((step) => step.id)).toEqual(["open-community", "payouts", "stake"]);
    expect(steps[0]?.title).toBe("Open My community");
    expect(steps[0]?.description).toBe("Harbor City: events, stations, proposals.");
  });

  it("gives Finance members the payouts step", () => {
    expect(ids({ community: harbor, inFinanceTeam: true })).toEqual([
      "open-community",
      "payouts",
      "stake",
    ]);
    expect(ids({ community: harbor, inFinanceTeam: true, canOrganizeEvents: true })).toEqual([
      "open-community",
      "payouts",
      "stake",
    ]);
  });

  it("leaves payouts out for organizers who are not on the Finance team", () => {
    expect(ids({ community: harbor, canOrganizeEvents: true })).toEqual([
      "open-community",
      "stake",
    ]);
  });

  it("puts waiting team requests first for anyone who can decide them", () => {
    const steps = getNextSteps({
      ...base,
      community: harbor,
      canManageCommunity: true,
      teamRequestsWaiting: 2,
    });
    expect(steps.map((step) => step.id)).toEqual([
      "team-requests",
      "open-community",
      "payouts",
      "stake",
    ]);
    expect(steps[0]?.title).toBe("2 team requests waiting");
    expect(steps[0]?.description).toBe("Decide who joins which team in Harbor City.");
    expect(ids({ community: harbor, teamRequestsWaiting: 0 })).not.toContain("team-requests");
  });

  it("never shows more than five steps once team requests are waiting", () => {
    const steps = ids({
      isAnonymous: true,
      hasPasskey: false,
      hasNear: false,
      isAdmin: true,
      community: harbor,
      canManageCommunity: true,
      teamRequestsWaiting: 2,
    });
    expect(steps).toEqual(["save-account", "team-requests", "open-community", "payouts", "stake"]);
    expect(steps.length).toBeLessThanOrEqual(MAX_NEXT_STEPS);
  });

  it("keeps the organizer steps for events-team organizers", () => {
    const steps = getNextSteps({ ...base, community: harbor, canOrganizeEvents: true });
    expect(steps.map((step) => step.id)).toEqual(["open-community", "stake"]);
    expect(steps[0]?.title).toBe("Open My community");
  });

  it("keeps platform admins' community steps, leaving platform work to the summary", () => {
    const steps = getNextSteps({ ...base, community: harbor, isAdmin: true });
    expect(steps.map((step) => step.id)).toEqual(["open-community", "stake"]);
    expect(steps[0]?.title).toBe("Open My community");
  });

  it("doesn't offer platform admins Make a community official", () => {
    expect(ids({ membership: "none", isAdmin: true })).toEqual(["stake", "explore"]);
  });

  it("puts account safety first and never offers more than five steps", () => {
    const unsaved = { isAnonymous: true, hasPasskey: false, hasNear: false };
    const states: Partial<NextStepsState>[] = [
      { ...unsaved, community: harbor, canManageCommunity: true },
      { ...unsaved, community: harbor, inFinanceTeam: true, canOrganizeEvents: true },
      { ...unsaved, membership: "none" },
      { ...unsaved, membership: "choose", communityCount: 3 },
      { ...unsaved, community: harbor, isAdmin: true },
    ];
    for (const state of states) {
      const steps = ids(state);
      expect(steps[0]).toBe("save-account");
      expect(steps.length).toBeLessThanOrEqual(5);
    }
    expect(ids({ ...unsaved, community: harbor, canManageCommunity: true })).toEqual([
      "save-account",
      "open-community",
      "payouts",
      "stake",
    ]);
  });
});

describe("node setup checklist", () => {
  const profile: NonNullable<NodeSetupState["profile"]> = {
    published: true,
    latitude: 6.5,
    summary: "Builders in Lagos",
    channels: [{}],
  };

  it("starts with every step open for a fresh node", () => {
    expect(
      getNodeSetupSteps({ profile: null, eventCount: 0, onboardingCodeCount: 0 }).map(
        (step) => step.done,
      ),
    ).toEqual([false, false, false, false]);
  });

  it("only counts the map pin once the profile is published with coordinates", () => {
    const map = (overrides: Partial<typeof profile>) =>
      getNodeSetupSteps({
        profile: { ...profile, ...overrides },
        eventCount: 0,
        onboardingCodeCount: 0,
      })[0];
    expect(map({}).done).toBe(true);
    expect(map({ published: false }).done).toBe(false);
    expect(map({ latitude: null }).done).toBe(false);
  });

  it("needs both a description and a social link for the profile step", () => {
    const step = (overrides: Partial<typeof profile>) =>
      getNodeSetupSteps({
        profile: { ...profile, ...overrides },
        eventCount: 0,
        onboardingCodeCount: 0,
      })[1];
    expect(step({}).done).toBe(true);
    expect(step({ summary: "  " }).done).toBe(false);
    expect(step({ channels: [] }).done).toBe(false);
  });

  it("ticks events and QR codes off from activity", () => {
    const steps = getNodeSetupSteps({ profile, eventCount: 2, onboardingCodeCount: 1 });
    expect(steps.every((step) => step.done)).toBe(true);
  });
});
