/*
 * Copyright (c) 2025-2026, s0up and the autobrr contributors.
 * SPDX-License-Identifier: GPL-2.0-or-later
 */

import { Link } from "@tanstack/react-router"
import { observeElementRect, useVirtualizer } from "@tanstack/react-virtual"
import { ArrowDownToLine, ChevronLeft, ChevronRight, CircleHelp, CircleX, Download, FileText, HardDrive, ListChecks, Save, Trash, Undo2 } from "lucide-react"
import type { ChangeEvent } from "react"
import { memo, useCallback, useDeferredValue, useEffect, useMemo, useRef, useState } from "react"
import { toast } from "sonner"

import {
  Alert,
  AlertDescription,
  AlertTitle
} from "@/components/ui/alert"
import { BackupSettingsPlaceholder } from "@/components/backups/BackupsPlaceholder"
import { ExpandableBadges } from "@/components/backups/ExpandableBadges"
import { RestoreConfirmDialog } from "@/components/backups/RestoreConfirmDialog"
import { RestorePlanGroup } from "@/components/backups/RestorePlanGroup"
import { RestoreProgressStatus } from "@/components/backups/RestoreProgressStatus"
import { ConfirmDialog } from "@/components/kit/ConfirmDialog"
import { DialogActions } from "@/components/kit/DialogActions"
import { ListPlaceholder, TablePlaceholder } from "@/components/kit/Placeholder"
import { ResponsiveDialog } from "@/components/kit/ResponsiveDialog"
import { usePendingIds } from "@/components/kit/use-pending-ids"
import { Page } from "@/components/layout/Page"
import { BackupsPending } from "@/components/layout/PendingPages"
import { Badge } from "@/components/ui/badge"
import { Button } from "@/components/ui/button"
import { Card, CardContent, CardDescription, CardFooter, CardHeader, CardTitle } from "@/components/ui/card"
import { FieldHelp } from "@/components/ui/field-help"
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger
} from "@/components/ui/dropdown-menu"
import { Input } from "@/components/ui/input"
import { Label } from "@/components/ui/label"
import { Progress } from "@/components/ui/progress"
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue
} from "@/components/ui/select"
import { Separator } from "@/components/ui/separator"
import { Switch } from "@/components/ui/switch"
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow
} from "@/components/ui/table"
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip"
import { TruncatedText } from "@/components/ui/truncated-text"
import { useDateTimeFormatters } from "@/hooks/useDateTimeFormatters"
import {
  BACKUPS_PER_PAGE,
  deleteBackupRunKey,
  useBackupManifest,
  useBackupRuns,
  useBackupSettings,
  useDeleteAllBackupRuns,
  useDeleteBackupRun,
  useExecuteRestore,
  useImportBackupManifest,
  usePreviewRestore,
  useTriggerBackup,
  useUpdateBackupSettings
} from "@/hooks/useInstanceBackups"
import { useInstanceCapabilities } from "@/hooks/useInstanceCapabilities"
import { useInstances } from "@/hooks/useInstances"
import { resolveInstanceSelection, usePersistedInstanceSelection } from "@/hooks/usePersistedInstanceSelection"
import { api, APIError } from "@/lib/api"
import {
  formatChangeValue,
  getRestorePlanCounts,
  getRestoreSummaryCounts,
  humanizeChangeField,
  mergeExcludedRows
} from "@/lib/backup-restore"
import { formatErrorMessage } from "@/lib/format-error-message"
import { useIncognito } from "@/lib/incognito"
import { cn, formatBytes } from "@/lib/utils"
import type {
  BackupManifestItem,
  BackupRun,
  BackupRunKind,
  BackupRunStatus,
  BackupRunsResponse,
  RestoreDiffChange,
  RestoreMode,
  RestorePlan,
  RestorePlanTorrentSpec,
  RestorePlanTorrentUpdate,
  RestoreResult
} from "@/types"
import { useQueries, useQueryClient } from "@tanstack/react-query"
import { useTranslation } from "react-i18next"

type SettingsFormState = {
  enabled: boolean
  hourlyEnabled: boolean
  dailyEnabled: boolean
  weeklyEnabled: boolean
  monthlyEnabled: boolean
  keepHourly: number
  keepDaily: number
  keepWeekly: number
  keepMonthly: number
  includeCategories: boolean
  includeTags: boolean
  includeSavePaths: boolean
}

type SettingsToggleKey =
  | "enabled"
  | "hourlyEnabled"
  | "dailyEnabled"
  | "weeklyEnabled"
  | "monthlyEnabled"
  | "includeCategories"
  | "includeTags"
  | "includeSavePaths"

type SettingsNumericKey = "keepHourly" | "keepDaily" | "keepWeekly" | "keepMonthly"

const statusVariants: Record<BackupRunStatus, "success" | "info" | "destructive" | "outline"> = {
  pending: "info",
  running: "info",
  success: "success",
  failed: "destructive",
  canceled: "outline",
}

const restoreRefusalKeys: Record<string, string | undefined> = {
  backup_running: "backups.history.actions.downloadUnavailableReason.running",
  backup_unfinished: "backups.history.actions.downloadUnavailableReason.failed",
  backup_list_missing: "backups.restore.noTorrentList",
}

const SETTING_TOGGLES = [
  { field: "enabled", key: "enableBackups" },
  { field: "includeCategories", key: "includeCategories" },
  { field: "includeTags", key: "includeTags" },
  { field: "includeSavePaths", key: "includeSavePaths" },
] as const

const SCHEDULE_CADENCES = [
  { kind: "hourly", enabled: "hourlyEnabled", keep: "keepHourly" },
  { kind: "daily", enabled: "dailyEnabled", keep: "keepDaily" },
  { kind: "weekly", enabled: "weeklyEnabled", keep: "keepWeekly" },
  { kind: "monthly", enabled: "monthlyEnabled", keep: "keepMonthly" },
] as const

