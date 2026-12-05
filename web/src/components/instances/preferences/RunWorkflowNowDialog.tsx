/*
 * Copyright (c) 2025-2026, s0up and the autobrr contributors.
 * SPDX-License-Identifier: GPL-2.0-or-later
 */

import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle
} from "@/components/ui/alert-dialog"
import { Skeleton } from "@/components/ui/skeleton"
import { useIsMobile } from "@/hooks/useMediaQuery"
import { api, APIError } from "@/lib/api"
import { runResultActivity } from "@/lib/workflow-activity"
import { ACTION_LABEL_KEYS, getRuleActions, toRuleInput } from "@/lib/workflow-utils"
import type { AutomationActivity, AutomationRule } from "@/types"
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query"
import { useTranslation } from "react-i18next"
import { toast } from "sonner"
import { DeletePreviewCounts } from "./DeletePreviewCounts"
import { RUN_RULE_MUTATION_KEY } from "./useWorkflowRuleMutations"

export interface RunWorkflowNowTarget {
  instanceId: number
  rule: AutomationRule
}

interface RunWorkflowNowDialogProps {
  target: RunWorkflowNowTarget | null
  onClose: () => void
  onShowResult?: (instanceId: number, activity: AutomationActivity) => void
}

function deletesTorrents(rule: AutomationRule | undefined): rule is AutomationRule {
  return rule !== undefined && !rule.dryRun && rule.conditions?.delete?.enabled === true
}

export function RunWorkflowNowDialog({ target, onClose, onShowResult }: RunWorkflowNowDialogProps) {
  const { t } = useTranslation("instances")
  const queryClient = useQueryClient()
  const isMobile = useIsMobile()

  const runNow = useMutation({
    mutationKey: RUN_RULE_MUTATION_KEY,
    mutationFn: ({ instanceId, rule }: RunWorkflowNowTarget & { id: number }) => api.applyAutomationNow(instanceId, rule.id),
    onMutate: ({ rule }) => toast.loading(t("preferences.runWorkflowNow.toast.running", { name: rule.name }), { position: isMobile ? "top-center" : undefined }),
    onSuccess: (result, { instanceId, rule }, toastId) => {
      const name = { name: rule.name }
      const activity = onShowResult ? runResultActivity(result.activities) : undefined
      const action = activity && onShowResult
        ? { label: t("preferences.workflowsOverview.toast.showResult"), onClick: () => onShowResult(instanceId, activity) }
        : undefined
      if (result.activities?.some(activity => activity.action === "rule_skipped")) {
        toast.warning(t("preferences.runWorkflowNow.toast.skipped", name), { id: toastId })
      } else if (result.status === "dry-run-completed") {
        toast.success(t("preferences.runWorkflowNow.toast.dryRunCompleted", name), { id: toastId, action })
      } else if (result.activities?.some(activity => activity.outcome === "failed")) {
        toast.error(t("preferences.runWorkflowNow.toast.completedWithErrors", name), { id: toastId, action })
      } else if (!result.activities?.length && !rule.conditions?.externalProgram?.enabled && !rule.conditions?.exportToInstance?.enabled && !rule.conditions?.transferToInstance?.enabled) {
        toast.success(t("preferences.runWorkflowNow.toast.noChanges", name), { id: toastId })
      } else {
        toast.success(t("preferences.runWorkflowNow.toast.completed", name), { id: toastId, action })
      }
      void queryClient.invalidateQueries({ queryKey: ["automation-activity", instanceId] })
    },
    onError: (error, _target, toastId) => {
      let message = t("preferences.runWorkflowNow.toast.failed")
      if (error instanceof APIError && error.status === 409) {
        message = t("preferences.runWorkflowNow.toast.inProgress")
      } else if (error instanceof Error) {
        message = error.message
      }
      toast.error(message, { id: toastId })
    },
  })

  const rule = target?.rule
  const actions = rule ? getRuleActions(rule) : []
  const destructive = deletesTorrents(rule)
  const deletePreview = useQuery({
    queryKey: ["automation-run-preview", target?.instanceId, rule?.id],
    queryFn: () => target ? api.previewAutomation(target.instanceId, { ...toRuleInput(target.rule), enabled: true, previewLimit: 1 }) : null,
    enabled: target !== null && destructive,
    staleTime: 0,
  })

  return (
    <AlertDialog open={target !== null} onOpenChange={(open) => !open && onClose()}>
      <AlertDialogContent>
        <AlertDialogHeader>
          <AlertDialogTitle>{t("preferences.runWorkflowNow.title", { name: rule?.name })}</AlertDialogTitle>
          <AlertDialogDescription>
            {rule?.dryRun ? t("preferences.runWorkflowNow.dryRunDescription") : t("preferences.runWorkflowNow.description")}
          </AlertDialogDescription>
        </AlertDialogHeader>
        {actions.length > 0 && (
          <div className="text-sm">
            <p className="font-medium">{t("preferences.runWorkflowNow.actions")}</p>
            <ul className="mt-1 list-disc pl-5 text-muted-foreground">
              {actions.map(action => <li key={action}>{t(ACTION_LABEL_KEYS[action])}</li>)}
            </ul>
          </div>
        )}
        {destructive && (
          <div className="text-sm" aria-live="polite">
            {deletePreview.data ? (
              deletePreview.data.totalMatches > 0 || (deletePreview.data.waitingCount ?? 0) > 0
                ? <DeletePreviewCounts preview={deletePreview.data} enabled name={rule.name} />
                : <p className="text-muted-foreground">{t("preferences.runWorkflowNow.noDeletes")}</p>
            ) : deletePreview.isLoading ? (
              <Skeleton className="h-4 w-64" />
            ) : null}
          </div>
        )}
        <AlertDialogFooter>
          <AlertDialogCancel>{t("preferences.runWorkflowNow.cancel")}</AlertDialogCancel>
          <AlertDialogAction
            variant={destructive ? "destructive" : "default"}
            onClick={() => {
              if (target) {
                runNow.mutate({ ...target, id: target.rule.id })
              }
              onClose()
            }}
          >
            {t("preferences.runWorkflowNow.confirm")}
          </AlertDialogAction>
        </AlertDialogFooter>
      </AlertDialogContent>
    </AlertDialog>
  )
}
