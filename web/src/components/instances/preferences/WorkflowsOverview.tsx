/*
 * Copyright (c) 2025-2026, s0up and the autobrr contributors.
 * SPDX-License-Identifier: GPL-2.0-or-later
 */

import { ListFilter } from "@/components/kit/ListFilter"
import { ListPlaceholder } from "@/components/kit/Placeholder"
import { SectionError } from "@/components/kit/Section"
import { usePendingIds } from "@/components/kit/use-pending-ids"
import { useListFilter, type ListFilterState } from "@/components/kit/use-list-filter"
import { getRuleSkipReason } from "@/components/query-builder/constants"
import { CopyButton } from "@/components/ui/copy-button"
import { Accordion, AccordionContent, AccordionItem, AccordionTrigger } from "@/components/ui/accordion"
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
  AlertDialogTrigger
} from "@/components/ui/alert-dialog"
import { Badge } from "@/components/ui/badge"
import { Button } from "@/components/ui/button"
import { Card, CardAction, CardContent, CardHeader } from "@/components/ui/card"
import { Input } from "@/components/ui/input"
import { preloadJsonEditor } from "@/components/ui/json-editor"
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select"
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip"
import { TrackerIconImage } from "@/components/ui/tracker-icon"
import { TruncatedText } from "@/components/ui/truncated-text"
import { useActivityStream } from "@/contexts/SyncStreamContext"
import { useDateTimeFormatters } from "@/hooks/useDateTimeFormatters"
import { useInstances } from "@/hooks/useInstances"
import { useTrackerCustomizations } from "@/hooks/useTrackerCustomizations"
import { useTrackerIcons } from "@/hooks/useTrackerIcons"
import { api } from "@/lib/api"
import { useClientSetting, useClientSettingsSettled } from "@/lib/client-settings"
import { useIncognito } from "@/lib/incognito"
import { formatDurationParts, formatRelativeTime } from "@/lib/dateTimeUtils"
import { previewRowCount } from "@/lib/delete-wait"
import { downloadBlob, toCsv, type CsvColumn } from "@/lib/csv-export"
import { pickTrackerIconDomain } from "@/lib/tracker-icons"
import { formatSpeedWithUnit } from "@/lib/speedUnits"
import { cn, copyTextToClipboard, formatBytes, formatCount, formatDecimal } from "@/lib/utils"
import { activityRunQueryOptions, isRunSummary, runResultActivity, runSummaryActions } from "@/lib/workflow-activity"
import { createScopedRule, GLOBAL_SCOPE, globalEditorInstanceIds, globalRulesQueryOptions, instanceActivityQueryOptions, instanceRulesQueryOptions, instanceScope, invalidateRules, loadRuleNames, previewScopedRule, reorderScopedRules, rulesQueryKey, type WorkflowScope } from "@/lib/workflow-scope"
import {
  getRuleTagActions,
  pendingDeletesQueryKey,
  toCopyInput,
  toDuplicateInput,
  inCardOrder,
  toDryRunInput,
  toExportFormat,
  toExportJSON
} from "@/lib/workflow-utils"
import type { Automation, AutomationActivity, AutomationPreviewInput, AutomationPreviewResult, AutomationPreviewTorrent, AutomationRule, PendingDeleteGroup, PreviewView, RuleCondition } from "@/types"
import { useMutation, useQueries, useQuery, useQueryClient } from "@tanstack/react-query"
import { Link } from "@tanstack/react-router"
import { ChevronRight, Clock, Download, Plus, RefreshCcw, Search, Settings, Trash2, Upload } from "lucide-react"
import { useCallback, useMemo, useRef, useState, type ComponentProps, type ReactNode } from "react"
import { useTranslation } from "react-i18next"
import i18n from "../../../i18n"
import { toast } from "sonner"
import { AutomationActivityRunDialog } from "./AutomationActivityRunDialog"
import { DeletePreviewCounts } from "./DeletePreviewCounts"
import { GlobalRunInstancePicker, MoveToGlobalDialog } from "./GlobalRuleDialogs"
import { GlobalWorkflowsItem } from "./GlobalWorkflowsItem"
import { PendingDeletesDialog } from "./PendingDeletesDialog"
import { UnregisteredDeleteFacts } from "./UnregisteredDeleteFacts"
import { warmWorkflowEditor } from "./warmWorkflowEditor"
import { WorkflowDialog } from "./WorkflowDialog"
import { WorkflowExportDialog } from "./WorkflowExportDialog"
import { WorkflowImportDialog } from "./WorkflowImportDialog"
import { WorkflowJsonEditDialog } from "./WorkflowJsonEditDialog"
import { RunWorkflowNowDialog, type RunWorkflowNowTarget } from "./RunWorkflowNowDialog"
import { WorkflowPreviewDialog } from "./WorkflowPreviewDialog"
import { SortableRuleList, SortableRulePreview } from "./WorkflowRuleRow"
import { RUN_RULE_MUTATION_KEY, TOGGLE_RULE_MUTATION_KEY, useWorkflowRuleMutations } from "./useWorkflowRuleMutations"
import { OverviewCardHeading } from "./OverviewCardHeading"

function deletesForReal(rule: AutomationRule): boolean {
  return rule.enabled && !rule.dryRun && rule.conditions?.delete?.enabled === true
}

function conditionUsesField(condition: RuleCondition | null | undefined, field: string): boolean {
  if (!condition) return false
  if (condition.field === field) return true
  if (condition.conditions) {
    return condition.conditions.some(c => conditionUsesField(c, field))
  }
  return false
}

interface ActivityStats {
  deletionsToday: number
  failedToday: number
  lastActivity?: Date
}

function computeActivityStats(events: AutomationActivity[]): ActivityStats {
  const now = new Date()
  const startOfToday = new Date(now.getFullYear(), now.getMonth(), now.getDate())

  let deletionsToday = 0
  let failedToday = 0
  let lastActivity: Date | undefined

  for (const event of events) {
    const eventDate = new Date(event.createdAt)
    if (!lastActivity || eventDate > lastActivity) {
      lastActivity = eventDate
    }
    if (eventDate >= startOfToday) {
      if (event.outcome === "success") {
        if (event.action.startsWith("deleted_")) {
          deletionsToday++
        }
      } else if (event.outcome === "failed") {
        failedToday++
      }
    }
  }

  return { deletionsToday, failedToday, lastActivity }
}

function formatAction(action: AutomationActivity["action"]): string {
  const actionKeys: Record<AutomationActivity["action"], string> = {
    deleted_ratio: "ratioLimit",
    deleted_seeding: "seedingTime",
    deleted_unregistered: "unregistered",
    deleted_condition: "condition",
    delete_failed: "delete",
    limit_failed: "setLimits",
    tags_changed: "tags",
    category_changed: "category",
    speed_limits_changed: "speed",
    share_limits_changed: "share",
    paused: "pause",
    resumed: "resume",
    rechecked: "recheck",
    reannounced: "reannounce",
    auto_managed: "autoManagement",
    moved: "move",
    external_program: "externalProgram",
    exported_to_instance: "exportToInstance",
    transferred_to_instance: "transferToInstance",
    dry_run_no_match: "dryRun",
    delete_waiting: "deleteWaiting",
    unregistered_wait_started: "unregisteredWaitStarted",
    unregistered_wait_ended: "unregisteredWaitEnded",
    rule_skipped: "ruleSkipped",
  }
  const key = actionKeys[action]
  return key ? i18n.t(`preferences.workflowsOverview.actions.${key}`, { ns: "instances" }) : action
}

function getOutcomeBadgeText(event: AutomationActivity): string {
  const s = "preferences.workflowsOverview"
  const ns = "instances"
  if (event.outcome === "dry-run") return i18n.t(`${s}.dryRun`, { ns })
  if (event.outcome === "skipped") return i18n.t(`${s}.skipped`, { ns })
  if (event.action === "external_program") return i18n.t(`${s}.${event.outcome === "success" ? "executed" : "outcomeFailed"}`, { ns })
  if (event.action === "exported_to_instance") return i18n.t(`${s}.${event.outcome === "success" ? "exported" : "outcomeFailed"}`, { ns })
  if (event.action === "transferred_to_instance") return i18n.t(`${s}.${event.outcome === "success" ? "transferStarted" : "outcomeFailed"}`, { ns })
  return i18n.t(`${s}.${event.outcome === "success" ? "removed" : "outcomeFailed"}`, { ns })
}

function sumRecordValues(values: Record<string, number> | undefined): number {
  return Object.values(values ?? {}).reduce((sum, value) => {
    const asNumber = typeof value === "number" ? value : Number(value)
    return sum + (Number.isFinite(asNumber) ? asNumber : 0)
  }, 0)
}

function formatTagsChangedSummary(details: AutomationActivity["details"], outcome?: AutomationActivity["outcome"]): string {
  const addedTotal = sumRecordValues(details?.added)
  const removedTotal = sumRecordValues(details?.removed)
  const parts: string[] = []
  const s = "preferences.workflowsOverview.summary"
  const ns = "instances"
  if (addedTotal > 0) parts.push(i18n.t(outcome === "dry-run" ? `${s}.taggedDryRun` : `${s}.tagged`, { ns, count: addedTotal }))
  if (removedTotal > 0) parts.push(i18n.t(outcome === "dry-run" ? `${s}.untaggedDryRun` : `${s}.untagged`, { ns, count: removedTotal }))
  return parts.join(", ") || i18n.t(`${s}.tagOperation`, { ns })
}

function formatCategoryChangedSummary(details: AutomationActivity["details"], outcome?: AutomationActivity["outcome"]): string {
  const total = sumRecordValues(details?.categories)
  const s = "preferences.workflowsOverview.summary"
  return i18n.t(outcome === "dry-run" ? `${s}.movedDryRun` : `${s}.moved`, { ns: "instances", count: total })
}