export function InstanceBackups() {
  const { t } = useTranslation("instances")
  const { instances, isLoading: instancesLoading } = useInstances()
  const [selectedInstanceId, setSelectedInstanceId] = usePersistedInstanceSelection("backups")
  const runKindLabels: Record<BackupRunKind, string> = {
    manual: t("backups.runKinds.manual"),
    hourly: t("backups.runKinds.hourly"),
    daily: t("backups.runKinds.daily"),
    weekly: t("backups.runKinds.weekly"),
    monthly: t("backups.runKinds.monthly"),
    import: t("backups.runKinds.import"),
  }

  const instanceCapabilitiesQueries = useQueries({
    queries: (instances || []).map(inst => ({
      queryKey: ["instance-capabilities", inst.id],
      queryFn: () => api.getInstanceCapabilities(inst.id),
      staleTime: 300000,
    })),
  })

  const instanceCapabilitiesPending = (instances?.length ?? 0) > 0
    && instanceCapabilitiesQueries.some(query => query.isPending)

  const instanceCapabilitiesUnresolved = instanceCapabilitiesPending
    || instanceCapabilitiesQueries.some(query => query.isError)

  const supportedInstances = useMemo(() => {
    if (!instances) return []
    return instances.filter((_inst, index) => {
      const capabilitiesData = instanceCapabilitiesQueries[index]?.data
      return capabilitiesData?.supportsTorrentExport === true
    })
  }, [instances, instanceCapabilitiesQueries])

  const hasInstances = (instances?.length ?? 0) > 0
  const hasSupportedInstances = supportedInstances.length > 0

  useEffect(() => {
    if (selectedInstanceId === undefined) {
      return
    }
    if (!instances) {
      return
    }
    if (instanceCapabilitiesUnresolved) {
      return
    }

    const stillSupported = supportedInstances.some(inst => inst.id === selectedInstanceId)
    if (!stillSupported) {
      setSelectedInstanceId(undefined)
    }
  }, [selectedInstanceId, setSelectedInstanceId, supportedInstances, instances, instanceCapabilitiesUnresolved])

  const [shownInstanceId, setShownInstanceId] = useState<number>()
  const warmedInstanceId = selectedInstanceId === undefined ? resolveInstanceSelection(instances, shownInstanceId) : undefined
  const warmedInstanceUnsupported = instanceCapabilitiesQueries[(instances ?? []).findIndex(inst => inst.id === warmedInstanceId)]?.data?.supportsTorrentExport === false
  const instanceId = selectedInstanceId ?? (warmedInstanceUnsupported ? supportedInstances[0]?.id : warmedInstanceId)
  if (instanceId !== shownInstanceId) setShownInstanceId(instanceId)

  const handleInstanceSelection = (value: string) => {
    const parsed = parseInt(value, 10)
    if (Number.isNaN(parsed)) {
      setSelectedInstanceId(undefined)
      return
    }

    setSelectedInstanceId(parsed)
  }

  const { data: capabilities } = useInstanceCapabilities(instanceId, { enabled: !!instanceId })
  const supportsTorrentExport = capabilities?.supportsTorrentExport ?? true

  const shouldLoadData = !!instanceId && supportsTorrentExport

  const [backupsPage, setBackupsPage] = useState(1)

  const { data: settings, isLoading: settingsLoading } = useBackupSettings(instanceId ?? 0, { enabled: shouldLoadData })

  const executeRestore = useExecuteRestore(instanceId ?? 0)
  const restoring = executeRestore.isPending && executeRestore.variables?.dryRun === false
  const backupsOffset = (backupsPage - 1) * BACKUPS_PER_PAGE
  const { data: runsResponse, isLoading: runsLoading, isPlaceholderData: runsStale } = useBackupRuns(instanceId ?? 0, {
    limit: BACKUPS_PER_PAGE,
    offset: backupsOffset,
    enabled: shouldLoadData,
    restoring,
  })
  const runningRestore = runsResponse?.restore
  const restoreProgress = executeRestore.isIdle || (restoring && runningRestore?.runId === executeRestore.variables?.runId) ? runningRestore : undefined
  const visibleRuns = runsResponse?.runs ?? []
  const runs = useMemo(() => (runsResponse?.runs ?? []).filter(run => run.instanceId === instanceId), [runsResponse?.runs, instanceId])
  const queryClient = useQueryClient()
  const { data: firstPageResponse } = useBackupRuns(instanceId ?? 0, {
    limit: BACKUPS_PER_PAGE,
    offset: 0,
    enabled: shouldLoadData && backupsPage > 1,
  })
  const summaryRuns = useMemo(() => {
    if (!instanceId) return runs
    if (backupsPage === 1) return runs
    const freshest = firstPageResponse?.runs ?? queryClient.getQueryData<BackupRunsResponse>([
      "instance-backups",
      instanceId,
      "runs",
      BACKUPS_PER_PAGE,
      0,
    ])?.runs
    return freshest ?? runs
  }, [backupsPage, firstPageResponse, instanceId, queryClient, runs])
  const updateSettings = useUpdateBackupSettings(instanceId ?? 0)
  const triggerBackup = useTriggerBackup(instanceId ?? 0)
  const deleteRun = useDeleteBackupRun(instanceId ?? 0)
  const deleteAllRuns = useDeleteAllBackupRuns(instanceId ?? 0)
  const previewRestore = usePreviewRestore(instanceId ?? 0)
  const importManifest = useImportBackupManifest(instanceId ?? 0)
  const deletingRuns = usePendingIds(deleteBackupRunKey(instanceId ?? 0))
  const incognito = useIncognito()
  const { formatDate } = useDateTimeFormatters()

  const [formState, setFormState] = useState<SettingsFormState | null>(null)
  const [manifestRunId, setManifestRunId] = useState<number | undefined>()
  const [manifestOpen, setManifestOpen] = useState(false)
  const [manifestSearch, setManifestSearch] = useState("")

  const [restoreDialogOpen, setRestoreDialogOpen] = useState(false)
  const [restoreTargetRun, setRestoreTargetRun] = useState<BackupRun | null>(null)
  const [restoreMode, setRestoreMode] = useState<RestoreMode>("incremental")
  const [restoreDryRun, setRestoreDryRun] = useState(true)
  const [restoreStartPaused, setRestoreStartPaused] = useState(true)
  const [restoreSkipHashCheck, setRestoreSkipHashCheck] = useState(true)
  const [restoreAutoResume, setRestoreAutoResume] = useState(true)
  const [restorePlan, setRestorePlan] = useState<RestorePlan | null>(null)
  const [restorePlanLoading, setRestorePlanLoading] = useState(false)
  const [restorePlanError, setRestorePlanError] = useState<string | null>(null)
  const [restoreResult, setRestoreResult] = useState<RestoreResult | null>(null)
  const [restoreExcludedHashes, setRestoreExcludedHashes] = useState<string[]>([])
  const [restoreConfirmOpen, setRestoreConfirmOpen] = useState(false)

  const [importDialogOpen, setImportDialogOpen] = useState(false)
  const [importFile, setImportFile] = useState<File | null>(null)
  const [deleteAllOpen, setDeleteAllOpen] = useState(false)
  const [deleteRunTarget, setDeleteRunTarget] = useState<BackupRun | null>(null)

  const backupHistoryRef = useRef<HTMLDivElement>(null)
  const restorePlanReqRef = useRef(0)

  const { data: manifest, isLoading: manifestLoading } = useBackupManifest(instanceId ?? 0, manifestRunId, {
    enabled: supportsTorrentExport && !!instanceId,
  })

  const manifestCategoryEntries = useMemo(() => {
    const entries = Object.entries(manifest?.categories ?? {})
    entries.sort((a, b) => a[0].localeCompare(b[0], undefined, { sensitivity: "base" }))
    return entries
  }, [manifest])

  const manifestTags = useMemo(() => {
    const tagsList: string[] = [...(manifest?.tags ?? [])]
    tagsList.sort((a, b) => a.localeCompare(b, undefined, { sensitivity: "base" }))
    return tagsList
  }, [manifest])


  const manifestRun = visibleRuns.find(run => run.id === manifestRunId)
  const restoreExcludedSet = useMemo(() => new Set(restoreExcludedHashes), [restoreExcludedHashes])
  const restorePlanCounts = useMemo(
    () => (restorePlan ? getRestorePlanCounts(restorePlan, restoreExcludedHashes) : null),
    [restorePlan, restoreExcludedHashes]
  )

  const restoreUnsupportedChanges = useMemo(() => {
    if (!restorePlan) return [] as Array<{ hash: string; change: RestoreDiffChange }>
    const updates = restorePlan.torrents.update ?? []
    return updates.flatMap(update => (update.changes ?? []).filter(change => !change.supported).map(change => ({ hash: update.hash, change })))
  }, [restorePlan])

  const restorePlanHasActions = useMemo(() => {
    if (!restorePlan) return false
    const categories = restorePlan.categories
    const tags = restorePlan.tags
    const torrents = restorePlan.torrents
    return Boolean(
      categories.create?.length ||
      categories.update?.length ||
      categories.delete?.length ||
      tags.create?.length ||
      tags.delete?.length ||
      torrents.add?.length ||
      torrents.update?.length ||
      torrents.delete?.length
    )
  }, [restorePlan])

  useEffect(() => {
    if (!manifestOpen) {
      setManifestSearch("")
    }
  }, [manifestOpen])

  useEffect(() => {
    setManifestSearch("")
  }, [manifestRunId])

  const deferredManifestSearch = useDeferredValue(manifestSearch)

  const manifestSearchText = useMemo(() => manifest?.items.map(item => [
    item.name,
    item.category ?? "",
    item.tags?.join(", ") ?? "",
    item.hash,
  ].join(" ").toLowerCase()) ?? [], [manifest])

  const filteredManifestItems = useMemo(() => {
    if (!manifest) return []
    const query = deferredManifestSearch.trim().toLowerCase()
    if (!query) return manifest.items

    return manifest.items.filter((_, index) => manifestSearchText[index].includes(query))
  }, [manifest, manifestSearchText, deferredManifestSearch])

  useEffect(() => {
    if (settings) {
      setFormState({
        enabled: settings.enabled,
        hourlyEnabled: settings.hourlyEnabled,
        dailyEnabled: settings.dailyEnabled,
        weeklyEnabled: settings.weeklyEnabled,
        monthlyEnabled: settings.monthlyEnabled,
        keepHourly: settings.keepHourly,
        keepDaily: settings.keepDaily,
        keepWeekly: settings.keepWeekly,
        keepMonthly: settings.keepMonthly,
        includeCategories: settings.includeCategories,
        includeTags: settings.includeTags,
        includeSavePaths: settings.includeSavePaths,
      })
    }
  }, [settings])

  const lastRun = summaryRuns.length > 0 ? summaryRuns[0] : undefined
  const hasRuns = summaryRuns.length > 0
  const latestCompletedRun = useMemo(() => {
    return summaryRuns.find(run => run.status === "success")
  }, [summaryRuns])

  const hasActiveCadence = useMemo(() => {
    if (!formState) return false
    return formState.hourlyEnabled || formState.dailyEnabled || formState.weeklyEnabled || formState.monthlyEnabled
  }, [formState])

  const nextScheduleInfo = useMemo<{
    state: "loading" | "ready"
    kind?: BackupRunKind
    timestamp?: string
    status: string
  }>(() => {
    if (settingsLoading || !formState) {
      return {
        state: "loading",
        status: t("backups.summary.loadingSchedule"),
      }
    }

    if (!formState.enabled) {
      return {
        state: "ready",
        status: t("backups.summary.automaticBackupsOff"),
      }
    }

    const cadenceDefinitions: Array<{
      kind: BackupRunKind
      enabled: boolean
      computeNext: (last: Date) => Date
    }> = [
      { kind: "hourly", enabled: formState.hourlyEnabled, computeNext: last => addIntervalMs(last, 60 * 60 * 1000) },
      { kind: "daily", enabled: formState.dailyEnabled, computeNext: last => addIntervalMs(last, 24 * 60 * 60 * 1000) },
      { kind: "weekly", enabled: formState.weeklyEnabled, computeNext: last => addIntervalMs(last, 7 * 24 * 60 * 60 * 1000) },
      { kind: "monthly", enabled: formState.monthlyEnabled, computeNext: addOneMonth },
    ]
    const enabledCadences = cadenceDefinitions.filter(c => c.enabled)

    if (enabledCadences.length === 0) {
      return {
        state: "ready",
        status: t("backups.summary.enableCadenceToSchedule"),
      }
    }

    const enabledKinds = new Set(enabledCadences.map(c => c.kind))
    const activeRun = summaryRuns.find(
      run =>
        enabledKinds.has(run.kind) &&
        (run.status === "running" || run.status === "pending")
    )
    if (activeRun) {
      return {
        state: "ready",
        kind: activeRun.kind,
        timestamp: formatDateSafe(activeRun.startedAt ?? activeRun.requestedAt, formatDate),
        status: activeRun.status === "running"? t("backups.summary.currentlyRunning"): t("backups.summary.queuedStartSoon"),
      }
    }

    const lastSuccessByKind = buildLastSuccessMap(summaryRuns)
    const now = new Date()

    let best:
      | {
        kind: BackupRunKind
        nextDate?: Date
        hasHistory: boolean
      }
      | null = null

    for (const cadence of enabledCadences) {
      const lastSuccess = lastSuccessByKind[cadence.kind]
      const candidate = {
        kind: cadence.kind,
        nextDate: lastSuccess ? cadence.computeNext(lastSuccess) : undefined,
        hasHistory: !!lastSuccess,
      }

      if (!best) {
        best = candidate
        continue
      }

      const candidateTime = candidate.nextDate?.getTime() ?? now.getTime()
      const bestTime = best.nextDate?.getTime() ?? now.getTime()
      if (candidateTime < bestTime) {
        best = candidate
      }
    }

    if (!best) {
      return {
        state: "ready",
        status: t("backups.summary.waitingForScheduler"),
      }
    }

    if (!best.hasHistory) {
      return {
        state: "ready",
        kind: best.kind,
        status: t("backups.summary.waitingForFirstBackup"),
      }
    }

    if (!best.nextDate) {
      return {
        state: "ready",
        kind: best.kind,
        status: t("backups.summary.waitingForSchedulerInfo"),
      }
    }

    const overdue = best.nextDate.getTime() <= now.getTime()

    return {
      state: "ready",
      kind: best.kind,
      timestamp: formatDate(best.nextDate),
      status: overdue ? t("backups.summary.schedulerRetry") : "",
    }
  }, [formatDate, formState, settingsLoading, summaryRuns, t])

  const hasMoreBackups = runsResponse?.hasMore ?? false
  const canGoPrevious = backupsPage > 1
  const canGoNext = hasMoreBackups
  const shouldShowPagination = runsLoading || hasRuns || canGoPrevious

  useEffect(() => {
    setBackupsPage(1)
  }, [instanceId])

  useEffect(() => {
    if (backupsPage > 1 && backupHistoryRef.current) {
      backupHistoryRef.current.scrollIntoView({ behavior: "smooth", block: "start" })
    }
  }, [backupsPage])

  const requiresCadenceSelection = Boolean(formState?.enabled && !hasActiveCadence)

  const saveDisabled = !settings || !formState || updateSettings.isPending || requiresCadenceSelection

  const handleToggle = (key: SettingsToggleKey) => (checked: boolean) => {
    setFormState(prev => {
      if (!prev) return prev

      const next: SettingsFormState = { ...prev, [key]: checked }

      if (checked) {
        switch (key) {
          case "hourlyEnabled":
            if (next.keepHourly < 1) next.keepHourly = 1
            break
          case "dailyEnabled":
            if (next.keepDaily < 1) next.keepDaily = 1
            break
          case "weeklyEnabled":
            if (next.keepWeekly < 1) next.keepWeekly = 1
            break
          case "monthlyEnabled":
            if (next.keepMonthly < 1) next.keepMonthly = 1
            break
        }
      }

      return next
    })
  }

  const handleNumberChange = (key: SettingsNumericKey) => (event: ChangeEvent<HTMLInputElement>) => {
    const parsed = parseInt(event.target.value, 10)
    const rawValue = Number.isNaN(parsed) ? 0 : Math.max(parsed, 0)

    setFormState(prev => {
      if (!prev) return prev

      const next: SettingsFormState = { ...prev, [key]: rawValue }

      if (key === "keepHourly" && prev.hourlyEnabled && next.keepHourly < 1) {
        next.keepHourly = 1
      }
      if (key === "keepDaily" && prev.dailyEnabled && next.keepDaily < 1) {
        next.keepDaily = 1
      }
      if (key === "keepWeekly" && prev.weeklyEnabled && next.keepWeekly < 1) {
        next.keepWeekly = 1
      }
      if (key === "keepMonthly" && prev.monthlyEnabled && next.keepMonthly < 1) {
        next.keepMonthly = 1
      }

      return next
    })
  }

  const handleSave = async () => {
    if (!formState) return
    try {
      await updateSettings.mutateAsync({
        ...formState,
      })
      toast.success(t("backups.toasts.settingsUpdated"))
    } catch (error) {
      const message = error instanceof Error ? error.message : t("backups.toasts.failedToUpdateSettings")
      toast.error(message)
    }
  }

  const [savingAll, setSavingAll] = useState(false)
  const saveAllDisabled = saveDisabled || savingAll || instanceCapabilitiesPending

  const handleSaveAll = async () => {
    if (!formState) return
    setSavingAll(true)
    const results = await Promise.allSettled(
      (supportedInstances ?? []).map(inst => api.updateBackupSettings(inst.id, formState))
    )
    const failed = results.filter((result): result is PromiseRejectedResult => result.status === "rejected")

    await queryClient.invalidateQueries({ queryKey: ["instance-backups"] })

    if (failed.length === 0) {
      toast.success(t("backups.toasts.settingsAppliedAll"))
    } else {
      toast.error(t("backups.toasts.settingsAppliedPartial", {
        applied: results.length - failed.length,
        total: results.length,
      }))
    }
    setSavingAll(false)
  }

  const handleTrigger = async (kind: BackupRunKind = "manual") => {
    try {
      await triggerBackup.mutateAsync({ kind, requestedBy: "ui" })
      toast.success(t("backups.toasts.backupQueued"))
    } catch (error) {
      const message = error instanceof Error ? error.message : t("backups.toasts.failedToQueueBackup")
      toast.error(message)
    }
  }

  const handleDelete = async (run: BackupRun) => {
    try {
      await deleteRun.mutateAsync(run.id)
    } catch (error) {
      const message = error instanceof Error ? error.message : t("backups.toasts.failedToDeleteBackup")
      toast.error(message)
    }
  }

  const handleDeleteAll = async () => {
    try {
      await deleteAllRuns.mutateAsync()
    } catch (error) {
      const message = error instanceof Error ? error.message : t("backups.toasts.failedToDeleteBackups")
      toast.error(message)
      throw error
    }
  }

  const openManifest = (runId: number) => {
    setManifestRunId(runId)
    setManifestOpen(true)
  }

  const loadRestorePlan = async (
    mode: RestoreMode,
    run: BackupRun,
    options?: { reset?: boolean }
  ) => {
    const reqId = ++restorePlanReqRef.current
    setRestorePlanLoading(true)
    setRestorePlanError(null)
    if (options?.reset) {
      setRestorePlan(null)
    }
    try {
      const plan = await previewRestore.mutateAsync({ runId: run.id, mode })
      if (reqId !== restorePlanReqRef.current) return
      setRestorePlan(plan)
    } catch (error) {
      if (reqId !== restorePlanReqRef.current) return
      const refusalKey = error instanceof APIError ? restoreRefusalKeys[error.code ?? ""] : undefined
      const message = error instanceof Error ? error.message : t("backups.restore.failedToLoadPlan")
      setRestorePlanError(refusalKey ? t(refusalKey) : message)
    } finally {
      if (reqId === restorePlanReqRef.current) {
        setRestorePlanLoading(false)
      }
    }
  }

  const openRestore = async (run: BackupRun) => {
    setRestoreTargetRun(run)
    setRestoreMode("incremental")
    setRestoreDryRun(true)
    setRestoreStartPaused(true)
    setRestoreSkipHashCheck(true)
    setRestoreAutoResume(true)
    setRestoreResult(null)
    setRestorePlan(null)
    setRestorePlanError(null)
    setRestoreExcludedHashes([])
    setRestoreDialogOpen(true)
    await loadRestorePlan("incremental", run, { reset: true })
  }

  const handleRestoreModeChange = async (value: string) => {
    if (!restoreTargetRun) return
    const nextMode = value as RestoreMode
    setRestoreMode(nextMode)
    setRestoreResult(null)
    setRestoreExcludedHashes([])
    await loadRestorePlan(nextMode, restoreTargetRun, { reset: true })
  }

  const toggleExcluded = useCallback((hash: string) => {
    const normalizedHash = hash.trim()
    if (!restoreTargetRun || !normalizedHash) return
    setRestoreExcludedHashes(previous => previous.includes(normalizedHash)
      ? previous.filter(existing => existing !== normalizedHash)
      : [...previous, normalizedHash])
  }, [restoreTargetRun])

  const handleResetExcluded = async () => {
    if (!restoreTargetRun || restoreExcludedHashes.length === 0) {
      return
    }
    setRestoreExcludedHashes([])
  }

  const handleExecuteRestore = async () => {
    if (!restoreTargetRun) return
    const reqId = restorePlanReqRef.current
    try {
      const result = await executeRestore.mutateAsync({
        runId: restoreTargetRun.id,
        mode: restoreMode,
        dryRun: restoreDryRun,
        excludeHashes: restoreExcludedHashes,
        startPaused: restoreStartPaused,
        skipHashCheck: restoreSkipHashCheck,
        autoResumeVerified: restoreSkipHashCheck ? restoreAutoResume : false,
      })
      if (reqId === restorePlanReqRef.current) {
        setRestoreResult(result)
        setRestorePlan(prev => (restoreDryRun ? mergeExcludedRows(result.plan, prev, restoreExcludedHashes) : null))
        setRestorePlanError(null)
      }
      if (!restoreDryRun || reqId === restorePlanReqRef.current) {
        const message = restoreDryRun ? t("backups.restore.dryRunCompleted") : t("backups.restore.executed")
        toast.success(message)
      }
    } catch (error) {
      if (error instanceof APIError && error.status === 409) {
        if (reqId === restorePlanReqRef.current) {
          executeRestore.reset()
        }
        toast.error(t(restoreRefusalKeys[error.code ?? ""] ?? "backups.restore.alreadyRunning"))
        return
      }
      if (!restoreDryRun || reqId === restorePlanReqRef.current) {
        const message = error instanceof Error ? error.message : t("backups.restore.failedToExecute")
        toast.error(message)
      }
    }
  }

  const closeRestoreDialog = () => {
    restorePlanReqRef.current += 1
    setRestoreDialogOpen(false)
    setRestoreTargetRun(null)
    setRestorePlan(null)
    setRestorePlanLoading(false)
    setRestorePlanError(null)
    setRestoreResult(null)
    setRestoreExcludedHashes([])
    setRestoreStartPaused(true)
    setRestoreSkipHashCheck(true)
    setRestoreAutoResume(true)
    previewRestore.reset()
    executeRestore.reset()
  }

  const restoreCounts = restoreResult ? getRestoreSummaryCounts(restoreResult) : null

  const instancePicker = hasSupportedInstances && (
    <Select
      value={instanceId !== undefined ? instanceId.toString() : undefined}
      onValueChange={handleInstanceSelection}
    >
      <SelectTrigger className="min-w-0 max-w-48 xl:max-w-56">
        <div className="flex items-center gap-2 min-w-0 overflow-hidden">
          <HardDrive className="h-4 w-4 flex-shrink-0" />
          <span className="truncate">
            <SelectValue placeholder={t("backups.selectInstancePlaceholder")} />
          </span>
        </div>
      </SelectTrigger>
      <SelectContent>
        {supportedInstances.map((inst) => (
          <SelectItem key={inst.id} value={inst.id.toString()}>
            <div className="flex items-center max-w-40 gap-2">
              <span className="truncate">{inst.name}</span>
              <span
                className={`ml-auto h-2 w-2 rounded-full flex-shrink-0 ${
                  inst.connected ? "bg-success" : "bg-destructive"
                }`}
              />
            </div>
          </SelectItem>
        ))}
      </SelectContent>
    </Select>
  )

  if (!instanceId) {
    if (instancesLoading || instanceCapabilitiesPending) return <BackupsPending />
    const selectionHeading = hasInstances ? t("backups.selection.noCompatibleHeading") : t("backups.selection.connectHeading")
    const selectionMessage = hasInstances ? t("backups.selection.noCompatibleDescription") : t("backups.selection.noInstancesDescription")

    return (
      <Page title={t("backups.pageTitle")} description={t("common:pages.backups.description")} controls={instancePicker}>
        <Card>
          <CardContent className="flex flex-col items-center justify-center py-12 space-y-4">
            <HardDrive className="h-16 w-16 text-muted-foreground/40" />
            <div className="text-center space-y-2">
              <p className="text-lg font-medium">{selectionHeading}</p>
              <p className="text-sm text-muted-foreground max-w-md">{selectionMessage}</p>
            </div>
            {!hasSupportedInstances && (
              <Button variant="outline" asChild>
                <Link to="/instances">
                  {t("backups.selection.goToInstances")}
                </Link>
              </Button>
            )}
          </CardContent>
        </Card>
      </Page>
    )
  }

  if (!supportsTorrentExport) {
    const versionRaw = capabilities?.webAPIVersion?.trim()
    const reportedVersion = versionRaw && versionRaw.length > 0 ? versionRaw : t("backups.unsupported.olderApiVersion")

    return (
      <Page title={t("backups.pageTitle")} description={t("common:pages.backups.description")} controls={instancePicker}>
        <Alert variant="destructive">
          <AlertTitle>{t("backups.unsupported.title")}</AlertTitle>
          <AlertDescription>
            {t("backups.unsupported.description", { version: reportedVersion })}
          </AlertDescription>
        </Alert>
        {instanceId && (
          <Button variant="outline" asChild>
            <Link to="/instances/$instanceId" params={{ instanceId: instanceId.toString() }}>
              {t("backups.unsupported.returnToInstanceOverview")}
            </Link>
          </Button>
        )}
      </Page>
    )
  }

  return (
    <Page
      title={t("backups.pageTitle")}
      description={t("common:pages.backups.description")}
      controls={instancePicker}
    >
      <Card>
        <CardHeader>
          <CardTitle>{t("backups.settings.title")}</CardTitle>
          <CardDescription className="flex flex-wrap gap-x-6 gap-y-1">
            <span>
              {t("backups.summary.lastBackup")}:{" "}
              <span className="text-foreground">
                {runsLoading || runsStale ? t("backups.summary.loading") : lastRun ? `${runKindLabels[lastRun.kind]}, ${formatDateSafe(lastRun.completedAt ?? lastRun.requestedAt, formatDate)}` : t("backups.summary.noBackupsYet")}
              </span>
              {lastRun && lastRun.status !== "success" && (
                <Badge variant={statusVariants[lastRun.status]} className="ml-2 capitalize">{t(`backups.statusLabels.${lastRun.status}`, lastRun.status)}</Badge>
              )}
            </span>
            <span>
              {t("backups.summary.nextScheduledBackup")}:{" "}
              <span className="text-foreground">
                {nextScheduleInfo.kind
                  ? [runKindLabels[nextScheduleInfo.kind], nextScheduleInfo.timestamp].filter(Boolean).join(", ")
                  : nextScheduleInfo.status}
              </span>
            </span>
            {nextScheduleInfo.kind && nextScheduleInfo.status && (
              <span className="basis-full">{nextScheduleInfo.status}</span>
            )}
          </CardDescription>
        </CardHeader>
        <CardContent className="space-y-6">
          {settingsLoading || !formState ? (
            <BackupSettingsPlaceholder />
          ) : (
            <>
              <div className="grid gap-x-10 gap-y-4 md:grid-cols-2">
                {SETTING_TOGGLES.map(({ field, key }) => (
                  <div key={field} className="flex items-center justify-between gap-3">
                    <div className="flex items-center gap-1.5">
                      <Label htmlFor={`backup-${field}`}>{t(`backups.settings.${key}`)}</Label>
                      <FieldHelp>{t(`backups.settings.${key}Description`)}</FieldHelp>
                    </div>
                    <Switch id={`backup-${field}`} checked={formState[field]} onCheckedChange={handleToggle(field)} />
                  </div>
                ))}
              </div>

              <Separator />

              <div className={cn("space-y-4", !formState.enabled && "opacity-60")}>
                <div className="space-y-1">
                  <p className="text-sm font-medium">{t("backups.settings.schedule.title")}</p>
                  <p className="text-xs text-muted-foreground">
                    {formState.enabled ? t("backups.settings.schedule.description") : t("backups.settings.schedule.offHint")}
                  </p>
                </div>
                <div className="grid gap-x-10 gap-y-4 md:grid-cols-2">
                  {SCHEDULE_CADENCES.map(({ kind, enabled, keep }) => (
                    <div key={kind} className="flex items-center gap-3">
                      <div className="flex flex-1 items-center gap-1.5">
                        <Label htmlFor={`backup-${enabled}`}>{t(`backups.settings.schedule.${kind}`)}</Label>
                        <FieldHelp>
                          {t(`backups.settings.schedule.${kind}Tooltip`)} {t(`backups.settings.schedule.${kind}Description`)}
                        </FieldHelp>
                      </div>
                      <Label htmlFor={`backup-${keep}`} className="font-normal text-muted-foreground">
                        {t("backups.settings.schedule.keep")}
                      </Label>
                      <Input
                        id={`backup-${keep}`}
                        type="number"
                        className="h-8 w-20"
                        min={formState[enabled] ? 1 : 0}
                        value={formState[keep]}
                        onChange={handleNumberChange(keep)}
                        disabled={!formState.enabled || !formState[enabled]}
                      />
                      <Switch id={`backup-${enabled}`} checked={formState[enabled]} onCheckedChange={handleToggle(enabled)} disabled={!formState.enabled} />
                    </div>
                  ))}
                </div>
                {requiresCadenceSelection && (
                  <p className="text-xs text-destructive">{t("backups.settings.actions.requiresCadence")}</p>
                )}
              </div>
            </>
          )}
        </CardContent>
        <CardFooter className="flex flex-col-reverse gap-3 border-t sm:flex-row sm:items-center sm:justify-between">
          <div className="flex flex-wrap items-center gap-3">
            <Button variant="outline" onClick={() => handleTrigger("manual")} pending={triggerBackup.isPending}>
              <ArrowDownToLine className="mr-2 h-4 w-4" /> {t("backups.settings.actions.runManualBackup")}
            </Button>
            <Button variant="ghost" onClick={() => setImportDialogOpen(true)}>
              <FileText className="mr-2 h-4 w-4" /> {t("backups.import.title")}
            </Button>
          </div>
          <div className="flex flex-wrap items-center gap-3">
            <Tooltip disabled={!instanceCapabilitiesPending}>
              <TooltipTrigger asChild>
                <span className="inline-flex" tabIndex={instanceCapabilitiesPending ? 0 : undefined}>
                  <Button
                    variant="outline"
                    onClick={handleSaveAll}
                    disabled={saveAllDisabled && !savingAll}
                    pending={savingAll}
                  >
                    {t("backups.settings.actions.saveAll")}
                  </Button>
                </span>
              </TooltipTrigger>
              <TooltipContent>{t("backups.settings.actions.waitForCapabilities")}</TooltipContent>
            </Tooltip>
            <Button onClick={handleSave} disabled={(saveDisabled && !updateSettings.isPending) || savingAll} pending={updateSettings.isPending}>
              <Save className="mr-2 h-4 w-4" /> {t("backups.settings.actions.saveChanges")}
            </Button>
          </div>
        </CardFooter>
      </Card>

      <ResponsiveDialog
        kind="form"
        size="xl"
        open={restoreDialogOpen}
        onOpenChange={(open: boolean) => {
          if (!open) {
            closeRestoreDialog()
          }
        }}
        title={t("backups.restore.title")}
        description={restoreTargetRun ? t("backups.restore.runDescription", {
          id: restoreTargetRun.id,
          kind: runKindLabels[restoreTargetRun.kind],
        }) : t("backups.restore.selectBackup")}
        pinned={(
          <div className="space-y-3 border-b pb-3">
            <div className="flex flex-wrap items-center gap-4">
              <div className="flex items-center gap-2">
                <span className="text-sm font-medium">{t("backups.restore.mode")}</span>
                <div className="flex items-center gap-2">
                  <Select
                    value={restoreMode}
                    onValueChange={handleRestoreModeChange}
                    disabled={restorePlanLoading || executeRestore.isPending || !restoreTargetRun}
                  >
                    <SelectTrigger className="w-[180px]">
                      <SelectValue placeholder={t("backups.restore.selectMode")} />
                    </SelectTrigger>
                    <SelectContent>
                      <SelectItem value="incremental">{t("backups.restore.incremental")}</SelectItem>
                      <SelectItem value="overwrite">{t("backups.restore.overwrite")}</SelectItem>
                      <SelectItem value="complete">{t("backups.restore.complete")}</SelectItem>
                    </SelectContent>
                  </Select>
                  <Tooltip>
                    <TooltipTrigger asChild>
                      <span
                        className="inline-flex h-8 w-8 cursor-help items-center justify-center rounded-full text-muted-foreground hover:text-foreground"
                      >
                        <CircleHelp className="h-4 w-4" />
                      </span>
                    </TooltipTrigger>
                    <TooltipContent align="start" className="max-w-sm text-xs">
                      <p className="font-bold">{t("backups.restore.incremental")}</p>
                      <p className="mb-2">{t("backups.restore.incrementalDescription")}</p>
                      <p className="font-bold">{t("backups.restore.overwrite")}</p>
                      <p className="mb-2">{t("backups.restore.overwriteDescription")}</p>
                      <p className="font-bold">{t("backups.restore.complete")}</p>
                      <p>{t("backups.restore.completeDescription")}</p>
                    </TooltipContent>
                  </Tooltip>
                </div>
              </div>

              <div className="flex items-center gap-2">
                <Switch
                  id="restore-dry-run"
                  checked={restoreDryRun}
                  onCheckedChange={setRestoreDryRun}
                />
                <Label htmlFor="restore-dry-run">{t("backups.restore.dryRun")}</Label>
              </div>
            </div>
            {restoreProgress && <RestoreProgressStatus progress={restoreProgress} />}
          </div>
        )}
        footer={(
          <DialogActions
            secondary={(
              <>
                {restoreExcludedHashes.length > 0 ? (
                  <Button
                    type="button"
                    variant="ghost"
                    onClick={handleResetExcluded}
                    disabled={restorePlanLoading || executeRestore.isPending}
                  >
                    <Undo2 /> {t("backups.restore.reincludeAll")}
                  </Button>
                ) : null}
                <Button
                  type="button"
                  variant="outline"
                  onClick={() => restoreTargetRun && loadRestorePlan(restoreMode, restoreTargetRun)}
                  disabled={restorePlanLoading || executeRestore.isPending || !restoreTargetRun}
                >
                  <ListChecks /> {t("backups.restore.refreshPlan")}
                </Button>
              </>
            )}
          >
            <Button
              type="button"
              onClick={() => restoreDryRun ? handleExecuteRestore() : setRestoreConfirmOpen(true)}
              disabled={!restoreTargetRun || restorePlanLoading || (!restorePlan && (!restoreDryRun || !!restorePlanError))}
              pending={executeRestore.isPending || !!restoreProgress}
            >
              {executeRestore.isPending
                ? !restoreDryRun && restorePlanCounts && !restoreProgress
                  ? t("backups.restore.applying", { add: restorePlanCounts.torrents.added, update: restorePlanCounts.torrents.updated, delete: restorePlanCounts.torrents.deleted })
                  : t("backups.restore.executing")
                : restoreDryRun ? t("backups.restore.runDryRun") : t("backups.restore.execute")}
            </Button>
          </DialogActions>
        )}
      >
        <div className="space-y-4 pt-2">
          {!restoreDryRun && (restorePlanCounts?.torrents.added ?? 0) > 0 && (
            <div className="space-y-2 rounded-md border p-3">
              <p className="text-xs font-medium text-muted-foreground">{t("backups.restore.addOptions")}</p>
              <div className="flex flex-wrap items-center gap-4">
                <div className="flex items-center gap-2">
                  <Switch id="restore-start-paused" checked={restoreStartPaused} onCheckedChange={setRestoreStartPaused} />
                  <Label htmlFor="restore-start-paused">{t("backups.restore.startPaused")}</Label>
                </div>
                <div className="flex items-center gap-2">
                  <Switch id="restore-skip-hash-check" checked={restoreSkipHashCheck} onCheckedChange={setRestoreSkipHashCheck} />
                  <Label htmlFor="restore-skip-hash-check">{t("backups.restore.skipRecheck")}</Label>
                </div>
                <div className="flex items-center gap-2">
                  <Switch
                    id="restore-auto-resume"
                    checked={restoreAutoResume}
                    onCheckedChange={setRestoreAutoResume}
                    disabled={!restoreSkipHashCheck}
                  />
                  <Label htmlFor="restore-auto-resume">{t("backups.restore.autoResume")}</Label>
                  <FieldHelp>
                    {t("backups.restore.autoResumeTooltip")}{" "}
                    {restoreSkipHashCheck && restoreAutoResume
                      ? t("backups.restore.autoResumeEnabled")
                      : restoreSkipHashCheck
                        ? t("backups.restore.autoResumeDisabled")
                        : t("backups.restore.autoResumeRequiresSkipRecheck")}
                  </FieldHelp>
                </div>
              </div>
            </div>
          )}

          {restoreResult && restoreCounts && (
            <div className="rounded-md border p-4 space-y-3">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <h4 className="text-sm font-semibold">{t("backups.restore.lastExecution")}</h4>
                <Badge variant={restoreResult.dryRun ? "outline" : "default"}>
                  {restoreResult.dryRun ? t("backups.restore.dryRun") : t("backups.restore.applied")}
                </Badge>
              </div>
              <p className="text-xs text-muted-foreground">{t("backups.restore.modeLabel", { mode: restoreResult.mode })}</p>
              <div className="grid gap-3 md:grid-cols-3 text-sm">
                <div>
                  <p className="font-medium">{t("backups.restore.categories")}</p>
                  <p className="text-xs text-muted-foreground">
                    +{restoreCounts.categories.created} / Δ{restoreCounts.categories.updated} / −{restoreCounts.categories.deleted}
                  </p>
                </div>
                <div>
                  <p className="font-medium">{t("backups.restore.tags")}</p>
                  <p className="text-xs text-muted-foreground">
                    +{restoreCounts.tags.created} / −{restoreCounts.tags.deleted}
                  </p>
                </div>
                <div>
                  <p className="font-medium">{t("backups.restore.torrents")}</p>
                  <p className="text-xs text-muted-foreground">
                    +{restoreCounts.torrents.added} / Δ{restoreCounts.torrents.updated} / −{restoreCounts.torrents.deleted}
                  </p>
                </div>
              </div>
              {restoreResult.warnings?.length ? (
                <div className="rounded-md border border-warning/30 bg-warning/10 p-3 space-y-1 text-sm text-warning">
                  <p className="font-medium">{t("backups.restore.warnings")}</p>
                  <ul className="list-disc pl-5 space-y-1">
                    {restoreResult.warnings.map((warning, index) => (
                      <li key={`restore-warning-${index}`}>{warning}</li>
                    ))}
                  </ul>
                </div>
              ) : null}
              {restoreResult.errors?.length ? (
                <div className="rounded-md border border-destructive/40 bg-destructive/10 p-3 space-y-1 text-sm text-destructive">
                  <p className="font-medium">{t("backups.restore.errors")}</p>
                  <ul className="list-disc pl-5 space-y-1">
                    {restoreResult.errors.map((errorItem, index) => (
                      <li key={`restore-error-${index}`}>
                        {errorItem.operation}: {errorItem.target} — {incognito.reason(errorItem.message)}
                      </li>
                    ))}
                  </ul>
                </div>
              ) : null}
            </div>
          )}

          <div className="space-y-6">
            {!restorePlan && restorePlanLoading ? (
              <div className="space-y-3" aria-busy="true">
                {restoreTargetRun ? (
                  <p className="text-sm text-muted-foreground">
                    {t("backups.restore.planLoadingSummary", { count: restoreTargetRun.torrentCount, kind: runKindLabels[restoreTargetRun.kind], date: formatDateSafe(restoreTargetRun.completedAt ?? restoreTargetRun.requestedAt, formatDate) })}
                  </p>
                ) : null}
                <ListPlaceholder rows={4} />
              </div>
            ) : !restorePlan && restorePlanError ? (
              <p className="text-sm text-destructive">{restorePlanError}</p>
            ) : restorePlan ? (
              <div className={cn("space-y-6 transition-opacity", restorePlanLoading && "opacity-60")} aria-busy={restorePlanLoading}>
                {restorePlanError ? (
                  <p className="text-sm text-destructive">{restorePlanError}</p>
                ) : null}

                {restoreExcludedHashes.length > 0 ? (
                  <div className="flex flex-wrap items-center justify-between gap-2 rounded-md border border-muted-foreground/40 bg-muted/20 px-3 py-2">
                    <div className="flex items-center gap-2 text-sm">
                      <Badge variant="secondary" className="text-10 uppercase">{t("backups.restore.excludedBadge")}</Badge>
                      <span>{t("backups.restore.excludedSummary", { count: restoreExcludedHashes.length })}</span>
                    </div>
                  </div>
                ) : null}

                {restorePlanCounts && restorePlanHasActions ? (
                  <p className="text-sm text-muted-foreground">
                    {t("backups.restore.planSummary", { add: restorePlanCounts.torrents.added, update: restorePlanCounts.torrents.updated, delete: restorePlanCounts.torrents.deleted })}
                  </p>
                ) : null}

                {restorePlanHasActions ? (
                  <>
                    <section className="space-y-2">
                      <h4 className="text-sm font-semibold">{t("backups.restore.categories")}</h4>
                      {(restorePlan.categories.create?.length ||
                      restorePlan.categories.update?.length ||
                      restorePlan.categories.delete?.length) ? (
                          <div className="space-y-3">
                            {restorePlan.categories.create?.length ? (
                              <div>
                                <p className="text-xs font-medium text-muted-foreground mb-1">{t("backups.restore.create")}</p>
                                <ul className="space-y-1 text-sm">
                                  {restorePlan.categories.create.map(item => (
                                    <li key={`cat-create-${item.name}`} className="flex flex-wrap items-center gap-2">
                                      <Badge variant="outline" className="text-10 uppercase">{t("backups.restore.create")}</Badge>
                                      <span>{item.name}</span>
                                      {item.savePath ? (
                                        <span className="text-xs text-muted-foreground">({item.savePath})</span>
                                      ) : null}
                                    </li>
                                  ))}
                                </ul>
                              </div>
                            ) : null}
                            {restorePlan.categories.update?.length ? (
                              <div>
                                <p className="text-xs font-medium text-muted-foreground mb-1">{t("backups.restore.update")}</p>
                                <ul className="space-y-1 text-sm">
                                  {restorePlan.categories.update.map(item => (
                                    <li key={`cat-update-${item.name}`} className="flex flex-wrap items-center gap-2">
                                      <Badge variant="secondary" className="text-10 uppercase">{t("backups.restore.update")}</Badge>
                                      <span>{item.name}</span>
                                      <span className="text-xs text-muted-foreground">
                                        {item.currentPath || "—"} → {item.desiredPath || "—"}
                                      </span>
                                    </li>
                                  ))}
                                </ul>
                              </div>
                            ) : null}
                            {restorePlan.categories.delete?.length ? (
                              <div>
                                <p className="text-xs font-medium text-muted-foreground mb-1">{t("backups.restore.delete")}</p>
                                <ul className="space-y-1 text-sm">
                                  {restorePlan.categories.delete.map(name => (
                                    <li key={`cat-delete-${name}`} className="flex items-center gap-2">
                                      <Badge variant="destructive" className="text-10 uppercase">{t("backups.restore.delete")}</Badge>
                                      <span>{name}</span>
                                    </li>
                                  ))}
                                </ul>
                              </div>
                            ) : null}
                          </div>
                        ) : (
                          <p className="text-sm text-muted-foreground">{t("backups.restore.noCategoryChanges")}</p>
                        )}
                    </section>

                    <section className="space-y-2">
                      <h4 className="text-sm font-semibold">{t("backups.restore.tags")}</h4>
                      {(restorePlan.tags.create?.length || restorePlan.tags.delete?.length) ? (
                        <div className="space-y-3">
                          {restorePlan.tags.create?.length ? (
                            <div>
                              <p className="text-xs font-medium text-muted-foreground mb-1">{t("backups.restore.create")}</p>
                              <ul className="flex flex-wrap gap-2 text-sm">
                                {restorePlan.tags.create.map(item => (
                                  <li key={`tag-create-${item.name}`}>
                                    <Badge variant="outline">{item.name}</Badge>
                                  </li>
                                ))}
                              </ul>
                            </div>
                          ) : null}
                          {restorePlan.tags.delete?.length ? (
                            <div>
                              <p className="text-xs font-medium text-muted-foreground mb-1">{t("backups.restore.delete")}</p>
                              <ul className="flex flex-wrap gap-2 text-sm">
                                {restorePlan.tags.delete.map(name => (
                                  <li key={`tag-delete-${name}`}>
                                    <Badge variant="destructive">{name}</Badge>
                                  </li>
                                ))}
                              </ul>
                            </div>
                          ) : null}
                        </div>
                      ) : (
                        <p className="text-sm text-muted-foreground">{t("backups.restore.noTagChanges")}</p>
                      )}
                    </section>

                    <section className="space-y-2">
                      <h4 className="text-sm font-semibold">{t("backups.restore.torrents")}</h4>
                      {(restorePlan.torrents.add?.length ||
                      restorePlan.torrents.update?.length ||
                      restorePlan.torrents.delete?.length) ? (
                          <div className="space-y-4">
                            {restorePlan.torrents.add?.length ? (
                              <RestorePlanGroup label={t("backups.restore.add")} count={restorePlan.torrents.add.length} defaultOpen={restorePlan.torrents.add.length <= OPEN_PLAN_GROUP_LIMIT}>
                                {() => (
                                  <RestoreAddList
                                    items={restorePlan.torrents.add ?? []}
                                    excludedHashes={restoreExcludedSet}
                                    loading={restorePlanLoading}
                                    onToggleExcluded={toggleExcluded}
                                  />
                                )}
                              </RestorePlanGroup>
                            ) : null}
                            {restorePlan.torrents.update?.length ? (
                              <RestorePlanGroup label={t("backups.restore.update")} count={restorePlan.torrents.update.length} defaultOpen={restorePlan.torrents.update.length <= OPEN_PLAN_GROUP_LIMIT}>
                                {() => (
                                  <RestoreUpdateList
                                    items={restorePlan.torrents.update ?? []}
                                    excludedHashes={restoreExcludedSet}
                                    loading={restorePlanLoading}
                                    onToggleExcluded={toggleExcluded}
                                  />
                                )}
                              </RestorePlanGroup>
                            ) : null}
                            {restorePlan.torrents.delete?.length ? (
                              <RestorePlanGroup label={t("backups.restore.delete")} count={restorePlan.torrents.delete.length} defaultOpen>
                                {() => (
                                  <RestoreDeleteList
                                    hashes={restorePlan.torrents.delete ?? []}
                                    excludedHashes={restoreExcludedSet}
                                    loading={restorePlanLoading}
                                    onToggleExcluded={toggleExcluded}
                                  />
                                )}
                              </RestorePlanGroup>
                            ) : null}
                          </div>
                        ) : (
                          <p className="text-sm text-muted-foreground">{t("backups.restore.noTorrentChanges")}</p>
                        )}
                    </section>
                  </>
                ) : (
                  <p className="text-sm text-muted-foreground">{t("backups.restore.noChangesRequired")}</p>
                )}

                {restoreUnsupportedChanges.length > 0 && (
                  <div className="rounded-md border border-warning/30 bg-warning/10 p-3 space-y-2 text-sm text-warning">
                    <p className="font-medium">{t("backups.restore.manualFollowUpRequired")}</p>
                    <ul className="list-disc pl-5 space-y-1">
                      {restoreUnsupportedChanges.map(({ hash, change }, index) => (
                        <li key={`unsupported-${hash}-${change.field}-${index}`}>
                          <code className="text-xs">{hash}</code> • {humanizeChangeField(change.field)}
                          {change.message ? <span> — {change.message}</span> : null}
                        </li>
                      ))}
                    </ul>
                  </div>
                )}
              </div>
            ) : restoreResult ? null : (
              <p className="text-sm text-muted-foreground">{t("backups.restore.selectBackup")}</p>
            )}
          </div>
        </div>
      </ResponsiveDialog>

      {restorePlanCounts && (
        <RestoreConfirmDialog
          open={restoreConfirmOpen}
          onOpenChange={setRestoreConfirmOpen}
          mode={restoreMode}
          torrents={restorePlanCounts.torrents}
          onConfirm={() => void handleExecuteRestore()}
        />
      )}

      <ResponsiveDialog
        kind="quick"
        size="sm"
        open={importDialogOpen}
        dismissible={!importManifest.isPending}
        onOpenChange={(open: boolean) => {
          setImportDialogOpen(open)
          if (!open) {
            setImportFile(null)
          }
        }}
        title={t("backups.import.title")}
        description={t("backups.import.description")}
        footer={(
          <DialogActions>
            <Button type="button" variant="outline" disabled={importManifest.isPending} onClick={() => setImportDialogOpen(false)}>
              {t("backups.import.cancel")}
            </Button>
            <Button
              type="button"
              onClick={async () => {
                if (!importFile) return

                try {
                  await importManifest.mutateAsync(importFile)
                  toast.success(t("backups.import.success"))
                  setImportDialogOpen(false)
                  setImportFile(null)
                } catch (error) {
                  toast.error(t("backups.import.failed"), { description: formatErrorMessage(error instanceof Error ? error.message : undefined) })
                }
              }}
              disabled={!importFile}
              pending={importManifest.isPending}
            >
              {importManifest.isPending ? t("backups.import.importing") : t("backups.import.importAction")}
            </Button>
          </DialogActions>
        )}
      >
        <div className="space-y-2">
          <Label htmlFor="manifest-file">{t("backups.import.fileLabel")}</Label>
          <Input
            id="manifest-file"
            type="file"
            accept=".json,.zip,.tar,.tgz,.zst,.br,.xz,application/json,application/zip,application/x-tar,application/gzip,application/zstd,application/x-brotli,application/x-xz"
            onChange={(e) => {
              const file = e.target.files?.[0]
              setImportFile(file || null)
            }}
          />
          {importFile && (
            <p className="text-sm text-muted-foreground">
              {t("backups.import.selectedFile", { name: importFile.name, size: (importFile.size / 1024).toFixed(1) })}
            </p>
          )}
        </div>
      </ResponsiveDialog>

      <div ref={backupHistoryRef}>
        <Card>
          <CardHeader>
            <div className="flex flex-wrap items-center justify-between gap-x-4 gap-y-3">
              <CardTitle>{t("backups.history.title")}</CardTitle>
              <div className="flex flex-wrap items-center gap-2">
                <Button
                  variant="ghost"
                  size="sm"
                  disabled={runsLoading || !hasRuns}
                  pending={deleteAllRuns.isPending}
                  onClick={() => setDeleteAllOpen(true)}
                >
                  <Trash className="mr-2 h-4 w-4" /> {t("backups.history.deleteAll")}
                </Button>
                <Button variant="outline" size="sm" onClick={() => handleTrigger("manual")} pending={triggerBackup.isPending}>
                  <ArrowDownToLine className="mr-2 h-4 w-4" /> {t("backups.settings.actions.runManualBackup")}
                </Button>
                <Button
                  variant="default"
                  size="sm"
                  onClick={() => latestCompletedRun && openRestore(latestCompletedRun)}
                  disabled={!latestCompletedRun || executeRestore.isPending || runsLoading}
                >
                  <Undo2 className="mr-2 h-4 w-4" /> {t("backups.history.restoreFromLatest")}
                </Button>
              </div>
            </div>
          </CardHeader>
          <CardContent className="space-y-4">
            {runsLoading ? (
              <TablePlaceholder rows={5} columns={7} />
            ) : visibleRuns.length > 0 ? (
              <Table className={cn("transition-opacity", (runsStale || deleteAllRuns.isPending) && "opacity-60")} aria-busy={runsStale || deleteAllRuns.isPending}>
                <TableHeader>
                  <TableRow>
                    <TableHead>{t("backups.history.table.type")}</TableHead>
                    <TableHead>{t("backups.history.table.status")}</TableHead>
                    <TableHead className="w-40">{t("backups.history.table.requested")}</TableHead>
                    <TableHead className="w-40">{t("backups.history.table.completed")}</TableHead>
                    <TableHead className="text-right">{t("backups.history.table.torrents")}</TableHead>
                    <TableHead className="text-right">{t("backups.history.table.size")}</TableHead>
                    <TableHead pinEnd className="text-right">{t("backups.history.table.actions")}</TableHead>
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {visibleRuns.map(run => {
                    const busy = run.id < 0 || deletingRuns.has(run.id)
                    const unavailableReason = run.status === "pending" || run.status === "running"
                      ? t("backups.history.actions.downloadUnavailableReason.running")
                      : run.status === "success"
                        ? t("backups.history.actions.downloadUnavailableReason.empty")
                        : t("backups.history.actions.downloadUnavailableReason.failed")
                    return (
                      <TableRow key={run.id} aria-busy={busy} className={cn("transition-opacity", busy && "opacity-60")}>
                        <TableCell className="font-medium">{runKindLabels[run.kind]}</TableCell>
                        <TableCell>
                          {run.status === "running" && run.progressTotal && run.progressTotal > 0 ? (
                            <div className="space-y-1 min-w-[200px]">
                              <Progress value={run.progressPercentage ?? 0} indeterminate={run.progressPercentage == null} className="h-2" />
                              <p className="text-xs text-muted-foreground">
                                {t("backups.summary.progress", {
                                  current: run.progressCurrent ?? 0,
                                  total: run.progressTotal,
                                  percentage: (run.progressPercentage ?? 0).toFixed(1),
                                })}
                              </p>
                            </div>
                          ) : (
                            <Badge variant={statusVariants[run.status]} className="capitalize">{t(`backups.statusLabels.${run.status}`, run.status)}</Badge>
                          )}
                        </TableCell>
                        <TableCell>{formatDateSafe(run.requestedAt, formatDate)}</TableCell>
                        <TableCell>{formatDateSafe(run.completedAt, formatDate)}</TableCell>
                        <TableCell className="text-right">{run.torrentCount}</TableCell>
                        <TableCell className="text-right">{formatBytes(run.totalBytes)}</TableCell>
                        <TableCell pinEnd>
                          <div className="flex justify-end gap-2">
                            <Tooltip>
                              <TooltipTrigger asChild>
                                <Button
                                  variant="ghost"
                                  size="icon"
                                  onClick={() => openManifest(run.id)}
                                  disabled={busy}
                                  aria-label={t("backups.history.actions.viewManifest")}
                                >
                                  <FileText className="h-4 w-4" />
                                </Button>
                              </TooltipTrigger>
                              <TooltipContent>{t("backups.history.actions.viewManifest")}</TooltipContent>
                            </Tooltip>
                            {run.status === "success" ? (
                              <Tooltip>
                                <TooltipTrigger asChild>
                                  <Button
                                    variant="ghost"
                                    size="icon"
                                    onClick={() => openRestore(run)}
                                    disabled={busy}
                                    aria-label={t("backups.history.actions.restoreFromBackup")}
                                  >
                                    <Undo2 className="h-4 w-4" />
                                  </Button>
                                </TooltipTrigger>
                                <TooltipContent>{t("backups.history.actions.restoreFromBackup")}</TooltipContent>
                              </Tooltip>
                            ) : (
                              <Tooltip>
                                <TooltipTrigger asChild openOnTap>
                                  <span tabIndex={0} className="inline-flex rounded-md">
                                    <Button variant="ghost" size="icon" disabled aria-label={t("backups.history.actions.restoreFromBackup")}>
                                      <Undo2 />
                                    </Button>
                                  </span>
                                </TooltipTrigger>
                                <TooltipContent>{unavailableReason}</TooltipContent>
                              </Tooltip>
                            )}
                            {run.status === "success" && run.torrentCount > 0 && !busy ? (
                              <Tooltip>
                                <DropdownMenu>
                                  <TooltipTrigger asChild>
                                    <DropdownMenuTrigger asChild>
                                      <Button variant="ghost" size="icon" aria-label={t("backups.history.actions.downloadBackup")}>
                                        <Download className="h-4 w-4" />
                                      </Button>
                                    </DropdownMenuTrigger>
                                  </TooltipTrigger>
                                  <TooltipContent>{t("backups.history.actions.downloadBackup")}</TooltipContent>
                                  <DropdownMenuContent align="end">
                                    <DropdownMenuItem asChild>
                                      <a
                                        href={api.getBackupDownloadUrl(run.instanceId, run.id, "zip")}
                                        rel="noreferrer"
                                        download
                                      >
                                        {t("backups.history.downloadFormats.zip")}
                                      </a>
                                    </DropdownMenuItem>
                                    <DropdownMenuItem asChild>
                                      <a
                                        href={api.getBackupDownloadUrl(run.instanceId, run.id, "tar.gz")}
                                        rel="noreferrer"
                                        download
                                      >
                                        {t("backups.history.downloadFormats.tarGz")}
                                      </a>
                                    </DropdownMenuItem>
                                    <DropdownMenuItem asChild>
                                      <a
                                        href={api.getBackupDownloadUrl(run.instanceId, run.id, "tar.zst")}
                                        rel="noreferrer"
                                        download
                                      >
                                        {t("backups.history.downloadFormats.tarZst")}
                                      </a>
                                    </DropdownMenuItem>
                                    <DropdownMenuItem asChild>
                                      <a
                                        href={api.getBackupDownloadUrl(run.instanceId, run.id, "tar.br")}
                                        rel="noreferrer"
                                        download
                                      >
                                        {t("backups.history.downloadFormats.tarBr")}
                                      </a>
                                    </DropdownMenuItem>
                                    <DropdownMenuItem asChild>
                                      <a
                                        href={api.getBackupDownloadUrl(run.instanceId, run.id, "tar.xz")}
                                        rel="noreferrer"
                                        download
                                      >
                                        {t("backups.history.downloadFormats.tarXz")}
                                      </a>
                                    </DropdownMenuItem>
                                    <DropdownMenuItem asChild>
                                      <a
                                        href={api.getBackupDownloadUrl(run.instanceId, run.id, "tar")}
                                        rel="noreferrer"
                                        download
                                      >
                                        {t("backups.history.downloadFormats.tar")}
                                      </a>
                                    </DropdownMenuItem>
                                  </DropdownMenuContent>
                                </DropdownMenu>
                              </Tooltip>
                            ) : (
                              <Tooltip>
                                <TooltipTrigger asChild openOnTap>
                                  <span tabIndex={0} className="inline-flex rounded-md">
                                    <Button variant="ghost" size="icon" disabled aria-label={t("backups.history.actions.downloadUnavailable")}>
                                      <Download className="h-4 w-4" />
                                    </Button>
                                  </span>
                                </TooltipTrigger>
                                <TooltipContent>{unavailableReason}</TooltipContent>
                              </Tooltip>
                            )}
                            <Tooltip>
                              <TooltipTrigger asChild>
                                <Button
                                  variant="ghost"
                                  size="icon"
                                  disabled={busy}
                                  aria-label={t("backups.history.actions.deleteBackup")}
                                  onClick={() => setDeleteRunTarget(run)}
                                >
                                  <Trash className="h-4 w-4" />
                                </Button>
                              </TooltipTrigger>
                              <TooltipContent>{t("backups.history.actions.deleteBackup")}</TooltipContent>
                            </Tooltip>
                          </div>
                        </TableCell>
                      </TableRow>
                    )
                  })}
                </TableBody>
              </Table>
            ) : (
              <p className="text-sm text-muted-foreground">
                {canGoPrevious ? t("backups.history.noBackupsOnPage") : t("backups.history.noBackupsYet")}
              </p>
            )}
            {shouldShowPagination && (
              <div className="flex items-center justify-between pt-4">
                <p className={cn("text-sm text-muted-foreground", (runsLoading || runsStale) && "invisible")}>
                  {t("backups.history.paginationSummary", { page: backupsPage, count: visibleRuns.length })}
                </p>
                <div className="flex items-center gap-2">
                  <Button
                    variant="outline"
                    size="sm"
                    onClick={() => setBackupsPage(p => p - 1)}
                    disabled={!canGoPrevious || runsLoading || runsStale}
                  >
                    <ChevronLeft className="h-4 w-4 mr-1" />
                    {t("backups.history.previous")}
                  </Button>
                  <Button
                    variant="outline"
                    size="sm"
                    onClick={() => setBackupsPage(p => p + 1)}
                    disabled={!canGoNext || runsLoading || runsStale}
                  >
                    {t("backups.history.next")}
                    <ChevronRight className="h-4 w-4 ml-1" />
                  </Button>
                </div>
              </div>
            )}
          </CardContent>
        </Card>
      </div>

      <ConfirmDialog
        open={deleteAllOpen}
        onOpenChange={setDeleteAllOpen}
        title={t("backups.history.deleteAllTitle")}
        description={runsResponse?.total === undefined
          ? t("backups.history.deleteAllDescription")
          : t("backups.history.deleteAllDescriptionCount", { count: runsResponse.total })}
        cancelLabel={t("backups.history.cancel")}
        confirmLabel={t("backups.history.deleteAllConfirm")}
        onConfirm={handleDeleteAll}
      />

      <ConfirmDialog
        open={deleteRunTarget !== null}
        onOpenChange={(open) => {
          if (!open) setDeleteRunTarget(null)
        }}
        title={t("backups.history.deleteOneTitle")}
        description={t("backups.history.deleteOneDescription")}
        cancelLabel={t("backups.history.cancel")}
        confirmLabel={t("backups.history.deleteOneConfirm")}
        closeAtOnce
        onConfirm={() => {
          if (deleteRunTarget) void handleDelete(deleteRunTarget)
        }}
      />

      <ResponsiveDialog
        kind="quick"
        size="xl"
        bodyScroll="none"
        open={manifestOpen}
        onOpenChange={(open: boolean) => {
          setManifestOpen(open)
          if (!open) {
            setManifestRunId(undefined)
          }
        }}
        title={t("backups.manifest.title")}
        description={manifestRunId ? t("backups.manifest.runDescription", { id: manifestRunId }) : t("backups.manifest.emptyDescription")}
      >
        {manifestLoading ? (
          <div className="min-h-0 flex-1 space-y-4 overflow-y-auto" aria-busy="true">
            {manifestRun ? (
              <p className="text-sm font-medium">{t("backups.manifest.torrentsCount", { count: manifestRun.torrentCount })}</p>
            ) : null}
            <TablePlaceholder rows={8} columns={5} />
          </div>
        ) : manifest ? (
          <div className="flex min-h-0 flex-1 flex-col space-y-4">
            <div className="shrink-0 space-y-3 text-sm">
              <div className="flex flex-wrap gap-3 text-muted-foreground">
                <span className="font-medium text-foreground">{t("backups.manifest.torrentsCount", { count: manifest.torrentCount })}</span>
                {manifestCategoryEntries.length > 0 && (
                  <span>{t("backups.manifest.categoriesCount", { count: manifestCategoryEntries.length })}</span>
                )}
                {manifestTags.length > 0 && <span>{t("backups.manifest.tagsCount", { count: manifestTags.length })}</span>}
                <span>{t("backups.manifest.generated", { timestamp: formatDateSafe(manifest.generatedAt, formatDate) })}</span>
              </div>
              {manifestCategoryEntries.length > 0 && (
                <div>
                  <p className="font-medium text-foreground mb-2">{t("backups.manifest.categories")}</p>
                  <ExpandableBadges
                    variant="secondary"
                    limit={12}
                    items={manifestCategoryEntries.map(([name, snapshot]) => ({
                      key: name,
                      label: incognito.category(name),
                      tooltip: snapshot?.savePath ? incognito.savePath(snapshot.savePath) : undefined,
                    }))}
                  />
                </div>
              )}
              {manifestTags.length > 0 && (
                <div>
                  <p className="font-medium text-foreground mb-2">{t("backups.manifest.tags")}</p>
                  <ExpandableBadges variant="outline" limit={30} items={manifestTags.map(tag => ({ key: tag, label: incognito.tag(tag) }))} />
                </div>
              )}
            </div>
            <div className="flex w-full shrink-0 justify-end">
              <Input
                value={manifestSearch}
                onChange={event => setManifestSearch(event.target.value)}
                placeholder={t("backups.manifest.searchPlaceholder")}
                className="w-full sm:w-[18rem] md:w-[16rem]"
                aria-label={t("backups.manifest.searchAria")}
              />
            </div>
            <BackupManifestTable
              items={filteredManifestItems}
              instanceId={instanceId ?? 0}
              manifestRunId={manifestRunId}
              searchQuery={deferredManifestSearch}
            />
          </div>
        ) : (
          <p className="text-sm text-muted-foreground">{t("backups.manifest.unavailable")}</p>
        )}
      </ResponsiveDialog>
    </Page>
  )
}

