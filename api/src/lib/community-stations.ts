import {
  type AuthClient,
  asPlatformAdmin,
  denied,
  isStandingJoinCode,
} from "./community-join-code";

interface StationCode {
  id: string;
  eventId: string | null;
  maxUses: number;
  usedCount: number;
  expiresAt: Date | string | null;
  revokedAt: Date | string | null;
}

function stationStillOpen(code: StationCode, now: number): boolean {
  if (code.revokedAt || isStandingJoinCode(code)) return false;
  if (code.usedCount >= code.maxUses) return false;
  return !code.expiresAt || new Date(code.expiresAt).getTime() > now;
}

async function listStationCodes(
  auth: AuthClient,
  organizationId: string,
  eventIds: readonly string[],
): Promise<StationCode[]> {
  const byId = new Map<string, StationCode>();
  for (const scope of [undefined, ...new Set(eventIds)]) {
    const codes = await auth.listOnboardingCodes({
      organizationId,
      ...(scope ? { eventId: scope } : {}),
    });
    for (const code of codes) byId.set(code.id, code);
  }
  return [...byId.values()];
}

async function revokeOpenStations(
  auth: AuthClient,
  organizationId: string,
  eventIds: readonly string[],
): Promise<number> {
  const now = Date.now();
  const codes = await listStationCodes(auth, organizationId, eventIds);
  const open = codes.filter((code) => stationStillOpen(code, now));
  for (const code of open) {
    await auth.revokeOnboardingCode({ codeId: code.id, organizationId });
  }
  return open.length;
}

export async function closeCommunityStations(
  clients: AuthClient[],
  organizationId: string,
  eventIds: readonly string[] = [],
): Promise<number | null> {
  for (const auth of clients) {
    try {
      return await revokeOpenStations(auth, organizationId, eventIds);
    } catch (error) {
      if (!denied(error)) continue;
      const elevated = await asPlatformAdmin(
        auth,
        organizationId,
        () => revokeOpenStations(auth, organizationId, eventIds),
        error,
      );
      if (elevated.ok) return elevated.value;
    }
  }
  return null;
}