function formatSpeedLimitsSummary(details: AutomationActivity["details"], outcome?: AutomationActivity["outcome"]): string {
  const total = sumRecordValues(details?.limits)
  const s = "preferences.workflowsOverview.summary"
  return i18n.t(outcome === "dry-run" ? `${s}.limitedDryRun` : `${s}.limited`, { ns: "instances", count: total })
}

function formatShareLimitsSummary(details: AutomationActivity["details"], outcome?: AutomationActivity["outcome"]): string {
  const total = sumRecordValues(details?.limits)
  const s = "preferences.workflowsOverview.summary"
  return i18n.t(outcome === "dry-run" ? `${s}.limitedDryRun` : `${s}.limited`, { ns: "instances", count: total })
}

function formatPausedSummary(details: AutomationActivity["details"], outcome?: AutomationActivity["outcome"]): string {
  const count = details?.count ?? 0
  const s = "preferences.workflowsOverview.summary"
  return i18n.t(outcome === "dry-run" ? `${s}.pausedDryRun` : `${s}.paused`, { ns: "instances", count })
}

function formatResumedSummary(details: AutomationActivity["details"], outcome?: AutomationActivity["outcome"]): string {
  const count = details?.count ?? 0
  const s = "preferences.workflowsOverview.summary"
  return i18n.t(outcome === "dry-run" ? `${s}.resumedDryRun` : `${s}.resumed`, { ns: "instances", count })
}

function formatRecheckedSummary(details: AutomationActivity["details"], outcome?: AutomationActivity["outcome"]): string {
  const count = details?.count ?? 0
  const s = "preferences.workflowsOverview.summary"
  return i18n.t(outcome === "dry-run" ? `${s}.recheckedDryRun` : `${s}.rechecked`, { ns: "instances", count })
}

function formatReannouncedSummary(details: AutomationActivity["details"], outcome?: AutomationActivity["outcome"]): string {
  const count = details?.count ?? 0
  const s = "preferences.workflowsOverview.summary"
  return i18n.t(outcome === "dry-run" ? `${s}.reannouncedDryRun` : `${s}.reannounced`, { ns: "instances", count })
}

function formatMovedSummary(details: AutomationActivity["details"], outcome?: AutomationActivity["outcome"]): string {
  const count = sumRecordValues(details?.paths)
  const s = "preferences.workflowsOverview.summary"
  if (outcome === "failed") {
    return i18n.t(`${s}.moveFailed`, { ns: "instances", count })
  }
  return i18n.t(outcome === "dry-run" ? `${s}.movedDryRun` : `${s}.moved`, { ns: "instances", count })
}

function formatExternalProgramSummary(details: AutomationActivity["details"], outcome?: AutomationActivity["outcome"]): string {
  const s = "preferences.workflowsOverview.summary"
  const ns = "instances"
  const programName = details?.programName
    ?? (typeof details?.programId === "number" ? i18n.t(`${s}.programFallback`, { ns, id: details.programId }) : i18n.t("preferences.workflowsOverview.actions.externalProgram", { ns }))
  if (outcome === "dry-run") {
    return i18n.t(`${s}.programWouldRun`, { ns, name: programName })
  }
  return outcome === "failed" ? i18n.t(`${s}.programFailed`, { ns, name: programName }) : i18n.t(`${s}.programExecuted`, { ns, name: programName })
}

function formatExportedToInstanceSummary(details: AutomationActivity["details"], outcome?: AutomationActivity["outcome"]): string {
  const count = details?.count ?? 0
  const s = "preferences.workflowsOverview.summary"
  const ns = "instances"
  if (outcome === "failed") {
    return i18n.t(`${s}.exportFailed`, { ns, count })
  }
  return i18n.t(outcome === "dry-run" ? `${s}.exportedDryRun` : `${s}.exported`, { ns, count })
}

function formatDeleteDryRunSummary(details: AutomationActivity["details"], action: AutomationActivity["action"]): string {
  const count = details?.count ?? 0
  const s = "preferences.workflowsOverview.summary"
  const ns = "instances"
  const labelKeys: Record<string, string> = {
    deleted_ratio: "deleteLabelRatio",
    deleted_seeding: "deleteLabelSeeding",
    deleted_unregistered: "deleteLabelUnregistered",
  }
  const label = i18n.t(`${s}.${labelKeys[action] ?? "deleteLabelCondition"}`, { ns })
  return i18n.t(`${s}.deleteDryRun`, { ns, count, label })
}

const OUTCOME_FILTERS = ["success", "errors", "skipped"] as const
type OutcomeFilter = typeof OUTCOME_FILTERS[number]

const OUTCOME_FILTER_LABEL_KEYS = {
  success: "preferences.workflowsOverview.success",
  errors: "preferences.workflowsOverview.errors",
  skipped: "preferences.workflowsOverview.skipped",
} as const satisfies Record<OutcomeFilter, string>

function outcomeFilterOf(outcome: AutomationActivity["outcome"]): OutcomeFilter {
  if (outcome === "failed") return "errors"
  if (outcome === "skipped") return "skipped"
  return "success"
}

function countByOutcomeFilter(events: AutomationActivity[]): Record<OutcomeFilter, number> {
  const counts = { success: 0, errors: 0, skipped: 0 }
  for (const event of events) counts[outcomeFilterOf(event.outcome)]++
  return counts
}

function InstanceOutcomeFilter({ instanceId, children }: { instanceId: number; children: (outcome: ListFilterState<OutcomeFilter>) => ReactNode }) {
  const outcome = useListFilter(`workflow-activity:${instanceId}`, OUTCOME_FILTERS)
  return children(outcome)
}

const EXPANDED_SETTING_KEY = "qui-workflows-open-instances"

function parseExpanded(raw: string): string[] | null {
  const value: unknown = JSON.parse(raw)
  return Array.isArray(value) ? value.filter((id): id is string => typeof id === "string") : null
}

const EXPANDED_SETTING = { defaultValue: null, parse: parseExpanded }

interface PreviewTarget {
  scope: WorkflowScope
  instanceId: number
  rule: AutomationRule
  generation: number
}

function fetchPreview(target: PreviewTarget, page: Pick<AutomationPreviewInput, "previewLimit" | "previewOffset" | "previewView">) {
  return previewScopedRule(target.scope, target.instanceId, { ...target.rule, enabled: true, ...page })
}

function isSamePreview(a: PreviewTarget, b: PreviewTarget): boolean {
  return a.generation === b.generation
}