const OPEN_PLAN_GROUP_LIMIT = 25
const RESTORE_LIST_VIRTUALIZE_THRESHOLD = 50
const RESTORE_ROW_GAP_PX = 4
const RESTORE_UPDATE_GAP_PX = 12
const VIRTUAL_INITIAL_RECT = { width: 800, height: 480 }

const observeNonZeroElementRect: typeof observeElementRect = (instance, cb) =>
  observeElementRect(instance, (rect) => {
    if (rect.height > 0 || rect.width > 0) {
      cb(rect)
    }
  })

const BackupManifestTable = memo(function BackupManifestTable({
  items,
  instanceId,
  manifestRunId,
  searchQuery,
}: {
  items: BackupManifestItem[]
  instanceId: number
  manifestRunId: number | undefined
  searchQuery: string
}) {
  const { t } = useTranslation("instances")
  const incognito = useIncognito()
  const [scrollElement, setScrollElement] = useState<HTMLElement | null>(null)
  const attachTableScrollElement = useCallback((node: HTMLTableElement | null) => {
    setScrollElement(node?.parentElement ?? null)
  }, [])

  const virtualizer = useVirtualizer({
    count: items.length,
    getScrollElement: () => scrollElement,
    estimateSize: () => 49,
    measureElement: (element) => element.getBoundingClientRect().height || 49,
    overscan: 10,
    initialRect: VIRTUAL_INITIAL_RECT,
    observeElementRect: observeNonZeroElementRect,
    getItemKey: useCallback((index: number) => items[index]?.hash ?? index, [items]),
  })

  const virtualItems = virtualizer.getVirtualItems()
  const paddingTop = virtualItems.length > 0 ? virtualItems[0].start : 0
  const paddingBottom = virtualItems.length > 0
    ? Math.max(0, virtualizer.getTotalSize() - virtualItems[virtualItems.length - 1].end)
    : 0

  return (
    <Table ref={attachTableScrollElement} stickyHeader containerClassName="flex-1 min-h-0 pr-1" className="min-w-[640px]">
      <TableHeader>
        <TableRow>
          <TableHead>{t("backups.manifest.table.name")}</TableHead>
          <TableHead>{t("backups.manifest.table.category")}</TableHead>
          <TableHead>{t("backups.manifest.table.tags")}</TableHead>
          <TableHead className="text-right">{t("backups.manifest.table.size")}</TableHead>
          <TableHead className="text-right">{t("backups.manifest.table.cachedTorrent")}</TableHead>
        </TableRow>
      </TableHeader>
      <TableBody>
        {items.length > 0 ? (
          <>
            {paddingTop > 0 && (
              <TableRow aria-hidden="true" className="border-0 hover:bg-transparent">
                <TableCell colSpan={5} className="p-0" style={{ height: `${paddingTop}px` }} />
              </TableRow>
            )}
            {virtualItems.map(virtualItem => {
              const item = items[virtualItem.index]
              return (
                <TableRow key={item.hash} data-index={virtualItem.index} ref={virtualizer.measureElement}>
                  <TableCell className="font-medium !max-w-md">
                    <TruncatedText className="block truncate">{incognito.torrentName({ hash: item.hash, name: item.name })}</TruncatedText>
                  </TableCell>
                  <TableCell>{item.category ? incognito.category(item.category) : "—"}</TableCell>
                  <TableCell className="max-w-sm">
                    {item.tags && item.tags.length > 0 ? <TruncatedText className="block truncate">{incognito.tags(item.tags.join(", "))}</TruncatedText> : "—"}
                  </TableCell>
                  <TableCell className="text-right">{formatBytes(item.sizeBytes)}</TableCell>
                  <TableCell className="text-right">
                    {item.torrentBlob && manifestRunId ? (
                      <Button variant="ghost" size="icon" asChild>
                        <a
                          href={api.getBackupTorrentDownloadUrl(instanceId, manifestRunId, item.hash)}
                          download
                          aria-label={t("backups.manifest.downloadTorrentAria", { name: incognito.torrentName({ hash: item.hash, name: item.name }) })}
                        >
                          <Download className="h-4 w-4" />
                        </a>
                      </Button>
                    ) : (
                      <span className="text-xs text-muted-foreground">—</span>
                    )}
                  </TableCell>
                </TableRow>
              )
            })}
            {paddingBottom > 0 && (
              <TableRow aria-hidden="true" className="border-0 hover:bg-transparent">
                <TableCell colSpan={5} className="p-0" style={{ height: `${paddingBottom}px` }} />
              </TableRow>
            )}
          </>
        ) : (
          <TableRow>
            <TableCell colSpan={5} className="py-6 text-center text-sm text-muted-foreground">
              {searchQuery ? t("backups.manifest.noResultsForSearch", { query: searchQuery }) : t("backups.manifest.noTorrentsFound")}
            </TableCell>
          </TableRow>
        )}
      </TableBody>
    </Table>
  )
})

