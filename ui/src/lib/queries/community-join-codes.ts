import { queryOptions } from "@tanstack/react-query";
import type { ApiClient } from "@/app";

export const communityJoinCodesQueryKey = ["community-join-codes"] as const;

export function communityJoinCodesQueryOptions(apiClient: ApiClient) {
  return queryOptions({
    queryKey: communityJoinCodesQueryKey,
    queryFn: async () => {
      const { communities } = await apiClient.listCommunityJoinCodes();
      return new Map(communities.map((row) => [row.nodeId, row.hasJoinCode]));
    },
    staleTime: 30 * 1000,
  });
}