export function WorkflowsOverview() {
  const { t } = useTranslation("instances")
  const { instances } = useInstances()
  const queryClient = useQueryClient()

  useActivityStream()

  useQuery({
    queryKey: ["json-editor-chunk"],
    queryFn: () => preloadJsonEditor().then(() => true),
    staleTime: Infinity,
    retry: false,
  })

  const [expandedInstances, setExpandedInstances] = useClientSetting<string[] | null>(EXPANDED_SETTING_KEY, EXPANDED_SETTING)
  const settingsSettled = useClientSettingsSettled()
  const [dialogOpen, setDialogOpen] = useState(false)
  const [editing, setEditing] = useState<{ scope: WorkflowScope; rule: AutomationRule | null; startInstanceId?: number; key: number } | null>(null)
  const [deleteConfirm, setDeleteConfirm] = useState<{ scope: WorkflowScope; rule: AutomationRule } | null>(null)
  const [runNowTarget, setRunNowTarget] = useState<RunWorkflowNowTarget | null>(null)
  const [enableConfirm, setEnableConfirm] = useState<PreviewTarget & {
    preview: AutomationPreviewResult | null
    isInitialLoading: boolean
    error?: string
  } | null>(null)
  const [previewView, setPreviewView] = useState<PreviewView>("needed")
  const [isLoadingPreviewView, setIsLoadingPreviewView] = useState(false)
  const [isExporting, setIsExporting] = useState(false)
  const previewPageSize = 25
  const previewGeneration = useRef(0)

  const reorderRules = useMutation<
    void,
    Error,
    { scope: WorkflowScope; orderedIds: number[] },
    { previousRules?: AutomationRule[] }
  >({
    scope: { id: "workflow-reorder" },
    mutationFn: ({ scope, orderedIds }) => reorderScopedRules(scope, orderedIds),
    onMutate: async ({ scope, orderedIds }) => {
      await queryClient.cancelQueries({ queryKey: rulesQueryKey(scope) })

      const previousRules = queryClient.getQueryData<AutomationRule[]>(rulesQueryKey(scope))
      if (!previousRules) {
        return {}
      }

      const ruleByID = new Map(previousRules.map(r => [r.id, r]))
      const nextRules: AutomationRule[] = []
      for (let i = 0; i < orderedIds.length; i++) {
        const id = orderedIds[i]
        const rule = ruleByID.get(id)
        if (!rule) continue
        nextRules.push({ ...rule, sortOrder: i + 1 })
      }

      queryClient.setQueryData<AutomationRule[]>(rulesQueryKey(scope), nextRules)

      return { previousRules }
    },
    onError: (error, { scope }, context) => {
      if (context?.previousRules) {
        queryClient.setQueryData<AutomationRule[]>(rulesQueryKey(scope), context.previousRules)
      }
      toast.error(error instanceof Error ? error.message : t("preferences.workflowsOverview.toast.reorderFailed"))
    },
    onSettled: (_, __, { scope }) => {
      invalidateRules(queryClient, scope)
    },
  })

  const [jsonEdit, setJsonEdit] = useState<{ scope: WorkflowScope; rule: AutomationRule } | null>(null)

  const [workflowImportOpen, setWorkflowImportOpen] = useState(false)
  const [workflowExportOpen, setWorkflowExportOpen] = useState(false)

  const { formatISOTimestamp } = useDateTimeFormatters()
  const [activitySearchMap, setActivitySearchMap] = useState<Record<number, string>>({})
  const [clearDaysMap, setClearDaysMap] = useState<Record<number, string>>({})
  const [displayLimitMap, setDisplayLimitMap] = useState<Record<number, number>>({})
  const [activityRunDialog, setActivityRunDialog] = useState<{ instanceId: number; activity: AutomationActivity } | null>(null)
  const [pendingDeletesDialog, setPendingDeletesDialog] = useState<{ instanceId: number; ruleId: number; ruleName: string } | null>(null)
  const [moveToGlobal, setMoveToGlobal] = useState<{ instanceId: number; rule: AutomationRule } | null>(null)

  const { data: trackerCustomizations } = useTrackerCustomizations()
  const { data: trackerIcons } = useTrackerIcons()
  const incognito = useIncognito()

  const domainToCustomization = useMemo(() => {
    const map = new Map<string, { displayName: string; domains: string[] }>()
    for (const custom of trackerCustomizations ?? []) {
      for (const domain of custom.domains) {
        map.set(domain.toLowerCase(), {
          displayName: custom.displayName,
          domains: custom.domains,
        })
      }
    }
    return map
  }, [trackerCustomizations])

  const getTrackerDisplay = useCallback((domain: string): { displayName: string; iconDomain: string; isCustomized: boolean } => {
    if (incognito.on) {
      const fake = incognito.tracker(domain)
      return { displayName: fake, iconDomain: fake, isCustomized: false }
    }
    const customization = domainToCustomization.get(domain.toLowerCase())
    if (customization) {
      return {
        displayName: customization.displayName,
        iconDomain: pickTrackerIconDomain(trackerIcons, customization.domains, domain),
        isCustomized: true,
      }
    }
    return {
      displayName: domain,
      iconDomain: domain,
      isCustomized: false,
    }
  }, [domainToCustomization, incognito, trackerIcons])

  const { toggle: toggleEnabled, remove: deleteRule, duplicate: duplicateRule, clearActivity, takeTempId } = useWorkflowRuleMutations()
  const togglingIds = usePendingIds(TOGGLE_RULE_MUTATION_KEY)
  const runningIds = usePendingIds(RUN_RULE_MUTATION_KEY)

  const showResultAction = (instanceId: number, activities: AutomationActivity[] | undefined) => {
    const activity = runResultActivity(activities)
    if (!activity) return undefined
    return {
      label: t("preferences.workflowsOverview.toast.showResult"),
      onClick: () => setActivityRunDialog({ instanceId, activity }),
    }
  }

  const dryRunRule = useMutation({
    mutationKey: RUN_RULE_MUTATION_KEY,
    mutationFn: ({ instanceId, rule }: { instanceId: number; rule: Automation; id: number }) =>
      api.dryRunAutomation(instanceId, toDryRunInput(rule)),
    onMutate: ({ rule }) => toast.loading(t("preferences.workflowsOverview.toast.dryRunRunning", { name: rule.name })),
    onSuccess: (result, { instanceId, rule }, toastId) => {
      if (result.activities?.some(activity => activity.action === "rule_skipped")) {
        toast.warning(t("preferences.runWorkflowNow.toast.skipped", { name: rule.name }), { id: toastId })
      } else {
        toast.success(t("preferences.workflowsOverview.toast.dryRunCompleted", { name: rule.name }), { id: toastId, action: showResultAction(instanceId, result.activities) })
      }
      void queryClient.invalidateQueries({ queryKey: ["automation-activity", instanceId] })
    },
    onError: (error, _variables, toastId) => {
      toast.error(error instanceof Error ? error.message : t("preferences.workflowsOverview.toast.dryRunFailed"), { id: toastId })
    },
  })

  const previewRule = useMutation({
    mutationFn: ({ target, view }: { target: PreviewTarget; view: PreviewView }) =>
      fetchPreview(target, { previewLimit: previewPageSize, previewOffset: 0, previewView: view }),
    onSuccess: (preview, { target }) => {
      setEnableConfirm(prev => prev && isSamePreview(prev, target) ? { ...prev, preview, isInitialLoading: false } : prev)
    },
    onError: (error, { target }) => {
      const message = error instanceof Error ? error.message : t("preferences.workflowsOverview.toast.previewFailed")
      setEnableConfirm(prev => prev && isSamePreview(prev, target) ? { ...prev, isInitialLoading: false, error: message } : prev)
    },
  })

  const loadMorePreview = useMutation({
    mutationFn: ({ target, offset }: { target: PreviewTarget; offset: number }) =>
      fetchPreview(target, { previewLimit: previewPageSize, previewOffset: offset, previewView }),
    onSuccess: (preview, { target }) => {
      setEnableConfirm(prev => {
        if (!prev?.preview || !isSamePreview(prev, target)) return prev
        return {
          ...prev,
          preview: {
            ...prev.preview,
            examples: [...prev.preview.examples, ...preview.examples],
            totalMatches: preview.totalMatches,
            waitingCount: preview.waitingCount,
          },
        }
      })
    },
    onError: (error) => {
      toast.error(error instanceof Error ? error.message : t("preferences.workflowsOverview.toast.loadMoreFailed"))
    },
  })

  const createWorkflow = useMutation({
    mutationFn: ({ scope, payload }: { scope: WorkflowScope; payload: Parameters<typeof api.createAutomation>[1] }) =>
      createScopedRule(scope, payload),
    onSuccess: (_, { scope }) => {
      invalidateRules(queryClient, scope)
    },
    onError: (error) => {
      toast.error(error instanceof Error ? error.message : t("preferences.workflowsOverview.toast.createFailed"))
    },
  })

  const getExistingNames = useCallback(async (scope: WorkflowScope): Promise<string[] | null> => {
    try {
      return await loadRuleNames(queryClient, scope)
    } catch (error) {
      toast.error(error instanceof Error ? error.message : t("preferences.workflowsOverview.toast.createFailed"))
      return null
    }
  }, [queryClient, t])

  const handleExport = useCallback(async (rule: AutomationRule) => {
    const exportData = toExportFormat(rule)
    const json = toExportJSON(exportData)
    try {
      await copyTextToClipboard(json)
      toast.success(t("preferences.workflowsOverview.toast.workflowCopied"))
    } catch {
      toast.error(t("preferences.workflowsOverview.toast.copyFailed"))
    }
  }, [t])

  const handleDuplicate = useCallback(async (scope: WorkflowScope, rule: AutomationRule) => {
    const existingNames = await getExistingNames(scope)
    if (!existingNames) return
    duplicateRule.mutate({ scope, source: rule, payload: toDuplicateInput(rule, existingNames), tempId: takeTempId() })
  }, [getExistingNames, duplicateRule, takeTempId])

  const handleCopyToInstance = useCallback(async (sourceRule: Automation, targetInstanceId: number) => {
    const existingNames = await getExistingNames(instanceScope(targetInstanceId))
    if (!existingNames) return
    const input = toCopyInput(sourceRule, existingNames)
    createWorkflow.mutate(
      { scope: instanceScope(targetInstanceId), payload: input },
      {
        onSuccess: () => {
          const targetInstance = instances?.find(i => i.id === targetInstanceId)
          toast.success(t("preferences.workflowsOverview.toast.copiedWorkflow", {
            name: input.name,
            instance: targetInstance?.name ?? "instance",
          }))
        },
      }
    )
  }, [getExistingNames, createWorkflow, instances, t])

  const isDeleteRule = (rule: AutomationRule): boolean => {
    return rule.conditions?.delete?.enabled === true
  }

  const isCategoryRule = (rule: AutomationRule): boolean => {
    return rule.conditions?.category?.enabled === true
  }

  const isTagRule = (rule: AutomationRule): boolean => {
    if (isDeleteRule(rule) || isCategoryRule(rule)) return false
    return getRuleTagActions(rule).some(action => action?.enabled)
  }

  const previewCondition = (rule: AutomationRule) => {
    if (isDeleteRule(rule)) return rule.conditions?.delete?.condition
    if (isCategoryRule(rule)) return rule.conditions?.category?.condition
    return getRuleTagActions(rule).find(action => action?.enabled && action?.condition)?.condition
  }

  const handleToggle = (scope: WorkflowScope, rule: AutomationRule, previewInstanceId: number | undefined) => {
    if (togglingIds.has(rule.id)) return
    if (previewInstanceId !== undefined && !rule.enabled && (isDeleteRule(rule) || isCategoryRule(rule) || isTagRule(rule))) {
      const target = { scope, instanceId: previewInstanceId, rule, generation: ++previewGeneration.current }
      setPreviewView("needed")
      setIsLoadingPreviewView(false)
      setEnableConfirm({ ...target, preview: null, isInitialLoading: true })
      previewRule.mutate({ target, view: "needed" })
    } else {
      toggleEnabled.mutate({ scope, rule, id: rule.id })
    }
  }

  const ruleUsesFreeSpace = (rule: AutomationRule): boolean => {
    if (!isDeleteRule(rule)) return false
    return conditionUsesField(rule.conditions?.delete?.condition, "FREE_SPACE")
  }

  const handlePreviewViewChange = async (newView: PreviewView) => {
    if (!enableConfirm) return
    const current = enableConfirm
    const target = { ...current, generation: ++previewGeneration.current }
    setEnableConfirm(prev => prev && isSamePreview(prev, current) ? { ...prev, generation: target.generation } : prev)
    setPreviewView(newView)
    setIsLoadingPreviewView(true)
    try {
      const preview = await fetchPreview(target, { previewLimit: previewPageSize, previewOffset: 0, previewView: newView })
      setEnableConfirm(prev => prev && isSamePreview(prev, target) ? { ...prev, preview, isInitialLoading: false } : prev)
    } catch (error) {
      toast.error(error instanceof Error ? error.message : t("preferences.workflowsOverview.toast.switchViewFailed"))
    } finally {
      if (previewGeneration.current === target.generation) setIsLoadingPreviewView(false)
    }
  }

  const handlePreviewInstanceChange = (instanceId: number) => {
    if (!enableConfirm || enableConfirm.instanceId === instanceId) return
    const target = { scope: enableConfirm.scope, instanceId, rule: enableConfirm.rule, generation: ++previewGeneration.current }
    setIsLoadingPreviewView(false)
    setEnableConfirm({ ...target, preview: null, isInitialLoading: true })
    previewRule.mutate({ target, view: previewView })
  }

  const csvColumns: CsvColumn<AutomationPreviewTorrent>[] = [
    { header: t("preferences.workflowDialog.csv.name"), accessor: item => item.name },
    { header: t("preferences.workflowDialog.csv.hash"), accessor: item => item.hash },
    { header: t("preferences.workflowDialog.csv.tracker"), accessor: item => item.tracker },
    { header: t("preferences.workflowDialog.csv.size"), accessor: item => formatBytes(item.size) },
    { header: t("preferences.workflowDialog.csv.ratio"), accessor: item => item.ratio === -1 ? t("preferences.workflowDialog.infinity") : item.ratio.toFixed(2) },
    { header: t("preferences.workflowDialog.csv.seedingTimeSeconds"), accessor: item => item.seedingTime },
    { header: t("preferences.workflowDialog.csv.category"), accessor: item => item.category },
    { header: t("preferences.workflowDialog.csv.tags"), accessor: item => item.tags },
    { header: t("preferences.workflowDialog.csv.state"), accessor: item => item.state },
    { header: t("preferences.workflowDialog.csv.addedOn"), accessor: item => item.addedOn },
    { header: t("preferences.workflowDialog.csv.path"), accessor: item => item.contentPath ?? "" },
    ...(enableConfirm?.rule.conditions?.delete?.enabled ? [{ header: t("preferences.workflowDialog.csv.deletes"), accessor: (item: AutomationPreviewTorrent) => item.waitsUntil ? new Date(item.waitsUntil * 1000).toISOString() : t("preferences.workflowDialog.csv.deletesNow") }] : []),
  ]

  const handleExportPreviewCsv = async () => {
    if (!enableConfirm?.preview) return

    setIsExporting(true)
    const total = previewRowCount(enableConfirm.preview)
    const toastId = toast.loading(t("preferences.workflowsOverview.toast.exportProgress", { count: total, done: formatCount(0), total: formatCount(total) }))
    try {
      const pageSize = 500
      const allItems: AutomationPreviewTorrent[] = []
      let offset = 0

      while (allItems.length < total) {
        const result = await fetchPreview(enableConfirm, { previewLimit: pageSize, previewOffset: offset, previewView })
        allItems.push(...result.examples)
        offset += pageSize
        toast.loading(t("preferences.workflowsOverview.toast.exportProgress", { count: total, done: formatCount(allItems.length), total: formatCount(total) }), { id: toastId })
        if (result.examples.length === 0) break
      }

      const csv = toCsv(allItems, csvColumns)
      const ruleName = (enableConfirm.rule.name || t("preferences.workflowDialog.automationFallbackName")).replace(/[^a-zA-Z0-9-_]/g, "_")
      downloadBlob(csv, `${ruleName}_preview.csv`)
      toast.success(t("preferences.workflowsOverview.toast.exportedTorrents", { count: allItems.length, total: formatCount(allItems.length) }), { id: toastId })
    } catch (error) {
      toast.error(error instanceof Error ? error.message : t("preferences.workflowsOverview.toast.exportFailed"), { id: toastId })
    } finally {
      setIsExporting(false)
    }
  }

  const enableNote = enableConfirm?.scope.kind === "global"
    ? t("preferences.workflowsOverview.global.enableEverywhere")
    : t("preferences.workflowsOverview.enableRuleImmediately")

  const confirmEnableRule = () => {
    if (enableConfirm) {
      toggleEnabled.mutate({ scope: enableConfirm.scope, rule: enableConfirm.rule, id: enableConfirm.rule.id })
      setEnableConfirm(null)
    }
  }

  const handleLoadMorePreview = () => {
    if (!enableConfirm?.preview) {
      return
    }
    loadMorePreview.mutate({
      target: enableConfirm,
      offset: enableConfirm.preview.examples.length,
    })
  }

  const activeInstances = useMemo(
    () => (instances ?? []).filter((inst) => inst.isActive),
    [instances]
  )

  const rulesQueries = useQueries({
    queries: activeInstances.map((instance) => instanceRulesQueryOptions(instance.id)),
  })

  const activityQueries = useQueries({
    queries: activeInstances.map((instance) => instanceActivityQueryOptions(instance.id)),
  })

  const pendingDeleteQueries = useQueries({
    queries: activeInstances.map((instance) => ({
      queryKey: pendingDeletesQueryKey(instance.id),
      queryFn: () => api.getPendingDeletes(instance.id),
      staleTime: 5000,
    })),
  })

  const pendingDeletesOf = (instanceId: number, ruleId: number): PendingDeleteGroup | undefined => {
    const index = activeInstances.findIndex((instance) => instance.id === instanceId)
    return pendingDeleteQueries[index]?.data?.rules.find((group) => group.ruleId === ruleId)
  }

  const globalRulesQuery = useQuery(globalRulesQueryOptions())
  const globalDeleteRules = (globalRulesQuery.data ?? []).filter(deletesForReal)
  const globalPendingDeletesOn = (instanceId: number) => inCardOrder(globalDeleteRules).flatMap(rule => {
    const torrents = pendingDeletesOf(instanceId, rule.id)?.torrents ?? []
    return torrents.length > 0 ? [{ rule, count: torrents.length }] : []
  })

  const outcomeBadges: Record<AutomationActivity["outcome"], Pick<ComponentProps<typeof Badge>, "variant" | "className">> = {
    success: { variant: "success" },
    failed: { variant: "outline", className: "bg-destructive/10 text-destructive border-destructive/30" },
    "dry-run": { variant: "info" },
    skipped: { variant: "warning" },
  }

  const actionClasses: Record<AutomationActivity["action"], string> = {
    deleted_ratio: "bg-chart-5/10 border-chart-5/20",
    deleted_seeding: "bg-chart-5/10 border-chart-5/20",
    deleted_unregistered: "bg-chart-5/10 border-chart-5/20",
    deleted_condition: "bg-chart-5/10 border-chart-5/20",
    delete_failed: "bg-destructive/10 text-destructive border-destructive/30",
    limit_failed: "bg-warning/10 text-warning border-warning/20",
    tags_changed: "bg-chart-3/10 border-chart-3/20",
    category_changed: "bg-chart-3/10 border-chart-3/20",
    speed_limits_changed: "bg-chart-3/10 border-chart-3/20",
    share_limits_changed: "bg-chart-3/10 border-chart-3/20",
    paused: "bg-chart-4/10 border-chart-4/20",
    resumed: "bg-chart-4/10 border-chart-4/20",
    rechecked: "bg-chart-4/10 border-chart-4/20",
    reannounced: "bg-chart-4/10 border-chart-4/20",
    moved: "bg-chart-2/10 border-chart-2/20",
    external_program: "bg-chart-1/10 border-chart-1/20",
    auto_managed: "bg-chart-3/10 border-chart-3/20",
    exported_to_instance: "bg-chart-2/10 border-chart-2/20",
    transferred_to_instance: "bg-chart-2/10 border-chart-2/20",
    dry_run_no_match: "bg-muted text-muted-foreground border-muted-foreground/30",
    delete_waiting: "bg-muted text-muted-foreground border-muted-foreground/30",
    unregistered_wait_started: "bg-warning/10 text-warning border-warning/20",
    unregistered_wait_ended: "bg-muted text-muted-foreground border-muted-foreground/30",
    rule_skipped: "bg-warning/10 text-warning border-warning/20",
  }

  const warmEditor = (instanceId: number) => warmWorkflowEditor(queryClient, instanceId)

  const handleExpandedChange = (value: string[]) => {
    for (const instance of activeInstances) {
      if (value.includes(String(instance.id))) warmEditor(instance.id)
    }
    if (value.includes("global")) {
      for (const instanceId of globalEditorInstanceIds(globalRulesQuery.data ?? [], activeInstances)) warmEditor(instanceId)
    }
    setExpandedInstances(value)
  }

  const openEditor = (scope: WorkflowScope, rule: AutomationRule | null, startInstanceId?: number) => {
    const warmId = scope.kind === "instance" ? scope.instanceId : startInstanceId
    if (warmId !== undefined) warmEditor(warmId)
    setEditing(prev => ({ scope, rule, startInstanceId, key: (prev?.key ?? 0) + 1 }))
    setDialogOpen(true)
  }

  if (!instances) {
    return (
      <Card>
        <CardHeader>
          <OverviewCardHeading title={t("preferences.workflowsOverview.title")} description={t("preferences.workflowsOverview.description")} />
        </CardHeader>
        <CardContent>
          <ListPlaceholder rows={2} />
        </CardContent>
      </Card>
    )
  }

  if (instances.length === 0) {
    return (
      <Card>
        <CardHeader>
          <OverviewCardHeading title={t("preferences.workflowsOverview.title")} description={t("preferences.workflowsOverview.noInstancesDescription")} />
        </CardHeader>
        <CardContent>
          <Button asChild variant="outline" size="sm">
            <Link to="/settings" search={{ tab: "instances" as const }}>
              <Settings className="h-4 w-4" />
              {t("preferences.workflowsOverview.openInstanceSettings")}
            </Link>
          </Button>
        </CardContent>
      </Card>
    )
  }

  return (
    <Card className="pb-0">
      <CardHeader className="max-sm:has-data-[slot=card-action]:grid-cols-1">
        <OverviewCardHeading
          title={t("preferences.workflowsOverview.title")}
          description={t("preferences.workflowsOverview.description")}
          help={t("preferences.workflowsOverview.tooltip")}
        />
        <CardAction className="flex items-center gap-2 max-sm:col-start-1 max-sm:row-span-1 max-sm:row-start-3 max-sm:mt-2 max-sm:justify-self-stretch max-sm:*:h-10 max-sm:*:flex-1">
          <Button variant="outline" size="sm" onClick={() => setWorkflowImportOpen(true)}>
            <Upload className="h-4 w-4 mr-2" />
            {t("preferences.workflowsOverview.import")}
          </Button>
          <Button variant="outline" size="sm" onClick={() => setWorkflowExportOpen(true)}>
            <Download className="h-4 w-4 mr-2" />
            {t("preferences.workflowsOverview.export")}
          </Button>
        </CardAction>
      </CardHeader>

      <CardContent className="p-0">
        {activeInstances.length === 0 && (
          <div className="flex flex-wrap items-center justify-between gap-3 border-t px-6 py-4">
            <p className="text-sm text-muted-foreground">{t("preferences.workflowsOverview.allInstancesOffDescription")}</p>
            <Button asChild variant="outline" size="sm">
              <Link to="/settings" search={{ tab: "instances" as const }}>
                <Settings className="h-4 w-4" />
                {t("preferences.workflowsOverview.openInstanceSettings")}
              </Link>
            </Button>
          </div>
        )}
        <Accordion
          type="multiple"
          value={expandedInstances ?? (activeInstances.length === 1 ? [String(activeInstances[0].id)] : [])}
          onValueChange={handleExpandedChange}
          disabled={!settingsSettled}
          className="border-t"
        >
          <GlobalWorkflowsItem
            instances={activeInstances}
            togglingIds={togglingIds}
            runningIds={runningIds}
            onWarmEditor={warmEditor}
            onReorder={(orderedIds) => reorderRules.mutate({ scope: GLOBAL_SCOPE, orderedIds })}
            onToggle={(rule, previewInstanceId) => handleToggle(GLOBAL_SCOPE, rule, previewInstanceId)}
            onDelete={(rule) => setDeleteConfirm({ scope: GLOBAL_SCOPE, rule })}
            onDuplicate={(rule) => handleDuplicate(GLOBAL_SCOPE, rule)}
            onEditJson={(rule) => setJsonEdit({ scope: GLOBAL_SCOPE, rule })}
            onExport={handleExport}
            onAdd={(startInstanceId) => openEditor(GLOBAL_SCOPE, null, startInstanceId)}
            onEdit={(rule, startInstanceId) => openEditor(GLOBAL_SCOPE, rule, startInstanceId)}
            onShowResult={(instanceId, activity) => setActivityRunDialog({ instanceId, activity })}
          />
          {activeInstances.map((instance, index) => <InstanceOutcomeFilter key={instance.id} instanceId={instance.id}>{outcome => {
            const rulesQuery = rulesQueries[index]
            const rules = rulesQuery?.data ?? []
            const sortedRules = inCardOrder(rules)
            const enabledRulesCount = rules.filter(r => r.enabled).length

            const activityQuery = activityQueries[index]
            const events = activityQuery?.data ?? []
            const activityStats = computeActivityStats(events)
            const activitySearchTerm = (activitySearchMap[instance.id] ?? "").toLowerCase().trim()
            const displayLimit = displayLimitMap[instance.id] ?? 50

            const searchedEvents = events.filter((e) => {
              if (!activitySearchTerm) return true
              const nameMatch = e.torrentName?.toLowerCase().includes(activitySearchTerm)
              const hashMatch = e.hash.toLowerCase().includes(activitySearchTerm)
              const ruleMatch = [e.ruleName, ...(e.details?.rules ?? []).map((rule) => rule.name)]
                .some((name) => name?.toLowerCase().includes(activitySearchTerm))
              return nameMatch || hashMatch || ruleMatch
            })
            const outcomeCounts = countByOutcomeFilter(searchedEvents)
            const allFilteredEvents = searchedEvents.filter((e) => outcome.matches(outcomeFilterOf(e.outcome)))
            const filteredEvents = allFilteredEvents.slice(0, displayLimit)
            const hasMoreEvents = allFilteredEvents.length > displayLimit
            const globalPending = globalPendingDeletesOn(instance.id)

            return (
              <AccordionItem value={String(instance.id)}>
                <AccordionTrigger className="px-6 py-4 hover:no-underline group">
                  <div className="flex items-center justify-between w-full pr-4">
                    <div className="flex items-center gap-3 min-w-0">
                      <span className="font-medium truncate">{instance.name}</span>
                      {rules.length > 0 && (
                        <Badge variant={enabledRulesCount > 0 ? "success" : "outline"}>
                          {t("preferences.workflowsOverview.activeCount", { enabled: formatCount(enabledRulesCount), total: formatCount(rules.length) })}
                        </Badge>
                      )}
                      {activityStats.deletionsToday > 0 && (
                        <Badge variant="success">
                          {t("preferences.workflowsOverview.deletedToday", { count: activityStats.deletionsToday })}
                        </Badge>
                      )}
                      {activityStats.failedToday > 0 && (
                        <Badge variant="outline" className="bg-destructive/10 text-destructive border-destructive/30">
                          {t("preferences.workflowsOverview.failed", { count: activityStats.failedToday })}
                        </Badge>
                      )}
                    </div>

                    <div className="flex items-center gap-4">
                      {activityStats.lastActivity && (
                        <span className="text-xs text-muted-foreground hidden sm:block">
                          {formatRelativeTime(activityStats.lastActivity)}
                        </span>
                      )}
                    </div>
                  </div>
                </AccordionTrigger>

                <AccordionContent className="px-6 pb-4">
                  <div className="space-y-4">
                    {rulesQuery?.isError ? (
                      <SectionError queries={[rulesQuery]} />
                    ) : rulesQuery?.isLoading ? (
                      <ListPlaceholder rows={2} />
                    ) : sortedRules.length === 0 ? (
                      <div className="flex flex-col items-center justify-center py-6 text-center space-y-2 border border-dashed rounded-lg">
                        <p className="text-sm text-muted-foreground">
                          {t("preferences.workflowsOverview.noAutomationsConfigured")}
                        </p>
                        <Button
                          variant="outline"
                          size="sm"
                          onClick={() => openEditor(instanceScope(instance.id), null)}
                          onPointerEnter={() => warmEditor(instance.id)}
                          onFocus={() => warmEditor(instance.id)}
                        >
                          <Plus className="h-4 w-4 mr-2" />
                          {t("preferences.workflowsOverview.addFirstRule")}
                        </Button>
                      </div>
                    ) : (
                      <div className="space-y-2" onPointerEnter={() => warmEditor(instance.id)} onFocus={() => warmEditor(instance.id)}>
                        <SortableRuleList
                          rules={sortedRules}
                          onReorder={(orderedIds) => reorderRules.mutate({ scope: instanceScope(instance.id), orderedIds })}
                        >
                          {(rule, disableDrag) => (
                            <SortableRulePreview
                              key={rule.id}
                              rule={rule}
                              otherInstances={activeInstances.filter(i => i.id !== instance.id)}
                              onToggle={() => handleToggle(instanceScope(instance.id), rule, instance.id)}
                              isToggling={togglingIds.has(rule.id)}
                              isRunning={runningIds.has(rule.id)}
                              onEdit={() => openEditor(instanceScope(instance.id), rule)}
                              onDelete={() => setDeleteConfirm({ scope: instanceScope(instance.id), rule })}
                              onRunDryRun={() => dryRunRule.mutate({ instanceId: instance.id, rule, id: rule.id })}
                              onRunNow={() => setRunNowTarget({ instanceId: instance.id, rule })}
                              onDuplicate={() => handleDuplicate(instanceScope(instance.id), rule)}
                              onCopyToInstance={(targetId) => handleCopyToInstance(rule, targetId)}
                              onMoveToGlobal={() => setMoveToGlobal({ instanceId: instance.id, rule })}
                              onEditJson={() => setJsonEdit({ scope: instanceScope(instance.id), rule })}
                              onExport={() => handleExport(rule)}
                              pendingDeleteCount={deletesForReal(rule) ? pendingDeletesOf(instance.id, rule.id)?.torrents.length ?? 0 : 0}
                              onShowPendingDeletes={() => setPendingDeletesDialog({ instanceId: instance.id, ruleId: rule.id, ruleName: rule.name })}
                              disableDrag={disableDrag}
                            />
                          )}
                        </SortableRuleList>
                        <Button
                          variant="outline"
                          size="sm"
                          onClick={() => openEditor(instanceScope(instance.id), null)}
                          className="w-full"
                        >
                          <Plus className="h-4 w-4 mr-2" />
                          {t("preferences.workflowsOverview.addRule")}
                        </Button>
                      </div>
                    )}

                    {globalPending.length > 0 && (
                      <div className="flex flex-wrap items-center gap-1.5">
                        <span className="text-xs text-muted-foreground">{t("preferences.workflowsOverview.global.pendingHere")}</span>
                        {globalPending.map(({ rule, count }) => {
                          const name = t("preferences.workflowsOverview.global.nameMarked", { name: rule.name })
                          return (
                            <Badge key={rule.id} asChild variant="warning" size="sm" className="cursor-pointer max-w-full">
                              <button type="button" onClick={() => setPendingDeletesDialog({ instanceId: instance.id, ruleId: rule.id, ruleName: name })}>
                                <Clock className="h-3 w-3 shrink-0" />
                                <span className="truncate">{t("preferences.workflowsOverview.global.pendingLine", { name, waiting: t("preferences.pendingDeletes.count", { count }) })}</span>
                              </button>
                            </Badge>
                          )
                        })}
                      </div>
                    )}

                    <div className="space-y-3">
                      <ListFilter
                        filter={outcome}
                        label={t("preferences.workflowsOverview.outcomeFilter")}
                        options={OUTCOME_FILTERS.map(value => ({ value, label: t(OUTCOME_FILTER_LABEL_KEYS[value]), count: outcomeCounts[value] }))}
                      >
                        <div className="relative min-w-0 grow">
                          <Search className="pointer-events-none absolute left-2.5 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground" />
                          <Input
                            type="search"
                            placeholder={t("preferences.workflowsOverview.filterPlaceholder")}
                            aria-label={t("preferences.workflowsOverview.filterPlaceholder")}
                            value={activitySearchMap[instance.id] ?? ""}
                            onChange={(e) => setActivitySearchMap((prev) => ({
                              ...prev,
                              [instance.id]: e.target.value,
                            }))}
                            className="pl-9 h-8 text-sm"
                          />
                        </div>
                        <Tooltip>
                          <TooltipTrigger asChild>
                            <Button
                              type="button"
                              size="sm"
                              variant="outline"
                              disabled={activityQuery?.isFetching}
                              onClick={() => queryClient.invalidateQueries({
                                queryKey: ["automation-activity", instance.id],
                              })}
                              aria-label={t("preferences.workflowsOverview.refresh")}
                              className="shrink-0"
                            >
                              <RefreshCcw className={cn(
                                "h-3.5 w-3.5",
                                activityQuery?.isFetching && "animate-spin"
                              )} />
                            </Button>
                          </TooltipTrigger>
                          <TooltipContent>{t("preferences.workflowsOverview.refresh")}</TooltipContent>
                        </Tooltip>
                        <AlertDialog>
                          <Tooltip>
                            <TooltipTrigger asChild>
                              <span className="inline-flex shrink-0">
                                <AlertDialogTrigger asChild>
                                  <Button
                                    variant="outline"
                                    size="sm"
                                    disabled={events.length === 0}
                                    aria-label={t("preferences.workflowsOverview.clearActivityTitle")}
                                  >
                                    <Trash2 className="h-3.5 w-3.5" />
                                  </Button>
                                </AlertDialogTrigger>
                              </span>
                            </TooltipTrigger>
                            <TooltipContent>{t("preferences.workflowsOverview.clearActivityTitle")}</TooltipContent>
                          </Tooltip>
                          <AlertDialogContent>
                            <AlertDialogHeader>
                              <AlertDialogTitle>{t("preferences.workflowsOverview.clearActivityTitle")}</AlertDialogTitle>
                              <AlertDialogDescription>
                                {t("preferences.workflowsOverview.clearActivityDescription")}
                              </AlertDialogDescription>
                            </AlertDialogHeader>
                            <div className="py-4">
                              <label className="text-sm font-medium mb-2 block">
                                {t("preferences.workflowsOverview.keepActivityLabel")}
                              </label>
                              <Select
                                value={clearDaysMap[instance.id] ?? "7"}
                                onValueChange={(value) =>
                                  setClearDaysMap((prev) => ({ ...prev, [instance.id]: value }))
                                }
                              >
                                <SelectTrigger className="w-full">
                                  <SelectValue />
                                </SelectTrigger>
                                <SelectContent>
                                  <SelectItem value="1">{t("preferences.workflowsOverview.oneDay")}</SelectItem>
                                  <SelectItem value="3">{t("preferences.workflowsOverview.threeDays")}</SelectItem>
                                  <SelectItem value="7">{t("preferences.workflowsOverview.sevenDays")}</SelectItem>
                                  <SelectItem value="14">{t("preferences.workflowsOverview.fourteenDays")}</SelectItem>
                                  <SelectItem value="30">{t("preferences.workflowsOverview.thirtyDays")}</SelectItem>
                                  <SelectItem value="0">{t("preferences.workflowsOverview.deleteAll")}</SelectItem>
                                </SelectContent>
                              </Select>
                            </div>
                            <AlertDialogFooter>
                              <AlertDialogCancel>{t("preferences.workflowsOverview.cancel")}</AlertDialogCancel>
                              <AlertDialogAction
                                variant="destructive"
                                onClick={() => clearActivity.mutate({
                                  instanceId: instance.id,
                                  keepDays: parseInt(clearDaysMap[instance.id] ?? "7", 10),
                                })}
                              >
                                {t("preferences.workflowsOverview.deleteEntries")}
                              </AlertDialogAction>
                            </AlertDialogFooter>
                          </AlertDialogContent>
                        </AlertDialog>
                      </ListFilter>

                      {activityQuery?.isError ? (
                        <SectionError queries={[activityQuery]} />
                      ) : activityQuery?.isLoading ? (
                        <ListPlaceholder rows={3} />
                      ) : filteredEvents.length === 0 ? (
                        <div className="h-[100px] flex flex-col items-center justify-center border border-dashed rounded-lg bg-muted/40 text-center p-4">
                          <p className="text-sm text-muted-foreground">
                            {events.length > 0 ? t("preferences.workflowsOverview.noMatchingEvents") : t("preferences.workflowsOverview.noActivityYet")}
                          </p>
                          <p className="text-xs text-muted-foreground/60 mt-1">
                            {events.length > 0 ? t("preferences.workflowsOverview.tryDifferentSearch") : t("preferences.workflowsOverview.eventsWillAppear")}
                          </p>
                        </div>
                      ) : (
                        <div className="max-h-[350px] overflow-auto rounded-md border bg-muted/20">
                          <div className="divide-y divide-border">
                            {filteredEvents.map((event) => {
                              const canOpenRun = isRunSummary(event)
                              const prefetchRun = () => {
                                if (canOpenRun) void queryClient.prefetchInfiniteQuery(activityRunQueryOptions(instance.id, event.id))
                              }
                              return (
                                <div
                                  key={event.id}
                                  onPointerEnter={prefetchRun}
                                  onFocus={prefetchRun}
                                  role={canOpenRun ? "button" : undefined}
                                  tabIndex={canOpenRun ? 0 : undefined}
                                  onClick={() => {
                                    if (canOpenRun) {
                                      setActivityRunDialog({ instanceId: instance.id, activity: event })
                                    }
                                  }}
                                  onKeyDown={(e) => {
                                    if (!canOpenRun) return
                                    if (e.key === "Enter" || e.key === " ") {
                                      e.preventDefault()
                                      setActivityRunDialog({ instanceId: instance.id, activity: event })
                                    }
                                  }}
                                  className={cn(
                                    "p-3 transition-colors",
                                    canOpenRun ? "cursor-pointer hover:bg-muted/40 focus:outline-none focus-visible:ring-2 focus-visible:ring-ring" : "hover:bg-muted/30"
                                  )}
                                >
                                  <div className="flex flex-col gap-2">
                                    <div className="grid grid-cols-[1fr_auto] items-center gap-2">
                                      <div className="min-w-0">
                                        {event.outcome === "dry-run" && event.action.startsWith("deleted_") ? (
                                          <span className="font-medium text-sm block">
                                            {formatDeleteDryRunSummary(event.details, event.action)}
                                          </span>
                                        ) : event.action === "tags_changed" ? (
                                          <span className="font-medium text-sm block">
                                            {formatTagsChangedSummary(event.details, event.outcome)}
                                          </span>
                                        ) : event.action === "category_changed" ? (
                                          <span className="font-medium text-sm block">
                                            {formatCategoryChangedSummary(event.details, event.outcome)}
                                          </span>
                                        ) : event.action === "speed_limits_changed" ? (
                                          <span className="font-medium text-sm block">
                                            {formatSpeedLimitsSummary(event.details, event.outcome)}
                                          </span>
                                        ) : event.action === "share_limits_changed" ? (
                                          <span className="font-medium text-sm block">
                                            {formatShareLimitsSummary(event.details, event.outcome)}
                                          </span>
                                        ) : event.action === "paused" ? (
                                          <span className="font-medium text-sm block">
                                            {formatPausedSummary(event.details, event.outcome)}
                                          </span>
                                        ) : event.action === "resumed" ? (
                                          <span className="font-medium text-sm block">
                                            {formatResumedSummary(event.details, event.outcome)}
                                          </span>
                                        ) : event.action === "rechecked" ? (
                                          <span className="font-medium text-sm block">
                                            {formatRecheckedSummary(event.details, event.outcome)}
                                          </span>
                                        ) : event.action === "reannounced" ? (
                                          <span className="font-medium text-sm block">
                                            {formatReannouncedSummary(event.details, event.outcome)}
                                          </span>
                                        ) : event.action === "moved" ? (
                                          <span className="font-medium text-sm block">
                                            {formatMovedSummary(event.details, event.outcome)}
                                          </span>
                                        ) : event.action === "external_program" ? (
                                          <span className="font-medium text-sm block">
                                            {formatExternalProgramSummary(event.details, event.outcome)}
                                          </span>
                                        ) : event.action === "exported_to_instance" ? (
                                          <span className="font-medium text-sm block">
                                            {formatExportedToInstanceSummary(event.details, event.outcome)}
                                          </span>
                                        ) : event.action === "transferred_to_instance" && event.hash === "" ? (
                                          <span className="font-medium text-sm block">
                                            {t("preferences.workflowsOverview.summary.transferredDryRun", { count: event.details?.count ?? 0 })}
                                          </span>
                                        ) : event.action === "delete_waiting" ? (
                                          <span className="font-medium text-sm block">
                                            {t("preferences.workflowsOverview.summary.deleteWaiting", { count: event.details?.count ?? 0 })}
                                          </span>
                                        ) : event.action.startsWith("unregistered_wait_") && event.hash === "" ? (
                                          <span className="font-medium text-sm block">
                                            {t("preferences.workflowsOverview.summary.torrents", { count: event.details?.count ?? 0 })}
                                          </span>
                                        ) : event.action === "dry_run_no_match" ? (
                                          <span className="font-medium text-sm block">
                                            {t("preferences.workflowsOverview.noDryRunMatches")}
                                          </span>
                                        ) : event.action === "rule_skipped" ? (
                                          <span className="font-medium text-sm block">
                                            {getRuleSkipReason(event.details, t)}
                                          </span>
                                        ) : (
                                          <TruncatedText className="font-medium text-sm block cursor-default">
                                            {incognito.torrentName({ hash: event.hash, name: event.torrentName ?? "" }) || incognito.hash(event.hash)}
                                          </TruncatedText>
                                        )}
                                      </div>
                                      <div className="flex items-center gap-1.5">
                                        <Badge
                                          variant="outline"
                                          className={cn(
                                            "text-10 px-1.5 py-0 h-5 shrink-0",
                                            actionClasses[event.action]
                                          )}
                                        >
                                          {formatAction(event.action)}
                                        </Badge>
                                        {(!runSummaryActions.has(event.action) || event.outcome === "dry-run") && (
                                          <Badge
                                            variant={outcomeBadges[event.outcome].variant}
                                            className={cn(
                                              "text-10 px-1.5 py-0 h-5 shrink-0",
                                              outcomeBadges[event.outcome].className
                                            )}
                                          >
                                            {getOutcomeBadgeText(event)}
                                          </Badge>
                                        )}
                                        {canOpenRun && <ChevronRight aria-hidden="true" className="h-4 w-4 shrink-0 text-muted-foreground" />}
                                      </div>
                                    </div>

                                    <div className="flex items-center gap-3 text-xs text-muted-foreground flex-wrap">
                                      {event.hash && (
                                        <div className="flex items-center gap-1 bg-muted/60 px-1.5 py-0.5 rounded">
                                          <span className="font-mono">{incognito.hash(event.hash).substring(0, 7)}</span>
                                          <CopyButton value={event.hash} label={t("preferences.activityRunDialog.hash")} className="size-5 text-muted-foreground hover:text-foreground" iconClassName="h-3 w-3" />
                                        </div>
                                      )}
                                      {event.trackerDomain && (() => {
                                        const tracker = getTrackerDisplay(event.trackerDomain)
                                        return (
                                          <>
                                            <span className="text-muted-foreground/40">·</span>
                                            <div className="flex items-center gap-1">
                                              <TrackerIconImage tracker={tracker.iconDomain} trackerIcons={trackerIcons} />
                                              {tracker.isCustomized ? (
                                                <Tooltip>
                                                  <TooltipTrigger asChild>
                                                    <span className="text-xs font-medium cursor-default">{tracker.displayName}</span>
                                                  </TooltipTrigger>
                                                  <TooltipContent>
                                                    <p className="text-xs">{t("preferences.workflowsOverview.original", { domain: incognito.tracker(event.trackerDomain) })}</p>
                                                  </TooltipContent>
                                                </Tooltip>
                                              ) : (
                                                <span className="text-xs font-medium">{tracker.displayName}</span>
                                              )}
                                            </div>
                                          </>
                                        )
                                      })()}
                                      {(event.hash || event.trackerDomain) && (
                                        <span className="text-muted-foreground/40">·</span>
                                      )}
                                      <span>{formatISOTimestamp(event.createdAt)}</span>
                                    </div>

                                    {event.reason && event.outcome === "failed" && (
                                      <div className="text-xs bg-muted/40 p-2 rounded">
                                        <span>{incognito.reason(event.reason)}</span>
                                      </div>
                                    )}

                                    {event.details?.unregistered && (
                                      <UnregisteredDeleteFacts facts={event.details.unregistered} />
                                    )}

                                    {(event.details || event.ruleName) && (
                                      <div className="flex items-center gap-2 text-xs text-muted-foreground flex-wrap">
                                        {(() => {
                                          const ratio = event.details?.ratio
                                          const ratioLimit = event.details?.ratioLimit
                                          const hasRatio = typeof ratio === "number" && Number.isFinite(ratio)
                                          const hasRatioLimit = typeof ratioLimit === "number" && Number.isFinite(ratioLimit)

                                          if (!hasRatio) return null

                                          return (
                                            <span>
                                              {t("preferences.workflowsOverview.ratioLabel", { ratio: formatDecimal(ratio, 2) })}
                                              {hasRatioLimit ? `/${formatDecimal(ratioLimit, 2)}` : ""}
                                            </span>
                                          )
                                        })()}
                                        {(() => {
                                          const seedingMinutes = event.details?.seedingMinutes
                                          const seedingLimitMinutes = event.details?.seedingLimitMinutes
                                          const hasSeedingMinutes = typeof seedingMinutes === "number" && Number.isFinite(seedingMinutes)
                                          const hasSeedingLimitMinutes = typeof seedingLimitMinutes === "number" && Number.isFinite(seedingLimitMinutes)

                                          if (!hasSeedingMinutes) return null

                                          return (
                                            <span>
                                              {t("preferences.workflowsOverview.seedingLabel", { duration: formatDurationParts({ minutes: seedingMinutes }) })}
                                              {hasSeedingLimitMinutes ? `/${formatDurationParts({ minutes: seedingLimitMinutes })}` : ""}
                                            </span>
                                          )
                                        })()}
                                        {event.details?.filesKept !== undefined && (() => {
                                          const { filesKept, deleteMode } = event.details
                                          let label: string
                                          const badgeClassName = "text-10 px-1.5 py-0 h-5"

                                          if (deleteMode === "delete") {
                                            label = t("preferences.workflowsOverview.torrentOnly")
                                          } else if (deleteMode === "deleteWithFilesPreserveCrossSeeds" && filesKept) {
                                            label = t("preferences.workflowsOverview.filesKeptDueToCrossSeeds")
                                          } else if (deleteMode === "deleteWithFilesIncludeCrossSeeds") {
                                            label = t("preferences.workflowsOverview.withFilesPlusCrossSeeds")
                                          } else if (deleteMode === "deleteWithFiles" || deleteMode === "deleteWithFilesPreserveCrossSeeds") {
                                            label = t("preferences.workflowsOverview.withFiles")
                                          } else {
                                            label = filesKept ? t("preferences.workflowsOverview.filesKept") : t("preferences.workflowsOverview.filesDeleted")
                                          }

                                          return (
                                            <Badge variant="outline" className={badgeClassName}>
                                              {label}
                                            </Badge>
                                          )
                                        })()}
                                        {event.action === "tags_changed" && event.details && (() => {
                                          const added = event.details.added ?? {}
                                          const removed = event.details.removed ?? {}
                                          const addedTags = Object.entries(added)
                                          const removedTags = Object.entries(removed)

                                          return (
                                            <div className="flex flex-wrap gap-1.5">
                                              {addedTags.map(([tag, count]) => (
                                                <Badge key={`add-${tag}`} variant="outline" className="text-10 px-1.5 py-0 h-5 bg-chart-3/10 border-chart-3/20">
                                                  +{incognito.tag(tag)} ({count})
                                                </Badge>
                                              ))}
                                              {removedTags.map(([tag, count]) => (
                                                <Badge key={`rm-${tag}`} variant="outline" className="text-10 px-1.5 py-0 h-5 bg-chart-5/10 border-chart-5/20">
                                                  -{incognito.tag(tag)} ({count})
                                                </Badge>
                                              ))}
                                            </div>
                                          )
                                        })()}
                                        {(event.action === "unregistered_wait_started" || event.action === "unregistered_wait_ended") && (
                                          <div className="flex flex-wrap gap-1.5 empty:hidden">
                                            {!event.ruleName && event.details?.rules?.map((rule) => {
                                              const name = rule.global ? t("preferences.workflowsOverview.global.nameMarked", { name: rule.name }) : rule.name
                                              return (
                                                <Badge key={rule.id} variant="outline" size="sm">
                                                  {event.hash ? name : `${name} (${formatCount(rule.count)})`}
                                                </Badge>
                                              )
                                            })}
                                            {(event.details?.causes?.stopped ?? 0) > 0 && (
                                              <Badge variant="outline" size="sm">
                                                {t("preferences.workflowsOverview.waitEndedCauses.stopped", { count: event.details?.causes?.stopped })}
                                              </Badge>
                                            )}
                                            {(event.details?.causes?.trackerWorks ?? 0) > 0 && (
                                              <Badge variant="outline" size="sm">
                                                {t("preferences.workflowsOverview.waitEndedCauses.trackerWorks", { count: event.details?.causes?.trackerWorks })}
                                              </Badge>
                                            )}
                                          </div>
                                        )}
                                        {event.action === "category_changed" && event.details?.categories && (() => {
                                          const categories = Object.entries(event.details.categories as Record<string, number>)

                                          return (
                                            <div className="flex flex-wrap gap-1.5">
                                              {categories.map(([category, count]) => (
                                                <Badge key={category} variant="outline" className="text-10 px-1.5 py-0 h-5 bg-chart-3/10 border-chart-3/20">
                                                  {incognito.category(category)} ({count})
                                                </Badge>
                                              ))}
                                            </div>
                                          )
                                        })()}
                                        {event.action === "speed_limits_changed" && event.details?.limits && (() => {
                                          const limits = Object.entries(event.details.limits as Record<string, number>)

                                          return (
                                            <div className="flex flex-wrap gap-1.5">
                                              {limits.map(([key, count]) => {
                                                const [type, limitKiB] = key.split(":")
                                                const numKiB = Number(limitKiB)
                                                const label = numKiB === 0
                                                  ? t("preferences.workflowsOverview.unlimited")
                                                  : formatSpeedWithUnit(numKiB * 1024, "bytes")
                                                return (
                                                  <Badge key={key} variant="outline" className="text-10 px-1.5 py-0 h-5 bg-chart-3/10 border-chart-3/20">
                                                    {type === "upload" ? "↑" : "↓"} {label} ({count})
                                                  </Badge>
                                                )
                                              })}
                                            </div>
                                          )
                                        })()}
                                        {event.action === "share_limits_changed" && event.details?.limits && (() => {
                                          const limits = Object.entries(event.details.limits as Record<string, number>)

                                          return (
                                            <div className="flex flex-wrap gap-1.5">
                                              {limits.map(([key, count]) => {
                                                const [ratio, seedMinutes] = key.split(":")
                                                const parts = []
                                                if (ratio !== "-1.00") {
                                                  const parsedRatio = Number(ratio)
                                                  parts.push(`${Number.isFinite(parsedRatio) ? formatDecimal(parsedRatio, 2) : ratio}x`)
                                                }
                                                if (seedMinutes !== "-1") {
                                                  const hours = Math.floor(Number(seedMinutes) / 60)
                                                  parts.push(formatDurationParts({ hours }))
                                                }
                                                return (
                                                  <Badge key={key} variant="outline" className="text-10 px-1.5 py-0 h-5 bg-chart-3/10 border-chart-3/20">
                                                    {parts.join(" / ") || t("preferences.workflowsOverview.limit")} ({formatCount(count)})
                                                  </Badge>
                                                )
                                              })}
                                            </div>
                                          )
                                        })()}
                                        {event.action === "external_program" && event.details?.programName && (
                                          <span className="text-muted-foreground">{t("preferences.workflowsOverview.programLabel", { name: event.details.programName })}</span>
                                        )}
                                        {event.ruleName && (
                                          <span className="text-muted-foreground">{t("preferences.workflowsOverview.ruleLabel", { name: event.ruleGlobal ? t("preferences.workflowsOverview.global.nameMarked", { name: event.ruleName }) : event.ruleName })}</span>
                                        )}
                                        {event.details?.paths && (() => {
                                          const paths = Object.entries(event.details.paths as Record<string, number>)
                                          return (
                                            <div className="flex flex-wrap gap-1.5">
                                              {paths.map(([path, count]) => (
                                                <Badge key={path} variant="outline" className="text-10 px-1.5 py-0 h-5 bg-chart-2/10 border-chart-2/20">
                                                  {incognito.savePath(path)} ({count})
                                                </Badge>
                                              ))}
                                            </div>
                                          )
                                        })()}
                                      </div>
                                    )}
                                  </div>
                                </div>
                              )
                            })}
                          </div>
                          {hasMoreEvents && (
                            <div className="p-2 border-t">
                              <Button
                                variant="ghost"
                                size="sm"
                                className="w-full text-xs"
                                onClick={() => setDisplayLimitMap((prev) => ({
                                  ...prev,
                                  [instance.id]: displayLimit + 50,
                                }))}
                              >
                                {t("preferences.workflowsOverview.loadMore", { remaining: formatCount(allFilteredEvents.length - displayLimit) })}
                              </Button>
                            </div>
                          )}
                        </div>
                      )}
                    </div>
                  </div>
                </AccordionContent>
              </AccordionItem>
            )
          }}</InstanceOutcomeFilter>)}
        </Accordion>
      </CardContent>

      {editing && (
        <WorkflowDialog
          key={editing.key}
          open={dialogOpen}
          onOpenChange={setDialogOpen}
          scope={editing.scope}
          startInstanceId={editing.startInstanceId}
          rule={editing.rule}
        />
      )}

      {activityRunDialog && (
        <AutomationActivityRunDialog
          open={!!activityRunDialog}
          onOpenChange={(open) => {
            if (!open) {
              setActivityRunDialog(null)
            }
          }}
          instanceId={activityRunDialog.instanceId}
          activity={activityRunDialog.activity}
        />
      )}

      {pendingDeletesDialog && (
        <PendingDeletesDialog
          open
          onOpenChange={(open) => {
            if (!open) {
              setPendingDeletesDialog(null)
            }
          }}
          ruleName={pendingDeletesDialog.ruleName}
          torrents={pendingDeletesOf(pendingDeletesDialog.instanceId, pendingDeletesDialog.ruleId)?.torrents ?? []}
        />
      )}

      <RunWorkflowNowDialog target={runNowTarget} onClose={() => setRunNowTarget(null)} onShowResult={(instanceId, activity) => setActivityRunDialog({ instanceId, activity })} />

      {moveToGlobal && (
        <MoveToGlobalDialog
          rule={moveToGlobal.rule}
          instanceId={moveToGlobal.instanceId}
          instances={instances}
          onClose={() => setMoveToGlobal(null)}
        />
      )}

      <AlertDialog open={!!deleteConfirm} onOpenChange={(open) => !open && setDeleteConfirm(null)}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>{t("preferences.workflowsOverview.deleteDialog.title")}</AlertDialogTitle>
            <AlertDialogDescription>
              {t("preferences.workflowsOverview.deleteDialog.description", { name: deleteConfirm?.rule.name })}
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>{t("preferences.workflowsOverview.deleteDialog.cancel")}</AlertDialogCancel>
            <AlertDialogAction
              onClick={() => {
                if (deleteConfirm) {
                  deleteRule.mutate({ scope: deleteConfirm.scope, ruleId: deleteConfirm.rule.id })
                  setDeleteConfirm(null)
                }
              }}
              variant="destructive"
            >
              {t("preferences.workflowsOverview.deleteDialog.delete")}
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>

      <WorkflowPreviewDialog
        open={!!enableConfirm}
        onOpenChange={(open) => !open && setEnableConfirm(null)}
        title={
          enableConfirm && isCategoryRule(enableConfirm.rule)? t("preferences.workflowsOverview.enableCategoryRule", { category: enableConfirm.rule.conditions?.category?.category }): enableConfirm && isTagRule(enableConfirm.rule)? t("preferences.workflowsOverview.enableTagRule"): t("preferences.workflowsOverview.enableDeleteRule")
        }
        description={
          enableConfirm?.preview && previewRowCount(enableConfirm.preview) > 0 ? (
            enableConfirm && isCategoryRule(enableConfirm.rule) ? (
              <>
                <p>
                  {t("preferences.workflowDialog.preview.categoryPrefix", { name: enableConfirm.rule.name })}{" "}
                  <strong>{formatCount((enableConfirm.preview.totalMatches) - (enableConfirm.preview.crossSeedCount ?? 0))}</strong> {t("preferences.workflowDialog.preview.torrents", { count: (enableConfirm.preview.totalMatches) - (enableConfirm.preview.crossSeedCount ?? 0) })}
                  {enableConfirm.preview.crossSeedCount ? (
                    <> {t("preferences.workflowDialog.preview.and")} <strong>{formatCount(enableConfirm.preview.crossSeedCount)}</strong> {t("preferences.workflowDialog.preview.crossSeeds", { count: enableConfirm.preview.crossSeedCount })}</>
                  ) : null}
                  {" "}{t("preferences.workflowDialog.preview.toCategory")} <strong>"{enableConfirm.rule.conditions?.category?.category}"</strong>.
                </p>
                <p className="text-muted-foreground text-sm">{enableNote}</p>
              </>
            ) : enableConfirm && isTagRule(enableConfirm.rule) ? (
              <>
                <p>
                  {t("preferences.workflowDialog.preview.tagPrefix")}{" "}
                  <strong>{formatCount((enableConfirm.preview.totalMatches) - (enableConfirm.preview.crossSeedCount ?? 0))}</strong> {t("preferences.workflowDialog.preview.torrents", { count: (enableConfirm.preview.totalMatches) - (enableConfirm.preview.crossSeedCount ?? 0) })}
                  {enableConfirm.preview.crossSeedCount ? (
                    <> {t("preferences.workflowDialog.preview.and")} <strong>{formatCount(enableConfirm.preview.crossSeedCount)}</strong> {t("preferences.workflowDialog.preview.crossSeeds", { count: enableConfirm.preview.crossSeedCount })}</>
                  ) : null}.
                </p>
                <p className="text-muted-foreground text-sm">{enableNote}</p>
              </>
            ) : (
              <>
                <DeletePreviewCounts preview={enableConfirm.preview} enabled name={enableConfirm.rule.name} />
                <p className="text-muted-foreground text-sm">{enableNote}</p>
              </>
            )
          ) : (
            <>
              <p>{t("preferences.workflowsOverview.noTorrentsMatch", { name: enableConfirm?.rule.name })}</p>
              <p className="text-muted-foreground text-sm">{enableNote}</p>
            </>
          )
        }
        preview={enableConfirm?.preview ?? null}
        condition={enableConfirm ? previewCondition(enableConfirm.rule) : null}
        onConfirm={confirmEnableRule}
        previewError={enableConfirm?.error ?? null}
        onLoadMore={handleLoadMorePreview}
        isLoadingMore={loadMorePreview.isPending}
        confirmLabel={t("preferences.workflowsOverview.enableRule")}
        isConfirming={toggleEnabled.isPending}
        destructive={enableConfirm ? isDeleteRule(enableConfirm.rule) : false}
        warning={enableConfirm ? isCategoryRule(enableConfirm.rule) : false}
        previewView={previewView}
        onPreviewViewChange={handlePreviewViewChange}
        showPreviewViewToggle={enableConfirm ? ruleUsesFreeSpace(enableConfirm.rule) : false}
        isLoadingPreview={isLoadingPreviewView}
        onExport={handleExportPreviewCsv}
        isExporting={isExporting}
        isInitialLoading={enableConfirm?.isInitialLoading ?? false}
        instancePicker={enableConfirm?.scope.kind === "global" ? (
          <GlobalRunInstancePicker
            instances={activeInstances}
            value={enableConfirm.instanceId}
            onChange={handlePreviewInstanceChange}
            skips={globalRulesQuery.data?.find(rule => rule.id === enableConfirm.rule.id)?.willNotRunOn}
          />
        ) : undefined}
      />

      {jsonEdit && (
        <WorkflowJsonEditDialog scope={jsonEdit.scope} rule={jsonEdit.rule} onOpenChange={(open) => !open && setJsonEdit(null)} />
      )}

      {workflowImportOpen && (
        <WorkflowImportDialog instances={activeInstances} onOpenChange={setWorkflowImportOpen} />
      )}

      {workflowExportOpen && (
        <WorkflowExportDialog instances={activeInstances} onOpenChange={setWorkflowExportOpen} />
      )}
    </Card>
  )
}