const RestoreAddRow = memo(function RestoreAddRow({
  item,
  isExcluded,
  loading,
  onToggleExcluded,
  rowRef,
  dataIndex,
}: {
  item: RestorePlanTorrentSpec
  isExcluded: boolean
  loading: boolean
  onToggleExcluded: (hash: string) => void
  rowRef?: (el: HTMLElement | null) => void
  dataIndex?: number
}) {
  const { t } = useTranslation("instances")
  const hash = item.manifest.hash
  return (
    <li
      ref={rowRef}
      data-index={dataIndex}
      className={`flex flex-wrap items-center gap-2 rounded-md px-2 py-1 ${isExcluded ? "bg-muted/40 text-muted-foreground" : ""}`}
    >
      <div className="flex min-w-0 flex-1 flex-wrap items-center gap-2">
        <Badge variant="outline" className="text-10 uppercase">{t("backups.restore.add")}</Badge>
        <span className="font-medium truncate">
          {item.manifest.name || hash}
        </span>
        <code className="max-w-full truncate text-xs text-muted-foreground">{hash}</code>
        {item.manifest.category ? (
          <span className="text-xs text-muted-foreground">• {item.manifest.category}</span>
        ) : null}
        {isExcluded ? (
          <Badge variant="secondary" className="text-10 uppercase">{t("backups.restore.excludedBadge")}</Badge>
        ) : null}
      </div>
      <Button
        variant="ghost"
        size="sm"
        onClick={() => onToggleExcluded(hash)}
        disabled={loading}
        aria-label={t(isExcluded ? "backups.restore.includeAria" : "backups.restore.excludeAria", { name: item.manifest.name || hash })}
      >
        {isExcluded ? (
          <>
            <Undo2 className="mr-1 h-3 w-3" /> {t("backups.restore.include")}
          </>
        ) : (
          <>
            <CircleX className="mr-1 h-3 w-3" /> {t("backups.restore.exclude")}
          </>
        )}
      </Button>
    </li>
  )
})

