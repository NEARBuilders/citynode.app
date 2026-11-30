import { WarningCircleIcon, WrenchIcon } from "@phosphor-icons/react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { toast } from "sonner";
import { useApiClient } from "@/app";
import { Badge, Button } from "@/components";
import {
  Item,
  ItemActions,
  ItemContent,
  ItemDescription,
  ItemMedia,
  ItemTitle,
} from "@/components/ui/item";
import { useAppTranslation } from "@/i18n/runtime";
import {
  communityJoinCodesQueryKey,
  communityJoinCodesQueryOptions,
} from "@/lib/queries/community-join-codes";
import { nodeQueryKeys } from "@/lib/queries/nodes";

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

export function CommunityJoinRepair({ nodeId }: { nodeId: string }) {
  const translate = useAppTranslation();
  const apiClient = useApiClient();
  const queryClient = useQueryClient();
  const { data } = useQuery(communityJoinCodesQueryOptions(apiClient));
  const repair = useMutation({
    mutationFn: () => apiClient.repairCommunityJoin({ nodeId }),
    onSuccess: async () => {
      await Promise.all([
        queryClient.invalidateQueries({ queryKey: communityJoinCodesQueryKey }),
        queryClient.invalidateQueries({ queryKey: nodeQueryKeys.all }),
      ]);
      toast.success(translate("admin.joinCode.repaired"));
    },
  });
  if (data?.get(nodeId) !== false) return null;
  const reason = repair.error?.message;
  return (
    <Item variant="outline" size="sm" data-testid="admin-node-join-repair">
      <ItemMedia>
        <WarningCircleIcon className="size-5 text-brand-strong" />
      </ItemMedia>
      <ItemContent>
        <ItemTitle>{translate("admin.joinCode.attention")}</ItemTitle>
        {reason && (
          <ItemDescription className="line-clamp-none text-destructive" role="alert">
            {translate("admin.joinCode.repairFailed", { reason })}
          </ItemDescription>
        )}
      </ItemContent>
      <ItemActions>
        <Button
          size="sm"
          variant="outline"
          disabled={repair.isPending}
          onClick={() => repair.mutate()}
          data-testid="admin-node-join-repair-button"
        >
          <WrenchIcon />
          {translate("admin.joinCode.repair")}
        </Button>
      </ItemActions>
    </Item>
  );
}
