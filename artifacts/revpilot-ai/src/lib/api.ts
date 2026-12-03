import { useQueryClient } from "@tanstack/react-query";
import {
  getGetWorkspaceQueryKey,
  useDecideApproval,
  useGetWorkspace,
  useQualifyLead,
  useRecoverOpportunity,
  useRetryExecution,
  useRunEvaluations,
  useUpdateSettings,
} from "@workspace/api-client-react";
import { useToast } from "@/hooks/use-toast";
import { errMsg } from "./format";

export function useWorkspace() {
  return useGetWorkspace({ query: { queryKey: getGetWorkspaceQueryKey(), refetchInterval: 10000 } });
}

function useCommon(label: string) {
  const qc = useQueryClient();
  const { toast } = useToast();
  return {
    onSuccess: () => qc.invalidateQueries({ queryKey: getGetWorkspaceQueryKey() }),
    onError: (e: unknown) => toast({ title: `${label} failed`, description: errMsg(e), variant: "destructive" }),
  };
}

export function useQualify() {
  return useQualifyLead({ mutation: useCommon("Qualification") });
}
export function useRecover() {
  return useRecoverOpportunity({ mutation: useCommon("Recovery run") });
}
export function useDecide() {
  return useDecideApproval({ mutation: useCommon("Decision") });
}
export function useRetry() {
  return useRetryExecution({ mutation: useCommon("Retry") });
}
export function useSaveSettings() {
  return useUpdateSettings({ mutation: useCommon("Settings update") });
}
export function useEvalRun() {
  return useRunEvaluations({ mutation: useCommon("Evaluation run") });
}
