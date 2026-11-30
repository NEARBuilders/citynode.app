import { type QueryClient, queryOptions } from "@tanstack/react-query";
import type { ApiClient } from "@/app";

export const adminOrganizationQueryKeys = {
  all: ["admin-organizations"] as const,
  list: () => [...adminOrganizationQueryKeys.all, "list"] as const,
  memberships: (query: string) =>
    [...adminOrganizationQueryKeys.all, "memberships", query] as const,
};

export function adminOrganizationsQueryOptions(apiClient: ApiClient) {
  return queryOptions({
    queryKey: adminOrganizationQueryKeys.list(),
    queryFn: () => apiClient.getAdminOrganizations({}),
    retry: false,
  });
}

export function adminUserOrganizationsQueryOptions(apiClient: ApiClient, query: string) {
  return queryOptions({
    queryKey: adminOrganizationQueryKeys.memberships(query),
    queryFn: () => apiClient.getAdminUserOrganizations({ query }),
    enabled: query.length >= 2,
    retry: false,
  });
}

export function invalidateAdminOrganizationQueries(queryClient: QueryClient) {
  return queryClient.invalidateQueries({ queryKey: adminOrganizationQueryKeys.all });
}