function RestoreAddList({
  items,
  excludedHashes,
  loading,
  onToggleExcluded,
}: {
  items: RestorePlanTorrentSpec[]
  excludedHashes: ReadonlySet<string>
  loading: boolean
  onToggleExcluded: (hash: string) => void
}) {
  const scrollRef = useRef<HTMLDivElement>(null)
  const shouldVirtualize = items.length > RESTORE_LIST_VIRTUALIZE_THRESHOLD
  const virtualizer = useVirtualizer({
    count: shouldVirtualize ? items.length : 0,
    getScrollElement: () => scrollRef.current,
    estimateSize: () => 40,
    measureElement: (element) => element.getBoundingClientRect().height || 40,
    overscan: 10,
    gap: RESTORE_ROW_GAP_PX,
    initialRect: VIRTUAL_INITIAL_RECT,
    observeElementRect: observeNonZeroElementRect,
    getItemKey: useCallback((index: number) => items[index]?.manifest.hash ?? index, [items]),
  })

  if (!shouldVirtualize) {
    return (
      <ul className="space-y-1 text-sm">
        {items.map(item => (
          <RestoreAddRow
            key={`torrent-add-${item.manifest.hash}`}
            item={item}
            isExcluded={excludedHashes.has(item.manifest.hash)}
            loading={loading}
            onToggleExcluded={onToggleExcluded}
          />
        ))}
      </ul>
    )
  }

  const virtualItems = virtualizer.getVirtualItems()
  const paddingTop = virtualItems.length > 0 ? virtualItems[0].start : 0
  const paddingBottom = virtualItems.length > 0
    ? Math.max(0, virtualizer.getTotalSize() - virtualItems[virtualItems.length - 1].end)
    : 0

  return (
    <div ref={scrollRef} className="max-h-96 overflow-y-auto pr-1">
      <ul className="flex flex-col text-sm" style={{ paddingTop, paddingBottom, rowGap: RESTORE_ROW_GAP_PX }}>
        {virtualItems.map(virtualItem => {
          const item = items[virtualItem.index]
          return (
            <RestoreAddRow
              key={`torrent-add-${item.manifest.hash}`}
              item={item}
              isExcluded={excludedHashes.has(item.manifest.hash)}
              loading={loading}
              onToggleExcluded={onToggleExcluded}
              rowRef={virtualizer.measureElement}
              dataIndex={virtualItem.index}
            />
          )
        })}
      </ul>
    </div>
  )
}

