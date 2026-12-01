export function communityTakesNewMembers(tenant: { status: string } | null): boolean {
  return !tenant || tenant.status === "active";
}
