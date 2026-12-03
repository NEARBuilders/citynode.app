import { useQuery } from "@tanstack/react-query";
import { useApiClient } from "@/app";
import { Badge } from "@/components";
import { useAppTranslation } from "@/i18n/runtime";
import { communityJoinCodesQueryOptions } from "@/lib/queries/community-join-codes";

export function JoinCodeBadge({ nodeId }: { nodeId: string }) {
  const translate = useAppTranslation();
  const apiClient = useApiClient();
  const { data } = useQuery(communityJoinCodesQueryOptions(apiClient));
  const hasJoinCode = data?.get(nodeId);
  if (hasJoinCode === undefined) return <span className="text-muted-foreground">—</span>;
  return (
    <Badge variant={hasJoinCode ? "success" : "warning"} data-testid="admin-node-join-code">
      {translate(hasJoinCode ? "admin.joinCode.has" : "admin.joinCode.missing")}
    </Badge>
  );
}