const RestoreUpdateRow = memo(function RestoreUpdateRow({
  update,
  isExcluded,
  loading,
  onToggleExcluded,
}: {
  update: RestorePlanTorrentUpdate
  isExcluded: boolean
  loading: boolean
  onToggleExcluded: (hash: string) => void
}) {
  const { t } = useTranslation("instances")
  return (
    <div
      className={`rounded-md border p-3 space-y-2 ${isExcluded ? "border-dashed bg-muted/40" : ""}`}
    >
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex flex-col">
          <div className="flex items-center gap-2">
            <span className="text-sm font-medium">{update.desired.name || update.current.name || update.hash}</span>
            {isExcluded ? (
              <Badge variant="secondary" className="text-10 uppercase">{t("backups.restore.excludedBadge")}</Badge>
            ) : null}
          </div>
          <span className="text-xs text-muted-foreground">
            {t("backups.restore.currentCategory", { category: update.current.category || "—" })}
          </span>
        </div>
        <div className="flex items-center gap-2">
          <code className="text-xs text-muted-foreground">{update.hash}</code>
          <Button
            variant="ghost"
            size="sm"
            onClick={() => onToggleExcluded(update.hash)}
            disabled={loading}
            aria-label={t(isExcluded ? "backups.restore.includeAria" : "backups.restore.excludeAria", { name: update.desired.name || update.current.name || update.hash })}
          >
            {isExcluded ? (
              <>
                <Undo2 className="mr-1 h-3 w-3" /> {t("backups.restore.include")}
              </>
            ) : (
              <>
                <CircleX className="mr-1 h-3 w-3" /> {t("backups.restore.exclude")}
              </>
            )}
          </Button>
        </div>
      </div>
      <div className="space-y-1">
        {update.changes.map(change => (
          <div key={`${update.hash}-${change.field}`} className="flex flex-wrap items-center gap-2 text-sm">
            <Badge
              variant={change.supported ? "secondary" : "outline"}
              className="text-10 uppercase"
            >
              {change.supported ? t("backups.restore.auto") : t("backups.restore.manual")}
            </Badge>
            <span className="font-medium capitalize">{humanizeChangeField(change.field)}</span>
            <span className="text-xs text-muted-foreground">
              {formatChangeValue(change.current)} → {formatChangeValue(change.desired)}
            </span>
            {change.message ? (
              <span className="text-xs text-muted-foreground">{change.message}</span>
            ) : null}
          </div>
        ))}
      </div>
    </div>
  )
})

