/*
 * Copyright (c) 2026, s0up and the autobrr contributors.
 * SPDX-License-Identifier: GPL-2.0-or-later
 */

import { api } from "@/lib/api"
import { patchCache } from "@/lib/optimistic"
import { keepRecentActivity } from "@/lib/workflow-activity"
import { createScopedRule, deleteScopedRule, invalidateRules, rulesQueryKey, updateScopedRule, type WorkflowScope } from "@/lib/workflow-scope"
import { toRuleInput } from "@/lib/workflow-utils"
import { formatCount } from "@/lib/utils"
import type { AutomationActivity, AutomationInput, AutomationRule } from "@/types"
import { useMutation, useQueryClient } from "@tanstack/react-query"
import { useRef } from "react"
import { useTranslation } from "react-i18next"
import { toast } from "sonner"

export const TOGGLE_RULE_MUTATION_KEY = ["automations", "toggle"] as const
export const RUN_RULE_MUTATION_KEY = ["automations", "run"] as const

function errorText(error: unknown, fallback: string): string {
  return error instanceof Error ? error.message : fallback
}

export function useWorkflowRuleMutations() {
  const { t } = useTranslation("instances")
  const queryClient = useQueryClient()
  const nextTempId = useRef(-1)

  const toggle = useMutation({
    mutationKey: TOGGLE_RULE_MUTATION_KEY,
    mutationFn: ({ scope, rule }: { scope: WorkflowScope; rule: AutomationRule; id: number }) =>
      updateScopedRule(scope, rule.id, { ...toRuleInput(rule), enabled: !rule.enabled }),
    onMutate: ({ scope, rule }) =>
      patchCache<AutomationRule[]>(queryClient, rulesQueryKey(scope), rules => rules.map(row => row.id === rule.id ? { ...row, enabled: !rule.enabled } : row)),
    onError: (error, _variables, rollback) => {
      rollback?.()
      toast.error(errorText(error, t("preferences.workflowsOverview.toast.toggleRuleFailed")))
    },
    onSettled: (_data, _error, { scope }) => invalidateRules(queryClient, scope),
  })

  const remove = useMutation({
    mutationFn: ({ scope, ruleId }: { scope: WorkflowScope; ruleId: number }) => deleteScopedRule(scope, ruleId),
    onMutate: ({ scope, ruleId }) =>
      patchCache<AutomationRule[]>(queryClient, rulesQueryKey(scope), rules => rules.filter(row => row.id !== ruleId)),
    onError: (error, _variables, rollback) => {
      rollback?.()
      toast.error(errorText(error, t("preferences.workflowsOverview.toast.deleteAutomationFailed")))
    },
    onSettled: (_data, _error, { scope }) => invalidateRules(queryClient, scope),
  })

  const duplicate = useMutation({
    mutationFn: ({ scope, payload }: { scope: WorkflowScope; source: AutomationRule; payload: AutomationInput; tempId: number }) =>
      createScopedRule(scope, payload),
    onMutate: ({ scope, source, payload, tempId }) =>
      patchCache<AutomationRule[]>(queryClient, rulesQueryKey(scope), rules => [
        ...rules,
        {
          ...source,
          ...payload,
          id: tempId,
          trackerPattern: payload.trackerPattern ?? source.trackerPattern,
          enabled: payload.enabled ?? false,
          dryRun: payload.dryRun ?? source.dryRun,
          notify: payload.notify ?? source.notify,
          sortOrder: Math.max(0, ...rules.map(row => row.sortOrder)) + 1,
        },
      ]),
    onSuccess: (saved, { scope, tempId }) => {
      queryClient.setQueryData<AutomationRule[]>(rulesQueryKey(scope), rules => rules?.map(row => row.id === tempId ? { ...row, ...saved } : row))
    },
    onError: (error, _variables, rollback) => {
      rollback?.()
      toast.error(errorText(error, t("preferences.workflowsOverview.toast.createFailed")))
    },
    onSettled: (_data, _error, { scope }) => invalidateRules(queryClient, scope),
  })

  const clearActivity = useMutation({
    mutationFn: ({ instanceId, keepDays }: { instanceId: number; keepDays: number }) => api.deleteAutomationActivity(instanceId, keepDays),
    onMutate: ({ instanceId, keepDays }) =>
      patchCache<AutomationActivity[]>(queryClient, ["automation-activity", instanceId], events => keepRecentActivity(events, keepDays, Date.now())),
    onSuccess: (result) => {
      toast.success(t("preferences.workflowsOverview.toast.deletedActivityEntries", { count: result.deleted, total: formatCount(result.deleted) }))
    },
    onError: (error, _variables, rollback) => {
      rollback?.()
      toast.error(t("preferences.workflowsOverview.toast.deleteActivityFailed"), {
        description: errorText(error, t("preferences.workflowsOverview.unknownError")),
      })
    },
    onSettled: (_data, _error, { instanceId }) => queryClient.invalidateQueries({ queryKey: ["automation-activity", instanceId] }),
  })

  const takeTempId = () => nextTempId.current--

  return { toggle, remove, duplicate, clearActivity, takeTempId }
}
