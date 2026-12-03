/*
 * Copyright (c) 2025-2026, s0up and the autobrr contributors.
 * SPDX-License-Identifier: GPL-2.0-or-later
 */

import { ListFilter } from "@/components/kit/ListFilter"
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
import { Card, CardAction, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card"
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle
} from "@/components/ui/dialog"
import { Input } from "@/components/ui/input"
import { JsonEditor, preloadJsonEditor } from "@/components/ui/json-editor"
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select"
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip"
import { TrackerIconImage } from "@/components/ui/tracker-icon"
import { TruncatedText } from "@/components/ui/truncated-text"
import { useActivityStream } from "@/contexts/SyncStreamContext"
import { useDateTimeFormatters } from "@/hooks/useDateTimeFormatters"
import { useExperimentalFeature } from "@/hooks/useExperimentalFeature"
import { useInstances } from "@/hooks/useInstances"
import { useTrackerCustomizations } from "@/hooks/useTrackerCustomizations"
import { useTrackerIcons } from "@/hooks/useTrackerIcons"
import { api } from "@/lib/api"
import { useIncognito } from "@/lib/incognito"
import { formatRelativeTime } from "@/lib/dateTimeUtils"
import { previewRowCount } from "@/lib/delete-wait"
import { downloadBlob, toCsv, type CsvColumn } from "@/lib/csv-export"
import { pickTrackerIconDomain } from "@/lib/tracker-icons"
import { formatSpeedWithUnit } from "@/lib/speedUnits"
import { cn, copyTextToClipboard, formatBytes } from "@/lib/utils"
import { createScopedRule, deleteScopedRule, GLOBAL_RULES_QUERY_KEY, GLOBAL_SCOPE, instanceScope, invalidateRules, loadRuleNames, previewScopedRule, reorderScopedRules, rulesQueryKey, updateScopedRule, type WorkflowScope } from "@/lib/workflow-scope"
import {
  fromImportFormat,
  getRuleTagActions,
  parseImportJSON,
  pendingDeletesQueryKey,
  toCopyInput,
  toDuplicateInput,
  inCardOrder,
  toDryRunInput,
  toExportFormat,
  toExportJSON,
  toRuleInput
} from "@/lib/workflow-utils"
import type { Automation, AutomationActivity, AutomationPreviewInput, AutomationPreviewResult, AutomationPreviewTorrent, AutomationRule, PendingDeleteGroup, PreviewView, RuleCondition } from "@/types"
import { useMutation, useQueries, useQuery, useQueryClient } from "@tanstack/react-query"
import { Clock, Download, Info, Loader2, Plus, RefreshCcw, Search, Trash2, Upload } from "lucide-react"
import { useCallback, useEffect, useMemo, useRef, useState, type ComponentProps, type ReactNode } from "react"
import { useTranslation } from "react-i18next"
import i18n from "../../../i18n"
import { toast } from "sonner"
import { AutomationActivityRunDialog } from "./AutomationActivityRunDialog"
import { DeletePreviewCounts } from "./DeletePreviewCounts"
import { GlobalRunInstancePicker, MoveToGlobalDialog } from "./GlobalRuleDialogs"
import { GlobalWorkflowsItem } from "./GlobalWorkflowsItem"
import { PendingDeletesDialog } from "./PendingDeletesDialog"
import { UnregisteredDeleteFacts } from "./UnregisteredDeleteFacts"
import { WorkflowDialog } from "./WorkflowDialog"
import { WorkflowExportDialog } from "./WorkflowExportDialog"
import { WorkflowImportDialog } from "./WorkflowImportDialog"
import { WorkflowJsonEditDialog } from "./WorkflowJsonEditDialog"
import { RunWorkflowNowDialog, type RunWorkflowNowTarget } from "./RunWorkflowNowDialog"
import { WorkflowPreviewDialog } from "./WorkflowPreviewDialog"
import { SortableRuleList, SortableRulePreview } from "./WorkflowRuleRow"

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

const runSummaryActions = new Set<AutomationActivity["action"]>([
  "tags_changed",
  "category_changed",
  "speed_limits_changed",
  "share_limits_changed",
  "paused",
  "resumed",
  "rechecked",
  "reannounced",
  "auto_managed",
  "moved",
  "exported_to_instance",
  "unregistered_wait_started",
  "unregistered_wait_ended",
])

