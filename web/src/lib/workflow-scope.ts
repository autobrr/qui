/*
 * Copyright (c) 2026, s0up and the autobrr contributors.
 * SPDX-License-Identifier: GPL-2.0-or-later
 */

import { queryOptions, type QueryClient, type QueryKey } from "@tanstack/react-query"

import { api } from "@/lib/api"
import { invalidateWorkflows, loadWorkflowNames, pendingDeletesQueryKey } from "@/lib/workflow-utils"
import type { AutomationDryRunResult, AutomationInput, AutomationPreviewInput, AutomationPreviewResult, AutomationRule, GlobalAutomation, InstanceResponse } from "@/types"

export type WorkflowScope = { kind: "instance"; instanceId: number } | { kind: "global" }

export const GLOBAL_SCOPE: WorkflowScope = { kind: "global" }

export const GLOBAL_RULES_QUERY_KEY = ["automations", "global"] as const

export function instanceScope(instanceId: number): WorkflowScope {
  return { kind: "instance", instanceId }
}

export function firstInstanceWhereItRuns(rule: GlobalAutomation, instances: readonly Pick<InstanceResponse, "id">[]): number | undefined {
  const runs = instances.find(instance => !rule.willNotRunOn.some(skip => skip.instanceId === instance.id))
  return (runs ?? instances.find(instance => !rule.willNotRunOn.some(skip => skip.excluded && skip.instanceId === instance.id)))?.id
}

export function globalEditorInstanceIds(rules: readonly GlobalAutomation[], instances: readonly Pick<InstanceResponse, "id">[]): number[] {
  const ids = [instances[0]?.id, ...rules.map(rule => firstInstanceWhereItRuns(rule, instances))]
  return [...new Set(ids.filter(id => id !== undefined))]
}

export function rulesQueryKey(scope: WorkflowScope) {
  return scope.kind === "global" ? GLOBAL_RULES_QUERY_KEY : ["automations", scope.instanceId] as const
}

export function createScopedRule(scope: WorkflowScope, payload: AutomationInput): Promise<AutomationRule> {
  return scope.kind === "global" ? api.createGlobalAutomation(payload) : api.createAutomation(scope.instanceId, payload)
}

export function updateScopedRule(scope: WorkflowScope, ruleId: number, payload: AutomationInput): Promise<AutomationRule> {
  return scope.kind === "global" ? api.updateGlobalAutomation(ruleId, payload) : api.updateAutomation(scope.instanceId, ruleId, payload)
}

export function deleteScopedRule(scope: WorkflowScope, ruleId: number): Promise<void> {
  return scope.kind === "global" ? api.deleteGlobalAutomation(ruleId) : api.deleteAutomation(scope.instanceId, ruleId)
}

export function reorderScopedRules(scope: WorkflowScope, orderedIds: number[]): Promise<void> {
  return scope.kind === "global" ? api.reorderGlobalAutomations(orderedIds) : api.reorderAutomations(scope.instanceId, orderedIds)
}

export async function loadRuleNames(queryClient: QueryClient, scope: WorkflowScope): Promise<string[]> {
  if (scope.kind === "instance") return loadWorkflowNames(queryClient, scope.instanceId)
  const rules = await queryClient.ensureQueryData({
    queryKey: GLOBAL_RULES_QUERY_KEY,
    queryFn: () => api.listGlobalAutomations(),
  })
  return rules.map(rule => rule.name)
}

function isPendingDeletesKey(queryKey: QueryKey): boolean {
  const instanceId = queryKey[1]
  return typeof instanceId === "number" && queryKey.length === 3 && pendingDeletesQueryKey(instanceId).every((key, index) => queryKey[index] === key)
}

export function invalidateRules(queryClient: QueryClient, scope: WorkflowScope) {
  if (scope.kind === "instance") {
    invalidateWorkflows(queryClient, scope.instanceId)
    return
  }
  void queryClient.invalidateQueries({ queryKey: GLOBAL_RULES_QUERY_KEY })
  void queryClient.invalidateQueries({ queryKey: ["automation-activity"], predicate: query => isPendingDeletesKey(query.queryKey) })
}

export function previewScopedRule(scope: WorkflowScope, instanceId: number, payload: AutomationPreviewInput, signal?: AbortSignal): Promise<AutomationPreviewResult> {
  return scope.kind === "global" ? api.previewGlobalAutomation(instanceId, payload, signal) : api.previewAutomation(instanceId, payload, signal)
}

export function dryRunScopedRule(scope: WorkflowScope, instanceId: number, payload: AutomationInput): Promise<AutomationDryRunResult> {
  return scope.kind === "global" ? api.dryRunGlobalAutomation(instanceId, payload) : api.dryRunAutomation(instanceId, payload)
}

export function instanceRulesQueryOptions(instanceId: number) {
  return queryOptions({
    queryKey: ["automations", instanceId],
    queryFn: () => api.listAutomations(instanceId),
    staleTime: 30000,
  })
}

export function instanceActivityQueryOptions(instanceId: number) {
  return queryOptions({
    queryKey: ["automation-activity", instanceId],
    queryFn: () => api.getAutomationActivity(instanceId, 100),
    refetchInterval: false,
    staleTime: 5000,
  })
}

export function globalRulesQueryOptions() {
  return queryOptions({
    queryKey: GLOBAL_RULES_QUERY_KEY,
    queryFn: () => api.listGlobalAutomations(),
    staleTime: 30000,
  })
}

export function prefetchWorkflows(queryClient: QueryClient, instanceIds: readonly number[]) {
  void queryClient.prefetchQuery(globalRulesQueryOptions())
  for (const instanceId of instanceIds) {
    void queryClient.prefetchQuery(instanceRulesQueryOptions(instanceId))
    void queryClient.prefetchQuery(instanceActivityQueryOptions(instanceId))
  }
}
