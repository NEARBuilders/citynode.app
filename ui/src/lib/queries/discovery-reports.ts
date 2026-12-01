import { infiniteQueryOptions } from "@tanstack/react-query";
import type { ApiClient } from "@/app";

const firstPage = undefined as string | undefined;

const nextPage = (page: { nextCursor: string | null }) => page.nextCursor ?? undefined;

export function reportQueueQueryOptions(apiClient: ApiClient) {
  return infiniteQueryOptions({
    queryKey: ["discover-report-queue"],
    queryFn: ({ pageParam }) =>
      apiClient.listDiscoveryReportQueue(pageParam ? { cursor: pageParam } : {}),
    initialPageParam: firstPage,
    getNextPageParam: nextPage,
  });
}

export function reportListQueryOptions(
  apiClient: ApiClient,
  filter: { resolved: boolean; targetId?: string },
) {
  return infiniteQueryOptions({
    queryKey: ["discover-reports", filter],
    queryFn: ({ pageParam }) =>
      apiClient.listDiscoveryReports({ ...filter, ...(pageParam && { cursor: pageParam }) }),
    initialPageParam: firstPage,
    getNextPageParam: nextPage,
  });
}

export function uniqueBy<T>(items: T[], key: (item: T) => string) {
  return [...new Map(items.map((item) => [key(item), item])).values()];
}