function isRunSummary(event: AutomationActivity): boolean {
  if (event.action === "dry_run_no_match" || event.action === "rule_skipped") return false
  if (event.hash !== "") return false
  return event.outcome === "dry-run"
    || (event.outcome === "success" && runSummaryActions.has(event.action))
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

  useEffect(() => {
    void preloadJsonEditor()
  }, [])

  const [expandedInstances, setExpandedInstances] = useState<string[]>([])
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

  const workflowSharing = useExperimentalFeature("workflowSharing")
  const [workflowImportOpen, setWorkflowImportOpen] = useState(false)
  const [workflowExportOpen, setWorkflowExportOpen] = useState(false)
  const [importDialogOpen, setImportDialogOpen] = useState(false)
  const [importInstanceId, setImportInstanceId] = useState<number | null>(null)
  const [importJSON, setImportJSON] = useState("")
  const [importError, setImportError] = useState<string | null>(null)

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

  const deleteRule = useMutation({
    mutationFn: ({ scope, ruleId }: { scope: WorkflowScope; ruleId: number }) =>
      deleteScopedRule(scope, ruleId),
    onSuccess: (_, { scope }) => {
      toast.success(t("preferences.workflowsOverview.toast.workflowDeleted"))
      invalidateRules(queryClient, scope)
    },
    onError: (error) => {
      toast.error(error instanceof Error ? error.message : t("preferences.workflowsOverview.toast.deleteAutomationFailed"))
    },
  })

  const toggleEnabled = useMutation({
    mutationFn: ({ scope, rule }: { scope: WorkflowScope; rule: AutomationRule }) =>
      updateScopedRule(scope, rule.id, { ...toRuleInput(rule), enabled: !rule.enabled }),
    onSuccess: (_, { scope }) => {
      invalidateRules(queryClient, scope)
    },
    onError: (error) => {
      toast.error(error instanceof Error ? error.message : t("preferences.workflowsOverview.toast.toggleRuleFailed"))
    },
  })

  const dryRunRule = useMutation({
    mutationFn: ({ instanceId, rule }: { instanceId: number; rule: Automation }) =>
      api.dryRunAutomation(instanceId, toDryRunInput(rule)),
    onSuccess: (result, { instanceId, rule }) => {
      if (result.activities?.some(activity => activity.action === "rule_skipped")) {
        toast.warning(t("preferences.runWorkflowNow.toast.skipped", { name: rule.name }))
      } else {
        toast.success(t("preferences.workflowsOverview.toast.dryRunCompleted", { name: rule.name }))
      }
      void queryClient.invalidateQueries({ queryKey: ["automation-activity", instanceId] })
    },
    onError: (error) => {
      toast.error(error instanceof Error ? error.message : t("preferences.workflowsOverview.toast.dryRunFailed"))
    },
  })

  const previewRule = useMutation({
    mutationFn: async ({ target, view }: { target: PreviewTarget; view: PreviewView }) => {
      const minDelay = new Promise(resolve => setTimeout(resolve, 1000))
      try {
        const preview = await fetchPreview(target, { previewLimit: previewPageSize, previewOffset: 0, previewView: view })
        await minDelay
        return preview
      } catch (error) {
        await minDelay
        throw error
      }
    },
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
    const input = toDuplicateInput(rule, existingNames)
    createWorkflow.mutate(
      { scope, payload: input },
      {
        onSuccess: () => {
          toast.success(t("preferences.workflowsOverview.toast.createdWorkflow", { name: input.name }))
        },
      }
    )
  }, [getExistingNames, createWorkflow, t])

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

  const openImportDialog = (instanceId: number) => {
    setImportInstanceId(instanceId)
    setImportJSON("")
    setImportError(null)
    setImportDialogOpen(true)
  }

  const handleImport = useCallback(async () => {
    if (!importInstanceId) return

    const result = parseImportJSON(importJSON)
    if (result.data === null) {
      setImportError(t(result.error))
      return
    }

    const existingNames = await getExistingNames(instanceScope(importInstanceId))
    if (!existingNames) return
    const input = fromImportFormat(result.data, existingNames)

    createWorkflow.mutate(
      { scope: instanceScope(importInstanceId), payload: input },
      {
        onSuccess: () => {
          toast.success(t("preferences.workflowsOverview.toast.importedWorkflow", { name: input.name }))
          setImportDialogOpen(false)
          setImportJSON("")
          setImportError(null)
        },
        onError: (err) => {
          setImportError(err instanceof Error ? err.message : t("preferences.workflowsOverview.importDialog.importFailed"))
        },
      }
    )
  }, [importInstanceId, importJSON, getExistingNames, createWorkflow, t])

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
    if (previewInstanceId !== undefined && !rule.enabled && (isDeleteRule(rule) || isCategoryRule(rule) || isTagRule(rule))) {
      const target = { scope, instanceId: previewInstanceId, rule, generation: ++previewGeneration.current }
      setPreviewView("needed")
      setIsLoadingPreviewView(false)
      setEnableConfirm({ ...target, preview: null, isInitialLoading: true })
      previewRule.mutate({ target, view: "needed" })
    } else {
      toggleEnabled.mutate({ scope, rule })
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
    try {
      const pageSize = 500
      const allItems: AutomationPreviewTorrent[] = []
      let offset = 0
      const total = previewRowCount(enableConfirm.preview)

      while (allItems.length < total) {
        const result = await fetchPreview(enableConfirm, { previewLimit: pageSize, previewOffset: offset, previewView })
        allItems.push(...result.examples)
        offset += pageSize
        if (result.examples.length === 0) break
      }

      const csv = toCsv(allItems, csvColumns)
      const ruleName = (enableConfirm.rule.name || t("preferences.workflowDialog.automationFallbackName")).replace(/[^a-zA-Z0-9-_]/g, "_")
      downloadBlob(csv, `${ruleName}_preview.csv`)
      toast.success(t("preferences.workflowsOverview.toast.exportedTorrents", { count: allItems.length }))
    } catch (error) {
      toast.error(error instanceof Error ? error.message : t("preferences.workflowsOverview.toast.exportFailed"))
    } finally {
      setIsExporting(false)
    }
  }

  const enableNote = enableConfirm?.scope.kind === "global"
    ? t("preferences.workflowsOverview.global.enableEverywhere")
    : t("preferences.workflowsOverview.enableRuleImmediately")

  const confirmEnableRule = () => {
    if (enableConfirm) {
      toggleEnabled.mutate({ scope: enableConfirm.scope, rule: enableConfirm.rule })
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
    queries: activeInstances.map((instance) => ({
      queryKey: ["automations", instance.id],
      queryFn: () => api.listAutomations(instance.id),
      staleTime: 30000,
    })),
  })

  const activityQueries = useQueries({
    queries: activeInstances.map((instance) => ({
      queryKey: ["automation-activity", instance.id],
      queryFn: () => api.getAutomationActivity(instance.id, 100),
      refetchInterval: false as const,
      staleTime: 5000,
    })),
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

  const globalRulesQuery = useQuery({
    queryKey: GLOBAL_RULES_QUERY_KEY,
    queryFn: () => api.listGlobalAutomations(),
    staleTime: 30000,
    enabled: workflowSharing,
  })
  const globalDeleteRules = workflowSharing ? (globalRulesQuery.data ?? []).filter(deletesForReal) : []
  const globalPendingDeletesOn = (instanceId: number) => inCardOrder(globalDeleteRules).flatMap(rule => {
    const torrents = pendingDeletesOf(instanceId, rule.id)?.torrents ?? []
    return torrents.length > 0 ? [{ rule, count: torrents.length }] : []
  })

  const handleDeleteOldActivity = async (instanceId: number, days: number) => {
    try {
      const result = await api.deleteAutomationActivity(instanceId, days)
      toast.success(t("preferences.workflowsOverview.toast.deletedActivityEntries", { count: result.deleted }))
      queryClient.invalidateQueries({ queryKey: ["automation-activity", instanceId] })
    } catch (error) {
      toast.error(t("preferences.workflowsOverview.toast.deleteActivityFailed"), {
        description: error instanceof Error ? error.message : t("preferences.workflowsOverview.unknownError"),
      })
    }
  }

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

  const openEditor = (scope: WorkflowScope, rule: AutomationRule | null, startInstanceId?: number) => {
    setEditing(prev => ({ scope, rule, startInstanceId, key: (prev?.key ?? 0) + 1 }))
    setDialogOpen(true)
  }

  if (!instances || instances.length === 0) {
    return (
      <Card>
        <CardHeader>
          <CardTitle>{t("preferences.workflowsOverview.title")}</CardTitle>
          <CardDescription>
            {t("preferences.workflowsOverview.noInstancesDescription")}
          </CardDescription>
        </CardHeader>
      </Card>
    )
  }

  return (
    <Card>
      <CardHeader>
        <div className="flex items-center gap-2">
          <CardTitle>{t("preferences.workflowsOverview.title")}</CardTitle>
          <Tooltip>
            <TooltipTrigger asChild>
              <Info className="h-4 w-4 text-muted-foreground cursor-help" />
            </TooltipTrigger>
            <TooltipContent className="max-w-[340px]">
              <p>{t("preferences.workflowsOverview.tooltip")}</p>
            </TooltipContent>
          </Tooltip>
        </div>
        <CardDescription>
          {t("preferences.workflowsOverview.description")}
        </CardDescription>
        {workflowSharing && (
          <CardAction className="flex items-center gap-2">
            <Button variant="outline" size="sm" onClick={() => setWorkflowImportOpen(true)}>
              <Upload className="h-4 w-4 mr-2" />
              {t("preferences.workflowsOverview.import")}
            </Button>
            <Button variant="outline" size="sm" onClick={() => setWorkflowExportOpen(true)}>
              <Download className="h-4 w-4 mr-2" />
              {t("preferences.workflowsOverview.export")}
            </Button>
          </CardAction>
        )}
      </CardHeader>

      <CardContent className="p-0">
        <Accordion
          type="multiple"
          value={expandedInstances}
          onValueChange={setExpandedInstances}
          className="border-t"
        >
          {workflowSharing && (
            <GlobalWorkflowsItem
              instances={activeInstances}
              isToggling={toggleEnabled.isPending || previewRule.isPending}
              isReordering={reorderRules.isPending}
              onReorder={(orderedIds) => reorderRules.mutate({ scope: GLOBAL_SCOPE, orderedIds })}
              onToggle={(rule, previewInstanceId) => handleToggle(GLOBAL_SCOPE, rule, previewInstanceId)}
              onDelete={(rule) => setDeleteConfirm({ scope: GLOBAL_SCOPE, rule })}
              onDuplicate={(rule) => handleDuplicate(GLOBAL_SCOPE, rule)}
              onEditJson={(rule) => setJsonEdit({ scope: GLOBAL_SCOPE, rule })}
              onExport={handleExport}
              onAdd={(startInstanceId) => openEditor(GLOBAL_SCOPE, null, startInstanceId)}
              onEdit={(rule, startInstanceId) => openEditor(GLOBAL_SCOPE, rule, startInstanceId)}
            />
          )}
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
                          {t("preferences.workflowsOverview.activeCount", { enabled: enabledRulesCount, total: rules.length })}
                        </Badge>
                      )}
                      {activityStats.deletionsToday > 0 && (
                        <Badge variant="success">
                          {t("preferences.workflowsOverview.today", { count: activityStats.deletionsToday })}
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
                      <div className="h-[100px] flex flex-col items-center justify-center border border-destructive/30 rounded-lg bg-destructive/10 text-center p-4">
                        <p className="text-sm text-destructive">{t("preferences.workflowsOverview.failedToLoadRules")}</p>
                        <p className="text-xs text-destructive/70 mt-1">{t("preferences.workflowsOverview.checkConnection")}</p>
                      </div>
                    ) : rulesQuery?.isLoading ? (
                      <div className="flex items-center gap-2 text-muted-foreground text-sm py-4">
                        <Loader2 className="h-4 w-4 animate-spin" />
                        {t("preferences.workflowsOverview.loadingRules")}
                      </div>
                    ) : sortedRules.length === 0 ? (
                      <div className="flex flex-col items-center justify-center py-6 text-center space-y-2 border border-dashed rounded-lg">
                        <p className="text-sm text-muted-foreground">
                          {t("preferences.workflowsOverview.noAutomationsConfigured")}
                        </p>
                        <div className="flex gap-2">
                          <Button
                            variant="outline"
                            size="sm"
                            onClick={() => openEditor(instanceScope(instance.id), null)}
                          >
                            <Plus className="h-4 w-4 mr-2" />
                            {t("preferences.workflowsOverview.addFirstRule")}
                          </Button>
                          {!workflowSharing && (
                            <Button
                              variant="outline"
                              size="sm"
                              onClick={() => openImportDialog(instance.id)}
                            >
                              <Upload className="h-4 w-4 mr-2" />
                              {t("preferences.workflowsOverview.import")}
                            </Button>
                          )}
                        </div>
                      </div>
                    ) : (
                      <div className="space-y-2">
                        <SortableRuleList
                          rules={sortedRules}
                          isReordering={reorderRules.isPending}
                          onReorder={(orderedIds) => reorderRules.mutate({ scope: instanceScope(instance.id), orderedIds })}
                        >
                          {(rule, disableDrag) => (
                            <SortableRulePreview
                              key={rule.id}
                              rule={rule}
                              otherInstances={activeInstances.filter(i => i.id !== instance.id)}
                              onToggle={() => handleToggle(instanceScope(instance.id), rule, instance.id)}
                              isToggling={toggleEnabled.isPending || previewRule.isPending}
                              onEdit={() => openEditor(instanceScope(instance.id), rule)}
                              onDelete={() => setDeleteConfirm({ scope: instanceScope(instance.id), rule })}
                              onRunDryRun={() => dryRunRule.mutate({ instanceId: instance.id, rule })}
                              onRunNow={() => setRunNowTarget({ instanceId: instance.id, rule })}
                              onDuplicate={() => handleDuplicate(instanceScope(instance.id), rule)}
                              onCopyToInstance={(targetId) => handleCopyToInstance(rule, targetId)}
                              onMoveToGlobal={workflowSharing ? () => setMoveToGlobal({ instanceId: instance.id, rule }) : undefined}
                              onEditJson={() => setJsonEdit({ scope: instanceScope(instance.id), rule })}
                              onExport={() => handleExport(rule)}
                              pendingDeleteCount={deletesForReal(rule) ? pendingDeletesOf(instance.id, rule.id)?.torrents.length ?? 0 : 0}
                              onShowPendingDeletes={() => setPendingDeletesDialog({ instanceId: instance.id, ruleId: rule.id, ruleName: rule.name })}
                              disableDrag={disableDrag}
                            />
                          )}
                        </SortableRuleList>
                        <div className="flex gap-2">
                          <Button
                            variant="outline"
                            size="sm"
                            onClick={() => openEditor(instanceScope(instance.id), null)}
                            className="flex-1"
                          >
                            <Plus className="h-4 w-4 mr-2" />
                            {t("preferences.workflowsOverview.addRule")}
                          </Button>
                          {!workflowSharing && (
                            <Button
                              variant="outline"
                              size="sm"
                              onClick={() => openImportDialog(instance.id)}
                            >
                              <Upload className="h-4 w-4 mr-2" />
                              {t("preferences.workflowsOverview.import")}
                            </Button>
                          )}
                        </div>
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
                          <AlertDialogTrigger asChild>
                            <Button
                              variant="outline"
                              size="sm"
                              className="shrink-0"
                              disabled={events.length === 0}
                              aria-label={t("preferences.workflowsOverview.clearActivityTitle")}
                            >
                              <Trash2 className="h-3.5 w-3.5" />
                            </Button>
                          </AlertDialogTrigger>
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
                                onClick={() => handleDeleteOldActivity(
                                  instance.id,
                                  parseInt(clearDaysMap[instance.id] ?? "7", 10)
                                )}
                              >
                                {t("preferences.workflowsOverview.deleteDialog.delete")}
                              </AlertDialogAction>
                            </AlertDialogFooter>
                          </AlertDialogContent>
                        </AlertDialog>
                      </ListFilter>

                      {activityQuery?.isError ? (
                        <div className="h-[100px] flex flex-col items-center justify-center border border-destructive/30 rounded-lg bg-destructive/10 text-center p-4">
                          <p className="text-sm text-destructive">{t("preferences.workflowsOverview.failedToLoadActivity")}</p>
                          <p className="text-xs text-destructive/70 mt-1">
                            {t("preferences.workflowsOverview.checkConnection")}
                          </p>
                        </div>
                      ) : activityQuery?.isLoading ? (
                        <div className="h-[150px] flex items-center justify-center border rounded-lg bg-muted/40">
                          <p className="text-sm text-muted-foreground">{t("preferences.workflowsOverview.loadingActivity")}</p>
                        </div>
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
                              return (
                                <div
                                  key={event.id}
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
                                              {t("preferences.workflowsOverview.ratioLabel", { ratio: ratio.toFixed(2) })}
                                              {hasRatioLimit ? `/${ratioLimit.toFixed(2)}` : ""}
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
                                              {t("preferences.workflowsOverview.seedingLabel", { minutes: seedingMinutes })}
                                              {hasSeedingLimitMinutes ? `/${seedingLimitMinutes}m` : ""}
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
                                                  {event.hash ? name : `${name} (${rule.count})`}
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
                                                if (ratio !== "-1.00") parts.push(`${ratio}x`)
                                                if (seedMinutes !== "-1") {
                                                  const hours = Math.floor(Number(seedMinutes) / 60)
                                                  parts.push(`${hours}h`)
                                                }
                                                return (
                                                  <Badge key={key} variant="outline" className="text-10 px-1.5 py-0 h-5 bg-chart-3/10 border-chart-3/20">
                                                    {parts.join(" / ") || t("preferences.workflowsOverview.limit")} ({count})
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
                                {t("preferences.workflowsOverview.loadMore", { remaining: allFilteredEvents.length - displayLimit })}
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

      <RunWorkflowNowDialog target={runNowTarget} onClose={() => setRunNowTarget(null)} />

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
                  <strong>{(enableConfirm.preview.totalMatches) - (enableConfirm.preview.crossSeedCount ?? 0)}</strong> {t("preferences.workflowDialog.preview.torrents", { count: (enableConfirm.preview.totalMatches) - (enableConfirm.preview.crossSeedCount ?? 0) })}
                  {enableConfirm.preview.crossSeedCount ? (
                    <> {t("preferences.workflowDialog.preview.and")} <strong>{enableConfirm.preview.crossSeedCount}</strong> {t("preferences.workflowDialog.preview.crossSeeds", { count: enableConfirm.preview.crossSeedCount })}</>
                  ) : null}
                  {" "}{t("preferences.workflowDialog.preview.toCategory")} <strong>"{enableConfirm.rule.conditions?.category?.category}"</strong>.
                </p>
                <p className="text-muted-foreground text-sm">{enableNote}</p>
              </>
            ) : enableConfirm && isTagRule(enableConfirm.rule) ? (
              <>
                <p>
                  {t("preferences.workflowDialog.preview.tagPrefix")}{" "}
                  <strong>{(enableConfirm.preview.totalMatches) - (enableConfirm.preview.crossSeedCount ?? 0)}</strong> {t("preferences.workflowDialog.preview.torrents", { count: (enableConfirm.preview.totalMatches) - (enableConfirm.preview.crossSeedCount ?? 0) })}
                  {enableConfirm.preview.crossSeedCount ? (
                    <> {t("preferences.workflowDialog.preview.and")} <strong>{enableConfirm.preview.crossSeedCount}</strong> {t("preferences.workflowDialog.preview.crossSeeds", { count: enableConfirm.preview.crossSeedCount })}</>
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
          <GlobalRunInstancePicker instances={activeInstances} value={enableConfirm.instanceId} onChange={handlePreviewInstanceChange} />
        ) : undefined}
      />

      {jsonEdit && (
        <WorkflowJsonEditDialog scope={jsonEdit.scope} rule={jsonEdit.rule} onOpenChange={(open) => !open && setJsonEdit(null)} />
      )}

      {workflowSharing && workflowImportOpen && (
        <WorkflowImportDialog instances={activeInstances} onOpenChange={setWorkflowImportOpen} />
      )}

      {workflowSharing && workflowExportOpen && (
        <WorkflowExportDialog instances={activeInstances} onOpenChange={setWorkflowExportOpen} />
      )}

      {!workflowSharing && <Dialog open={importDialogOpen} onOpenChange={setImportDialogOpen}>
        <DialogContent className="md:max-w-4xl max-h-[85dvh] flex flex-col">
          <DialogHeader>
            <DialogTitle>{t("preferences.workflowsOverview.importDialog.title")}</DialogTitle>
            <DialogDescription>
              {t("preferences.workflowsOverview.importDialog.description")}
            </DialogDescription>
          </DialogHeader>
          <div className="space-y-4 overflow-y-auto flex-1 min-h-0">
            <JsonEditor
              aria-label={t("preferences.workflowsOverview.importDialog.title")}
              placeholder={t("preferences.workflowsOverview.importDialog.placeholder")}
              value={importJSON}
              onChange={(value) => {
                setImportJSON(value)
                setImportError(null)
              }}
            />
            {importError && (
              <p className="text-sm text-destructive whitespace-pre-line">{importError}</p>
            )}
          </div>
          <DialogFooter>
            <Button variant="outline" onClick={() => setImportDialogOpen(false)}>
              {t("preferences.workflowsOverview.importDialog.cancel")}
            </Button>
            <Button
              onClick={handleImport}
              disabled={!importJSON.trim() || createWorkflow.isPending}
            >
              {createWorkflow.isPending ? (
                <>
                  <Loader2 className="h-4 w-4 mr-2 animate-spin" />
                  {t("preferences.workflowsOverview.importDialog.importing")}
                </>
              ) : (
                <>
                  <Upload className="h-4 w-4 mr-2" />
                  {t("preferences.workflowsOverview.importDialog.import")}
                </>
              )}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>}
    </Card>
  )
}