function RestoreUpdateList({
  items,
  excludedHashes,
  loading,
  onToggleExcluded,
}: {
  items: RestorePlanTorrentUpdate[]
  excludedHashes: ReadonlySet<string>
  loading: boolean
  onToggleExcluded: (hash: string) => void
}) {
  const scrollRef = useRef<HTMLDivElement>(null)
  const shouldVirtualize = items.length > RESTORE_LIST_VIRTUALIZE_THRESHOLD
  const virtualizer = useVirtualizer({
    count: shouldVirtualize ? items.length : 0,
    getScrollElement: () => scrollRef.current,
    estimateSize: () => 96,
    measureElement: (element) => element.getBoundingClientRect().height || 96,
    overscan: 8,
    gap: RESTORE_UPDATE_GAP_PX,
    initialRect: VIRTUAL_INITIAL_RECT,
    observeElementRect: observeNonZeroElementRect,
    getItemKey: useCallback((index: number) => items[index]?.hash ?? index, [items]),
  })

  if (!shouldVirtualize) {
    return (
      <div className="space-y-3">
        {items.map(update => (
          <RestoreUpdateRow
            key={`torrent-update-${update.hash}`}
            update={update}
            isExcluded={excludedHashes.has(update.hash)}
            loading={loading}
            onToggleExcluded={onToggleExcluded}
          />
        ))}
      </div>
    )
  }

  const virtualItems = virtualizer.getVirtualItems()
  const paddingTop = virtualItems.length > 0 ? virtualItems[0].start : 0
  const paddingBottom = virtualItems.length > 0
    ? Math.max(0, virtualizer.getTotalSize() - virtualItems[virtualItems.length - 1].end)
    : 0

  return (
    <div ref={scrollRef} className="max-h-96 overflow-y-auto pr-1">
      <div className="flex flex-col" style={{ paddingTop, paddingBottom, rowGap: RESTORE_UPDATE_GAP_PX }}>
        {virtualItems.map(virtualItem => {
          const update = items[virtualItem.index]
          return (
            <div key={`torrent-update-${update.hash}`} data-index={virtualItem.index} ref={virtualizer.measureElement}>
              <RestoreUpdateRow
                update={update}
                isExcluded={excludedHashes.has(update.hash)}
                loading={loading}
                onToggleExcluded={onToggleExcluded}
              />
            </div>
          )
        })}
      </div>
    </div>
  )
}

const RestoreDeleteRow = memo(function RestoreDeleteRow({
  hash,
  isExcluded,
  loading,
  onToggleExcluded,
  rowRef,
  dataIndex,
}: {
  hash: string
  isExcluded: boolean
  loading: boolean
  onToggleExcluded: (hash: string) => void
  rowRef?: (el: HTMLElement | null) => void
  dataIndex?: number
}) {
  const { t } = useTranslation("instances")
  return (
    <li
      ref={rowRef}
      data-index={dataIndex}
      className={`flex flex-wrap items-center gap-2 rounded-md px-2 py-1 ${isExcluded ? "bg-muted/40 text-muted-foreground" : ""}`}
    >
      <Badge variant="destructive" className="text-10 uppercase">{t("backups.restore.delete")}</Badge>
      <code className="text-xs text-muted-foreground">{hash}</code>
      {isExcluded ? (
        <Badge variant="secondary" className="text-10 uppercase">{t("backups.restore.excludedBadge")}</Badge>
      ) : null}
      <Button
        variant="ghost"
        size="sm"
        onClick={() => onToggleExcluded(hash)}
        disabled={loading}
        aria-label={t(isExcluded ? "backups.restore.includeAria" : "backups.restore.excludeAria", { name: hash })}
      >
        {isExcluded ? (
          <>
            <Undo2 className="mr-1 h-3 w-3" /> {t("backups.restore.include")}
          </>
        ) : (
          <>
            <CircleX className="mr-1 h-3 w-3" /> {t("backups.restore.exclude")}
          </>
        )}
      </Button>
    </li>
  )
})

function RestoreDeleteList({
  hashes,
  excludedHashes,
  loading,
  onToggleExcluded,
}: {
  hashes: string[]
  excludedHashes: ReadonlySet<string>
  loading: boolean
  onToggleExcluded: (hash: string) => void
}) {
  const scrollRef = useRef<HTMLDivElement>(null)
  const shouldVirtualize = hashes.length > RESTORE_LIST_VIRTUALIZE_THRESHOLD
  const virtualizer = useVirtualizer({
    count: shouldVirtualize ? hashes.length : 0,
    getScrollElement: () => scrollRef.current,
    estimateSize: () => 40,
    measureElement: (element) => element.getBoundingClientRect().height || 40,
    overscan: 10,
    gap: RESTORE_ROW_GAP_PX,
    initialRect: VIRTUAL_INITIAL_RECT,
    observeElementRect: observeNonZeroElementRect,
    getItemKey: useCallback((index: number) => hashes[index] ?? index, [hashes]),
  })

  if (!shouldVirtualize) {
    return (
      <ul className="space-y-1 text-sm">
        {hashes.map(hash => (
          <RestoreDeleteRow
            key={`torrent-delete-${hash}`}
            hash={hash}
            isExcluded={excludedHashes.has(hash)}
            loading={loading}
            onToggleExcluded={onToggleExcluded}
          />
        ))}
      </ul>
    )
  }

  const virtualItems = virtualizer.getVirtualItems()
  const paddingTop = virtualItems.length > 0 ? virtualItems[0].start : 0
  const paddingBottom = virtualItems.length > 0
    ? Math.max(0, virtualizer.getTotalSize() - virtualItems[virtualItems.length - 1].end)
    : 0

  return (
    <div ref={scrollRef} className="max-h-96 overflow-y-auto pr-1">
      <ul className="flex flex-col text-sm" style={{ paddingTop, paddingBottom, rowGap: RESTORE_ROW_GAP_PX }}>
        {virtualItems.map(virtualItem => {
          const hash = hashes[virtualItem.index]
          return (
            <RestoreDeleteRow
              key={`torrent-delete-${hash}`}
              hash={hash}
              isExcluded={excludedHashes.has(hash)}
              loading={loading}
              onToggleExcluded={onToggleExcluded}
              rowRef={virtualizer.measureElement}
              dataIndex={virtualItem.index}
            />
          )
        })}
      </ul>
    </div>
  )
}

function buildLastSuccessMap(runs: BackupRun[]): Partial<Record<BackupRunKind, Date>> {
  const map: Partial<Record<BackupRunKind, Date>> = {}

  for (const run of runs) {
    if (run.status !== "success") continue
    if (map[run.kind]) continue
    const timestamp = parseDate(run.completedAt ?? run.requestedAt)
    if (timestamp) {
      map[run.kind] = timestamp
    }
  }

  return map
}

function addIntervalMs(date: Date, interval: number): Date {
  return new Date(date.getTime() + interval)
}

function addOneMonth(date: Date): Date {
  const next = new Date(date.getTime())
  next.setUTCMonth(next.getUTCMonth() + 1)
  return next
}

function parseDate(value?: string | null): Date | undefined {
  if (!value) return undefined
  const parsed = new Date(value)
  if (Number.isNaN(parsed.getTime())) {
    return undefined
  }
  return parsed
}

function formatDateSafe(value: string | null | undefined, formatter: (date: Date) => string): string {
  if (!value) return "—"
  const parsed = new Date(value)
  if (Number.isNaN(parsed.getTime())) return "—"
  return formatter(parsed)
}
