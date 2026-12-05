/*
 * Copyright (c) 2025-2026, s0up and the autobrr contributors.
 * SPDX-License-Identifier: GPL-2.0-or-later
 */

import { useCallback, useEffect, useMemo, useState } from "react"
import { Trans, useTranslation } from "react-i18next"
import { toast } from "sonner"
import { formatCount, formatDecimal } from "@/lib/utils"
import {
  AlertTriangle,
  CheckCircle2,
  ChevronDown,
  ChevronRight,
  FolderSearch,
  Info,
  Loader2,
  Plus,
  RefreshCw,
  RotateCcw,
  Settings2,
  XCircle
} from "lucide-react"

import {
  AlertDialog,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle
} from "@/components/ui/alert-dialog"
import { Button } from "@/components/ui/button"
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle
} from "@/components/ui/card"
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle
} from "@/components/ui/dialog"
import { FieldHelp } from "@/components/ui/field-help"
import { Input } from "@/components/ui/input"
import { Label } from "@/components/ui/label"
import { MultiSelect } from "@/components/ui/multi-select"
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue
} from "@/components/ui/select"
import { Switch } from "@/components/ui/switch"
import { Checkbox } from "@/components/ui/checkbox"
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
import { Disclosure } from "@/components/cross-seed/Disclosure"
import { DirectoryCard } from "@/components/cross-seed/DirScanDirectoryCard"
import { DirectoryStatusBadge, RunFilesBadge } from "@/components/cross-seed/DirScanRunStatus"
import { ConfirmDialog } from "@/components/kit/ConfirmDialog"
import { EmptyTile } from "@/components/kit/EmptyTile"
import { ListPlaceholder, TablePlaceholder } from "@/components/kit/Placeholder"
import { Section } from "@/components/kit/Section"
import { useDateTimeFormatters } from "@/hooks/useDateTimeFormatters"
import { useInstanceMetadata } from "@/hooks/useInstanceMetadata"
import i18n from "@/i18n"
import { formatDurationParts, formatRelativeTime } from "@/lib/dateTimeUtils"
import { api } from "@/lib/api"
import { buildCategorySelectOptions, buildTagSelectOptions } from "@/lib/category-utils"
import { useIncognito, type IncognitoView } from "@/lib/incognito"
import {
  isRunActive,
  useCreateDirScanDirectory,
  useDeleteDirScanDirectory,
  useDirScanDirectories,
  useDirScanRunInjections,
  useDirScanRuns,
  useDirScanSettings,
  useRequeueDirScanNoMatch,
  useResetDirScanFiles,
  useUpdateDirScanDirectory,
  useUpdateDirScanSettings
} from "@/hooks/useDirScan"
import type {
  DirScanDirectory,
  DirScanDirectoryCreate,
  DirScanMatchMode,
  DirScanRun,
  DirScanRunInjection,
  Instance
} from "@/types"
import { useQueries } from "@tanstack/react-query"

interface DirScanTabProps {
  instances: Instance[]
}

function formatRelativeTimeStr(date: string | Date): string {
  return formatRelativeTime(typeof date === "string" ? new Date(date) : date)
}

export function DirScanTab({ instances }: DirScanTabProps) {
  const { t } = useTranslation("crossseed")
  const incognito = useIncognito()
  const { formatISOTimestamp } = useDateTimeFormatters()
  const [selectedDirectoryId, setSelectedDirectoryId] = useState<number | null>(null)
  const [showSettingsDialog, setShowSettingsDialog] = useState(false)
  const [showDirectoryDialog, setShowDirectoryDialog] = useState(false)
  const [editingDirectory, setEditingDirectory] = useState<DirScanDirectory | null>(null)
  const [deleteTarget, setDeleteTarget] = useState<DirScanDirectory | null>(null)

  const settingsQuery = useDirScanSettings()
  const directoriesQuery = useDirScanDirectories()
  const settings = settingsQuery.data
  const directories = directoriesQuery.data ?? []
  const updateSettings = useUpdateDirScanSettings()
  const deleteDirectory = useDeleteDirScanDirectory()
  const selectedDirectory = directories.find((directory) => directory.id === selectedDirectoryId)

  const scanTargets = useMemo(
    () => instances.filter((i) => i.capabilities.read),
    [instances]
  )

  const handleToggleEnabled = useCallback(
    (enabled: boolean) => {
      if (updateSettings.isPending) return
      updateSettings.mutate(
        { enabled },
        {
          onError: (error) => {
            toast.error(t("dirScan.toast.failedToUpdateSettings", { error: incognito.reason(error.message) }))
          },
        }
      )
    },
    [t, incognito, updateSettings]
  )

  const handleAddDirectory = useCallback(() => {
    setEditingDirectory(null)
    setShowDirectoryDialog(true)
  }, [])

  const handleEditDirectory = useCallback((directory: DirScanDirectory) => {
    setEditingDirectory(directory)
    setShowDirectoryDialog(true)
  }, [])

  const handleDelete = (directory: DirScanDirectory) => {
    if (selectedDirectoryId === directory.id) setSelectedDirectoryId(null)
    deleteDirectory.mutate(directory.id, {
      onError: (error) => {
        toast.error(t("dirScan.toast.directoryDeleteFailed", { error: incognito.reason(error.message) }))
      },
    })
  }

  if (!settings || directoriesQuery.isLoading || directoriesQuery.isLoadingError) {
    return <Section title={t("dirScan.title")} queries={[settingsQuery, directoriesQuery]} />
  }

  return (
    <div className="space-y-6">
      <Card>
        <CardHeader>
          <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
            <div className="space-y-1.5">
              <CardTitle className="flex items-center gap-2">
                <FolderSearch className="size-5" />
                {t("dirScan.title")}
              </CardTitle>
              <CardDescription>
                {t("dirScan.description")}
              </CardDescription>
            </div>
            <div className="flex items-center justify-between gap-4 sm:justify-end">
              <Button
                variant="outline"
                size="sm"
                onClick={() => setShowSettingsDialog(true)}
              >
                <Settings2 className="size-4 mr-2" />
                {t("dirScan.scannerSettings")}
              </Button>
              <Label htmlFor="dir-scan-enabled" className="flex items-center gap-2">
                {settings.enabled ? t("dirScan.enabled") : t("dirScan.disabled")}
                <Switch
                  id="dir-scan-enabled"
                  checked={settings.enabled}
                  onCheckedChange={handleToggleEnabled}
                />
              </Label>
            </div>
          </div>
        </CardHeader>
      </Card>

      {scanTargets.length === 0 && (
        <Card className="border-warning/50 bg-warning/5">
          <CardContent className="flex items-center gap-3 py-4">
            <AlertTriangle className="size-5 text-warning" />
            <p className="text-sm text-muted-foreground">
              {t("dirScan.noLocalAccessWarning")}
            </p>
          </CardContent>
        </Card>
      )}

      <Card>
        <CardHeader className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
          <div className="space-y-1.5">
            <CardTitle>{t("dirScan.scanDirectories")}</CardTitle>
            <CardDescription>
              {t("dirScan.scanDirectoriesDescription")}
            </CardDescription>
          </div>
          <Button
            onClick={handleAddDirectory}
            disabled={scanTargets.length === 0}
          >
            <Plus className="size-4 mr-2" />
            {t("dirScan.addDirectory")}
          </Button>
        </CardHeader>
        <CardContent>
          {directories.length === 0 ? (
            <EmptyTile
              title={t("dirScan.noDirectories")}
              description={t("dirScan.addDirectoryToStart")}
              onAdd={scanTargets.length > 0 ? handleAddDirectory : undefined}
            />
          ) : (
            <div className="space-y-4">
              {directories.map((directory) => (
                <DirectoryCard
                  key={directory.id}
                  directory={directory}
                  instances={instances}
                  onEdit={handleEditDirectory}
                  onDelete={setDeleteTarget}
                  onSelect={setSelectedDirectoryId}
                  isSelected={selectedDirectoryId === directory.id}
                  formatRelativeTime={formatRelativeTimeStr}
                />
              ))}
            </div>
          )}
        </CardContent>
      </Card>

      {selectedDirectory && (
        <DirectoryDetails
          directoryId={selectedDirectory.id}
          path={incognito.savePath(selectedDirectory.path)}
          formatDateTime={formatISOTimestamp}
          formatRelativeTime={formatRelativeTimeStr}
        />
      )}

      <SettingsDialog
        open={showSettingsDialog}
        onOpenChange={setShowSettingsDialog}
        settings={settings}
        instances={scanTargets}
      />

      <DirectoryDialog
        open={showDirectoryDialog}
        onOpenChange={setShowDirectoryDialog}
        directory={editingDirectory}
        instances={scanTargets}
      />

      <ConfirmDialog
        open={deleteTarget !== null}
        onOpenChange={(open) => !open && setDeleteTarget(null)}
        title={t("dirScan.deleteDialog.titleFor", { path: deleteTarget ? incognito.savePath(deleteTarget.path) : "" })}
        description={t("dirScan.deleteDialog.description")}
        confirmLabel={t("dirScan.deleteDialog.deleteDirectory")}
        onConfirm={() => {
          if (deleteTarget) handleDelete(deleteTarget)
        }}
      />
    </div>
  )
}

interface DirectoryDetailsProps {
  directoryId: number
  path: string
  formatDateTime: (date: string) => string
  formatRelativeTime: (date: string | Date) => string
}

function formatTrackerName(injection: DirScanRunInjection, incognito: IncognitoView): string {
  const tracker = injection.trackerDisplayName || injection.indexerName || injection.trackerDomain
  return tracker ? incognito.tracker(tracker) : i18n.t("dirScan.unknown", { ns: "crossseed" })
}

function InjectionStatusBadge({ injection }: { injection: DirScanRunInjection }) {
  const { t } = useTranslation("crossseed")
  const isFailed = injection.status === "failed"
  return (
    <span className={`inline-flex items-center gap-1 text-xs ${isFailed ? "text-destructive" : "text-success"}`}>
      {isFailed ? <XCircle className="size-3" /> : <CheckCircle2 className="size-3" />}
      <span>{isFailed ? t("dirScan.statusLabels.failed") : t("dirScan.statusLabels.added")}</span>
    </span>
  )
}

function RunRow({
  directoryId,
  run,
  expanded,
  onToggle,
  formatDateTime,
  formatRelativeTime,
}: {
  directoryId: number
  run: DirScanRun
  expanded: boolean
  onToggle: () => void
  formatDateTime: (date: string) => string
  formatRelativeTime: (date: string | Date) => string
}) {
  const { t } = useTranslation("crossseed")
  const incognito = useIncognito()
  const { data: injections = [], isLoading } = useDirScanRunInjections(directoryId, run.id, {
    enabled: expanded,
    active: expanded && isRunActive(run),
    limit: 50,
  })

  return (
    <>
      <TableRow>
        <TableCell>
          <div className="flex items-center gap-2">
            <Tooltip>
              <TooltipTrigger asChild>
                <Button
                  variant="ghost"
                  size="icon"
                  className="h-7 w-7"
                  onClick={onToggle}
                  aria-expanded={expanded}
                  aria-label={t(expanded ? "dirScan.hideInjections" : "dirScan.showInjections")}
                >
                  {expanded ? <ChevronDown className="size-4" /> : <ChevronRight className="size-4" />}
                </Button>
              </TooltipTrigger>
              <TooltipContent>{t(expanded ? "dirScan.hideInjections" : "dirScan.showInjections")}</TooltipContent>
            </Tooltip>
            <Tooltip>
              <TooltipTrigger className="cursor-default">
                {formatRelativeTime(run.startedAt)}
              </TooltipTrigger>
              <TooltipContent>{formatDateTime(run.startedAt)}</TooltipContent>
            </Tooltip>
          </div>
        </TableCell>
        <TableCell>
          <div className="flex items-center gap-2">
            <DirectoryStatusBadge run={run} />
            {run.status === "failed" && run.errorMessage && (
              <Tooltip>
                <TooltipTrigger className="cursor-default" aria-label={t("dirScan.showError")}>
                  <Info className="size-3.5 text-muted-foreground" />
                </TooltipTrigger>
                <TooltipContent className="max-w-lg whitespace-pre-wrap">
                  {incognito.reason(run.errorMessage)}
                </TooltipContent>
              </Tooltip>
            )}
          </div>
        </TableCell>
        <TableCell>
          <RunFilesBadge run={run} />
        </TableCell>
        <TableCell>{run.matchesFound}</TableCell>
        <TableCell>{run.torrentsAdded}</TableCell>
        <TableCell>
          {(() => {
            if (!run.completedAt) return "-"
            const start = new Date(run.startedAt).getTime()
            const end = new Date(run.completedAt).getTime()
            if (Number.isFinite(start) && Number.isFinite(end) && end >= start) {
              return formatDuration(end - start)
            }
            return "-"
          })()}
        </TableCell>
      </TableRow>

      {expanded && (
        <TableRow>
          <TableCell colSpan={6} className="bg-muted/20 py-3">
            {isLoading ? (
              <ListPlaceholder rows={2} />
            ) : injections.length === 0 ? (
              <p className="text-sm text-muted-foreground text-center py-2">
                {t("dirScan.noTorrentsAddedOrFailed")}
              </p>
            ) : (
              <div className="space-y-2">
                <div className="text-sm font-medium">{t("dirScan.addedOrFailed")}</div>
                <Table>
                  <TableHeader>
                    <TableRow>
                      <TableHead>{t("dirScan.table.statusHead")}</TableHead>
                      <TableHead>{t("dirScan.table.release")}</TableHead>
                      <TableHead>{t("dirScan.table.tracker")}</TableHead>
                      <TableHead>{t("dirScan.table.type")}</TableHead>
                      <TableHead>{t("dirScan.table.mode")}</TableHead>
                      <TableHead>{t("dirScan.table.time")}</TableHead>
                    </TableRow>
                  </TableHeader>
                  <TableBody>
                    {injections.map((inj) => (
                      <TableRow key={inj.id}>
                        <TableCell>
                          <InjectionStatusBadge injection={inj} />
                        </TableCell>
                        <TableCell className="max-w-[520px]">
                          <TruncatedText className="block">
                            {incognito.torrentName({ hash: inj.infoHash, name: inj.torrentName })}
                          </TruncatedText>
                          <div className="text-xs text-muted-foreground">
                            <span className="font-mono">{incognito.hash(inj.infoHash).slice(0, 8)}</span>
                          </div>
                          {inj.status === "failed" && inj.errorMessage && (
                            <details className="mt-1">
                              <summary className="text-xs text-muted-foreground cursor-pointer">
                                {t("dirScan.showError")}
                              </summary>
                              <pre className="mt-1 whitespace-pre-wrap text-xs text-muted-foreground">
                                {incognito.reason(inj.errorMessage)}
                              </pre>
                            </details>
                          )}
                        </TableCell>
                        <TableCell>{formatTrackerName(inj, incognito)}</TableCell>
                        <TableCell>{t(`common:contentTypeLabels.${inj.contentType}`, inj.contentType)}</TableCell>
                        <TableCell>{inj.linkMode ? t(`dirScan.linkModeLabels.${inj.linkMode}`, inj.linkMode) : "-"}</TableCell>
                        <TableCell>
                          <Tooltip>
                            <TooltipTrigger className="cursor-default">
                              {formatRelativeTime(inj.createdAt)}
                            </TooltipTrigger>
                            <TooltipContent>{formatDateTime(inj.createdAt)}</TooltipContent>
                          </Tooltip>
                        </TableCell>
                      </TableRow>
                    ))}
                  </TableBody>
                </Table>
              </div>
            )}
          </TableCell>
        </TableRow>
      )}
    </>
  )
}

function DirectoryDetails({ directoryId, path, formatDateTime, formatRelativeTime }: DirectoryDetailsProps) {
  const { t } = useTranslation("crossseed")
  const incognito = useIncognito()
  const { data: runs = [], isLoading } = useDirScanRuns(directoryId, { limit: 10 })
  const resetFiles = useResetDirScanFiles(directoryId)
  const requeueNoMatch = useRequeueDirScanNoMatch(directoryId)
  const [expandedRunId, setExpandedRunId] = useState<number | null>(null)
  const [showResetDialog, setShowResetDialog] = useState(false)

  const handleReset = useCallback(() => {
    resetFiles.mutate(undefined, {
      onSuccess: () => {
        toast.success(t("dirScan.resetFilesSuccess"))
        setShowResetDialog(false)
      },
      onError: (error) => {
        toast.error(t("dirScan.toast.resetFailed", { error: incognito.reason(error.message) }))
      },
    })
  }, [t, incognito, resetFiles])

  const handleRequeueNoMatch = useCallback(() => {
    requeueNoMatch.mutate(undefined, {
      onSuccess: (response) => {
        toast.success(t("dirScan.requeueNoMatchSuccess", { count: response.requeued }))
      },
      onError: (error) => {
        toast.error(t("dirScan.toast.requeueFailed", { error: incognito.reason(error.message) }))
      },
    })
  }, [t, incognito, requeueNoMatch])

  return (
    <Card>
      <CardHeader className="flex flex-col gap-3 sm:flex-row sm:items-start sm:justify-between">
        <div className="space-y-1.5">
          <CardTitle className="[overflow-wrap:anywhere]">{t("dirScan.recentScanRunsFor", { path })}</CardTitle>
          <CardDescription>{t("dirScan.recentScanRunsDescription")}</CardDescription>
        </div>
        <div className="flex flex-wrap gap-2">
          <Tooltip>
            <TooltipTrigger asChild>
              <Button
                variant="outline"
                size="sm"
                onClick={handleRequeueNoMatch}
                disabled={requeueNoMatch.isPending}
              >
                {requeueNoMatch.isPending ? (
                  <Loader2 className="size-4 mr-2 animate-spin" />
                ) : (
                  <RefreshCw className="size-4 mr-2" />
                )}
                {t("dirScan.requeueNoMatch")}
              </Button>
            </TooltipTrigger>
            <TooltipContent className="max-w-xs">
              {t("dirScan.requeueNoMatchTooltip")}
            </TooltipContent>
          </Tooltip>
          <Button
            variant="outline"
            size="sm"
            onClick={() => setShowResetDialog(true)}
            disabled={resetFiles.isPending}
          >
            {resetFiles.isPending ? (
              <Loader2 className="size-4 mr-2 animate-spin" />
            ) : (
              <RotateCcw className="size-4 mr-2" />
            )}
            {t("dirScan.resetScanProgress")}
          </Button>
        </div>
      </CardHeader>
      <CardContent>
        {isLoading ? (
          <TablePlaceholder rows={3} columns={6} />
        ) : runs.length === 0 ? (
          <p className="text-sm text-muted-foreground text-center py-4">
            {t("dirScan.noScanRunsYet")}
          </p>
        ) : (
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead>{t("dirScan.table.started")}</TableHead>
                <TableHead>{t("dirScan.table.status")}</TableHead>
                <TableHead>{t("dirScan.table.files")}</TableHead>
                <TableHead>{t("dirScan.table.matchesHead")}</TableHead>
                <TableHead>{t("dirScan.table.addedHead")}</TableHead>
                <TableHead>{t("dirScan.table.duration")}</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {runs.map((run) => (
                <RunRow
                  key={run.id}
                  directoryId={directoryId}
                  run={run}
                  expanded={expandedRunId === run.id}
                  onToggle={() => setExpandedRunId(expandedRunId === run.id ? null : run.id)}
                  formatDateTime={formatDateTime}
                  formatRelativeTime={formatRelativeTime}
                />
              ))}
            </TableBody>
          </Table>
        )}
      </CardContent>

      <AlertDialog
        open={showResetDialog}
        onOpenChange={(open) => {
          if (resetFiles.isPending) return
          setShowResetDialog(open)
        }}
      >
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>{t("dirScan.resetScanProgressTitle")}</AlertDialogTitle>
            <AlertDialogDescription>
              {t("dirScan.resetScanProgressDescription")}
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel disabled={resetFiles.isPending}>{t("dirScan.deleteDialog.cancel")}</AlertDialogCancel>
            <Button
              variant="destructive"
              onClick={handleReset}
              disabled={resetFiles.isPending}
            >
              {resetFiles.isPending && <Loader2 className="size-4 mr-2 animate-spin" />}
              {t("dirScan.resetFilesButton")}
            </Button>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </Card>
  )
}

interface SettingsDialogProps {
  open: boolean
  onOpenChange: (open: boolean) => void
  settings: ReturnType<typeof useDirScanSettings>["data"]
  instances: Instance[]
}

const ageFilterPresets = [1, 3, 7, 14, 30, 60, 90]

function buildSettingsFormState(settings: SettingsDialogProps["settings"]) {
  return {
    matchMode: (settings?.matchMode ?? "strict") as DirScanMatchMode,
    sizeTolerancePercent: settings?.sizeTolerancePercent ?? 2,
    minPieceRatio: settings?.minPieceRatio ?? 98,
    maxSearcheesPerRun: settings?.maxSearcheesPerRun ?? 0,
    maxSearcheeAgeDays: settings?.maxSearcheeAgeDays ?? 0,
    allowPartial: settings?.allowPartial ?? false,
    downloadMissingFiles: settings?.downloadMissingFiles ?? true,
    skipPieceBoundarySafetyCheck: settings?.skipPieceBoundarySafetyCheck ?? true,
    startPaused: settings?.startPaused ?? false,
    category: settings?.category ?? "",
    tags: settings?.tags ?? [],
  }
}

function SettingsDialog({ open, onOpenChange, settings, instances }: SettingsDialogProps) {
  const { t } = useTranslation("crossseed")
  const incognito = useIncognito()
  const { formatDate } = useDateTimeFormatters()
  const updateSettings = useUpdateDirScanSettings()
  const [form, setForm] = useState(() => buildSettingsFormState(settings))
  const [wasOpen, setWasOpen] = useState(open)

  if (open !== wasOpen) {
    setWasOpen(open)
    if (open) setForm(buildSettingsFormState(settings))
  }

  const instanceIds = useMemo(
    () => Array.from(new Set(instances.map((i) => i.id).filter((id) => id > 0))),
    [instances]
  )

  const metadataQueries = useQueries({
    queries: instanceIds.map((instanceId) => ({
      queryKey: ["dir-scan-instance-metadata", instanceId],
      queryFn: async () => {
        const [categories, tags] = await Promise.all([
          api.getCategories(instanceId),
          api.getTags(instanceId),
        ])
        return { categories, tags }
      },
      staleTime: 60_000,
      gcTime: 1_800_000,
      refetchInterval: 30_000,
      refetchIntervalInBackground: false,
      placeholderData: (previousData: unknown) => previousData,
      enabled: open,
    })),
  })

  const aggregatedMetadata = useMemo(() => {
    const categories: Record<string, { name: string; savePath: string }> = {}
    const tags = new Set<string>()

    for (const q of metadataQueries) {
      const data = q.data as undefined | { categories: Record<string, { name: string; savePath: string }>; tags: string[] }
      if (!data) continue
      for (const [name, cat] of Object.entries(data.categories ?? {})) {
        categories[name] = cat
      }
      for (const tag of data.tags ?? []) {
        tags.add(tag)
      }
    }

    return { categories, tags: Array.from(tags) }
  }, [metadataQueries])

  const categorySelectOptions = useMemo(() => {
    const selected = form.category ? [form.category] : []
    return buildCategorySelectOptions(aggregatedMetadata.categories, selected)
  }, [aggregatedMetadata.categories, form.category])

  const tagSelectOptions = useMemo(
    () => buildTagSelectOptions(aggregatedMetadata.tags, form.tags),
    [aggregatedMetadata.tags, form.tags]
  )

  const defaultCategoryPlaceholder = useMemo(() => {
    if (instanceIds.length === 0) {
      return t("dirScan.settingsDialog.noLocalInstances")
    }
    if (categorySelectOptions.length === 0) {
      return t("dirScan.settingsDialog.typeToAddCategory")
    }
    return t("dirScan.settingsDialog.noCategory")
  }, [t, instanceIds.length, categorySelectOptions.length])

  const tagPlaceholder = useMemo(() => {
    if (instanceIds.length === 0) {
      return t("dirScan.settingsDialog.noLocalInstances")
    }
    if (tagSelectOptions.length === 0) {
      return t("dirScan.settingsDialog.typeToAddTags")
    }
    return t("dirScan.settingsDialog.noTags")
  }, [t, instanceIds.length, tagSelectOptions.length])

  const ageFilterEnabled = form.maxSearcheeAgeDays > 0
  const ageFilterCutoffPreview = useMemo(() => {
    if (!ageFilterEnabled) {
      return ""
    }
    const days = Math.max(1, form.maxSearcheeAgeDays)
    const cutoff = new Date(Date.now() - days * 24 * 60 * 60 * 1000)
    return formatDate(cutoff)
  }, [ageFilterEnabled, form.maxSearcheeAgeDays, formatDate])

  const handleSave = useCallback(() => {
    updateSettings.mutate(form, {
      onSuccess: () => {
        toast.success(t("dirScan.toast.settingsSaved"))
      },
      onError: (error) => {
        toast.error(t("dirScan.toast.settingsSaveFailed", { error: incognito.reason(error.message) }))
      },
    })
    onOpenChange(false)
  }, [t, incognito, form, updateSettings, onOpenChange])

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent
        className="max-w-lg max-h-[90dvh] flex flex-col"
        onOpenAutoFocus={(event) => {
          event.preventDefault()
          const content = event.currentTarget as HTMLElement
          content.focus()
        }}
      >
        <DialogHeader className="flex-shrink-0">
          <DialogTitle>{t("dirScan.settingsDialog.title")}</DialogTitle>
          <DialogDescription>
            {t("dirScan.settingsDialog.description")}
          </DialogDescription>
        </DialogHeader>

        <div className="space-y-4 flex-1 overflow-y-auto min-h-0">
          <div className="space-y-2">
            <Label htmlFor="match-mode" className="flex items-center gap-1">
              {t("dirScan.settingsDialog.matchModeLabel")}
              <FieldHelp>{t("dirScan.settingsDialog.matchModeHelp")}</FieldHelp>
            </Label>
            <Select
              value={form.matchMode}
              onValueChange={(value: DirScanMatchMode) =>
                setForm((prev) => ({ ...prev, matchMode: value }))
              }
            >
              <SelectTrigger id="match-mode">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value="strict">{t("dirScan.settingsDialog.matchModeStrict")}</SelectItem>
                <SelectItem value="flexible">{t("dirScan.settingsDialog.matchModeFlexible")}</SelectItem>
              </SelectContent>
            </Select>
          </div>

          <div className="space-y-2 rounded-lg border p-3">
            <div className="flex items-center gap-2">
              <Switch
                id="max-searchee-age-enabled"
                checked={ageFilterEnabled}
                onCheckedChange={(checked) => {
                  setForm((prev) => ({
                    ...prev,
                    maxSearcheeAgeDays: checked ? Math.max(prev.maxSearcheeAgeDays || 0, 7) : 0,
                  }))
                }}
              />
              <Label htmlFor="max-searchee-age-enabled" className="flex items-center gap-1">
                {t("dirScan.settingsDialog.maxAgeEnabled")}
                <FieldHelp>
                  {t("dirScan.settingsDialog.maxAgeHelp")}{" "}
                  {t("dirScan.settingsDialog.maxAgeWebhookHelp")}
                </FieldHelp>
              </Label>
            </div>

            {ageFilterEnabled && (
              <>
                <div className="flex items-center gap-2">
                  <Input
                    id="max-searchee-age-days"
                    type="number"
                    min={1}
                    step={1}
                    value={form.maxSearcheeAgeDays}
                    onChange={(e) =>
                      setForm((prev) => ({
                        ...prev,
                        maxSearcheeAgeDays: Math.max(1, Number.parseInt(e.target.value, 10) || 1),
                      }))
                    }
                    className="w-28"
                  />
                  <span className="text-sm text-muted-foreground">{t("dirScan.settingsDialog.days")}</span>
                </div>

                <div className="flex flex-wrap gap-2">
                  {ageFilterPresets.map((days) => (
                    <Button
                      key={days}
                      type="button"
                      variant={form.maxSearcheeAgeDays === days ? "default" : "outline"}
                      size="sm"
                      onClick={() =>
                        setForm((prev) => ({ ...prev, maxSearcheeAgeDays: days }))
                      }
                    >
                      {days}d
                    </Button>
                  ))}
                </div>

                <p className="text-xs text-muted-foreground">
                  {t("dirScan.settingsDialog.currentCutoff", { cutoff: ageFilterCutoffPreview })}
                </p>
              </>
            )}
          </div>

          <div className="flex items-center gap-2">
            <Switch
              id="allow-partial"
              checked={form.allowPartial}
              onCheckedChange={(checked) =>
                setForm((prev) => ({ ...prev, allowPartial: checked }))
              }
            />
            <Label htmlFor="allow-partial" className="flex items-center gap-1">
              {t("dirScan.settingsDialog.allowPartial")}
              <FieldHelp>{t("dirScan.settingsDialog.allowPartialHelp")}</FieldHelp>
            </Label>
          </div>

          {form.allowPartial && (
            <>
              <div className="space-y-2">
                <Label htmlFor="min-piece-ratio" className="flex items-center gap-1">
                  {t("dirScan.settingsDialog.minPieceRatioLabel")}
                  <FieldHelp>{t("dirScan.settingsDialog.minPieceRatioHelp")}</FieldHelp>
                </Label>
                <Input
                  id="min-piece-ratio"
                  type="number"
                  min={0}
                  max={100}
                  value={form.minPieceRatio}
                  onChange={(e) =>
                    setForm((prev) => ({
                      ...prev,
                      minPieceRatio: parseFloat(e.target.value) || 0,
                    }))
                  }
                />
              </div>

              <div className="flex items-center gap-2">
                <Switch
                  id="skip-piece-boundary"
                  checked={form.skipPieceBoundarySafetyCheck}
                  onCheckedChange={(checked) =>
                    setForm((prev) => ({ ...prev, skipPieceBoundarySafetyCheck: checked }))
                  }
                />
                <Label htmlFor="skip-piece-boundary" className="flex items-center gap-1">
                  {t("dirScan.settingsDialog.skipPieceBoundarySafetyCheck")}
                  <FieldHelp>
                    {t("dirScan.settingsDialog.skipPieceBoundarySafetyCheckHelp")}{" "}
                    {t("dirScan.settingsDialog.skipPieceBoundarySafetyCheckDescription")}
                  </FieldHelp>
                </Label>
              </div>

              <div className="flex items-center gap-2">
                <Switch
                  id="download-missing-files"
                  checked={form.downloadMissingFiles}
                  onCheckedChange={(checked) =>
                    setForm((prev) => ({ ...prev, downloadMissingFiles: checked }))
                  }
                />
                <Label htmlFor="download-missing-files" className="flex items-center gap-1">
                  {t("dirScan.settingsDialog.downloadMissingFiles")}
                  <FieldHelp>{t("dirScan.settingsDialog.downloadMissingFilesHelp")}</FieldHelp>
                </Label>
              </div>
            </>
          )}

          <div className="flex items-center gap-2">
            <Switch
              id="start-paused"
              checked={form.startPaused}
              onCheckedChange={(checked) =>
                setForm((prev) => ({ ...prev, startPaused: checked }))
              }
            />
            <Label htmlFor="start-paused" className="flex items-center gap-1">
              {t("dirScan.settingsDialog.startPaused")}
              <FieldHelp>{t("dirScan.settingsDialog.startPausedHelp")}</FieldHelp>
            </Label>
          </div>

          <Disclosure
            title={t("dirScan.settingsDialog.advanced")}
            summary={t("dirScan.settingsDialog.advancedSummary", {
              tolerance: Number.isFinite(Number(form.sizeTolerancePercent)) ? formatDecimal(Number(form.sizeTolerancePercent), Number(form.sizeTolerancePercent) % 1 === 0 ? 0 : 1) : form.sizeTolerancePercent,
              max: Number.isFinite(Number(form.maxSearcheesPerRun)) ? formatCount(Number(form.maxSearcheesPerRun)) : form.maxSearcheesPerRun,
            })}
          >
            <div className="space-y-2">
              <Label htmlFor="size-tolerance" className="flex items-center gap-1">
                {t("dirScan.settingsDialog.sizeToleranceLabel")}
                <FieldHelp>{t("dirScan.settingsDialog.sizeToleranceHelp")}</FieldHelp>
              </Label>
              <Input
                id="size-tolerance"
                type="number"
                min={0}
                max={10}
                step={0.5}
                value={form.sizeTolerancePercent}
                onChange={(e) =>
                  setForm((prev) => ({
                    ...prev,
                    sizeTolerancePercent: parseFloat(e.target.value) || 0,
                  }))
                }
              />
            </div>

            <div className="space-y-2">
              <Label htmlFor="max-searchees-per-run" className="flex items-center gap-1">
                {t("dirScan.settingsDialog.maxSearcheesPerRunLabel")}
                <FieldHelp>{t("dirScan.settingsDialog.maxSearcheesPerRunHelp")}</FieldHelp>
              </Label>
              <Input
                id="max-searchees-per-run"
                type="number"
                min={0}
                step={1}
                value={form.maxSearcheesPerRun}
                onChange={(e) =>
                  setForm((prev) => {
                    const parsed = Number.parseInt(e.target.value, 10)
                    return {
                      ...prev,
                      maxSearcheesPerRun: Number.isFinite(parsed) ? Math.max(0, parsed) : 0,
                    }
                  })
                }
              />
            </div>

          </Disclosure>

          <div className="space-y-2">
            <Label className="flex items-center gap-1">
              {t("dirScan.settingsDialog.defaultCategory")}
              <FieldHelp>{t("dirScan.settingsDialog.defaultCategoryHelp")}</FieldHelp>
            </Label>
            <MultiSelect
              options={categorySelectOptions}
              selected={form.category ? [form.category] : []}
              onChange={(values) =>
                setForm((prev) => ({ ...prev, category: values.at(-1) ?? "" }))
              }
              placeholder={defaultCategoryPlaceholder}
              creatable
              disabled={updateSettings.isPending}
            />
          </div>

          <div className="space-y-2">
            <Label>{t("dirScan.settingsDialog.tags")}</Label>
            <MultiSelect
              options={tagSelectOptions}
              selected={form.tags}
              onChange={(values) =>
                setForm((prev) => ({ ...prev, tags: values }))
              }
              placeholder={tagPlaceholder}
              creatable
              disabled={updateSettings.isPending}
            />
          </div>
        </div>

        <DialogFooter className="flex-shrink-0">
          <Button variant="outline" onClick={() => onOpenChange(false)}>
            {t("dirScan.settingsDialog.cancel")}
          </Button>
          <Button onClick={handleSave}>
            {t("dirScan.settingsDialog.save")}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}

interface DirectoryDialogProps {
  open: boolean
  onOpenChange: (open: boolean) => void
  directory: DirScanDirectory | null
  instances: Instance[]
}

function DirectoryDialog({ open, onOpenChange, directory, instances }: DirectoryDialogProps) {
  const { t } = useTranslation("crossseed")
  const incognito = useIncognito()
  const createDirectory = useCreateDirScanDirectory()
  const updateDirectory = useUpdateDirScanDirectory(directory?.id ?? 0)
  const isEditing = directory !== null

  const defaultTargetInstanceId = instances[0]?.id ?? 0

  const [form, setForm] = useState<DirScanDirectoryCreate>(() => ({
    path: directory?.path ?? "",
    qbitPathPrefix: directory?.qbitPathPrefix ?? "",
    category: directory?.category ?? "",
    tags: directory?.tags ?? [],
    allowedDownloadClients: directory?.allowedDownloadClients ?? [],
    enabled: directory?.enabled ?? true,
    targetInstanceId: directory?.targetInstanceId ?? defaultTargetInstanceId,
    scanIntervalMinutes: directory?.scanIntervalMinutes ?? 1440,
    skipIndividualEpisodes: directory?.skipIndividualEpisodes ?? false,
  }))

  const [regularModeAcknowledged, setRegularModeAcknowledged] = useState(false)

  const { data: targetInstanceMetadata, isError: targetInstanceMetadataError } = useInstanceMetadata(form.targetInstanceId)

  const targetInstance = useMemo(
    () => instances.find((i) => i.id === form.targetInstanceId),
    [instances, form.targetInstanceId]
  )
  const isRegularMode = targetInstance && !targetInstance.useHardlinks && !targetInstance.useReflinks

  const directoryCategoryOptions = useMemo(() => {
    const selected = form.category ? [form.category] : []
    return buildCategorySelectOptions(targetInstanceMetadata?.categories ?? {}, selected)
  }, [targetInstanceMetadata?.categories, form.category])

  const directoryTagOptions = useMemo(
    () => buildTagSelectOptions(targetInstanceMetadata?.tags ?? [], form.tags ?? []),
    [targetInstanceMetadata?.tags, form.tags]
  )

  useEffect(() => {
    if (!open) return
    setRegularModeAcknowledged(false)
    if (directory) {
      setForm({
        path: directory.path,
        qbitPathPrefix: directory.qbitPathPrefix ?? "",
        category: directory.category ?? "",
        tags: directory.tags ?? [],
        allowedDownloadClients: directory.allowedDownloadClients ?? [],
        enabled: directory.enabled,
        targetInstanceId: directory.targetInstanceId,
        scanIntervalMinutes: directory.scanIntervalMinutes,
        skipIndividualEpisodes: directory.skipIndividualEpisodes,
      })
    } else {
      setForm({
        path: "",
        qbitPathPrefix: "",
        category: "",
        tags: [],
        allowedDownloadClients: [],
        enabled: true,
        targetInstanceId: defaultTargetInstanceId,
        scanIntervalMinutes: 1440,
        skipIndividualEpisodes: false,
      })
    }
  }, [open, directory, defaultTargetInstanceId])

  useEffect(() => {
    if (isRegularMode) {
      setRegularModeAcknowledged(false)
    }
  }, [form.targetInstanceId, isRegularMode])

  const handleSave = useCallback(() => {
    const clampedForm = {
      ...form,
      scanIntervalMinutes: Math.max(form.scanIntervalMinutes ?? 1440, 60),
    }

    if (isEditing) {
      updateDirectory.mutate(clampedForm, {
        onSuccess: () => {
          toast.success(t("dirScan.toast.directoryUpdated"))
          onOpenChange(false)
        },
        onError: (error) => {
          toast.error(t("dirScan.toast.directoryUpdateFailed", { error: incognito.reason(error.message) }))
        },
      })
    } else {
      createDirectory.mutate(clampedForm, {
        onSuccess: () => {
          toast.success(t("dirScan.toast.directoryCreated"))
          onOpenChange(false)
        },
        onError: (error) => {
          toast.error(t("dirScan.toast.directoryCreateFailed", { error: incognito.reason(error.message) }))
        },
      })
    }
  }, [t, incognito, isEditing, form, createDirectory, updateDirectory, onOpenChange])

  const isPending = createDirectory.isPending || updateDirectory.isPending

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-w-lg max-h-[90dvh] flex flex-col">
        <DialogHeader className="flex-shrink-0">
          <DialogTitle>{isEditing ? t("dirScan.directoryDialog.editTitle") : t("dirScan.directoryDialog.addTitle")}</DialogTitle>
          <DialogDescription>
            {isEditing ? t("dirScan.directoryDialog.editDescription") : t("dirScan.directoryDialog.addDescription")}
          </DialogDescription>
        </DialogHeader>

        <div className="space-y-4 flex-1 overflow-y-auto min-h-0">
          <div className="space-y-2">
            <Label htmlFor="dir-path">{t("dirScan.directoryDialog.pathLabel")}</Label>
            <Input
              id="dir-path"
              placeholder={t("dirScan.directoryDialog.pathPlaceholder")}
              value={form.path}
              onChange={(e) => setForm((prev) => ({ ...prev, path: e.target.value }))}
            />
          </div>

          <div className="space-y-2">
            <Label htmlFor="target-instance">{t("dirScan.directoryDialog.instanceLabel")}</Label>
            <Select
              value={String(form.targetInstanceId)}
              onValueChange={(value) =>
                setForm((prev) => ({ ...prev, targetInstanceId: parseInt(value, 10) }))
              }
            >
              <SelectTrigger id="target-instance">
                <SelectValue placeholder={t("dirScan.directoryDialog.selectInstance")} />
              </SelectTrigger>
              <SelectContent>
                {instances.map((instance) => (
                  <SelectItem key={instance.id} value={String(instance.id)}>
                    {instance.name}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
            {targetInstance && !targetInstance.capabilities.identity && (
              <p className="text-xs text-muted-foreground">
                {t("dirScan.directoryDialog.remoteNoIdentityNote")}
              </p>
            )}
          </div>

          <div className="space-y-2">
            <Label className="flex items-center gap-1">
              {t("dirScan.directoryDialog.categoryOverrideLabel")}
              <FieldHelp>{t("dirScan.directoryDialog.categoryOverrideHelp")}</FieldHelp>
            </Label>
            <MultiSelect
              options={directoryCategoryOptions}
              selected={form.category ? [form.category] : []}
              onChange={(values) =>
                setForm((prev) => ({ ...prev, category: values.at(-1) ?? "" }))
              }
              placeholder={
                directoryCategoryOptions.length ? t("dirScan.directoryDialog.useGlobalCategory") : t("dirScan.directoryDialog.typeToAddCategory")
              }
              creatable
              disabled={isPending}
            />
            {targetInstanceMetadataError && (
              <p className="text-xs text-muted-foreground">
                {t("dirScan.directoryDialog.categoryLoadError")}
              </p>
            )}
          </div>

          <div className="space-y-2">
            <Label className="flex items-center gap-1">
              {t("dirScan.directoryDialog.additionalTagsLabel")}
              <FieldHelp>
                <Trans
                  ns="crossseed"
                  i18nKey="dirScan.tagsDescription"
                  components={{
                    dirscan: <span className="font-mono" />,
                    needsReview: <span className="font-mono" />,
                  }}
                />
              </FieldHelp>
            </Label>
            <MultiSelect
              options={directoryTagOptions}
              selected={form.tags ?? []}
              onChange={(values) => setForm((prev) => ({ ...prev, tags: values }))}
              placeholder={
                directoryTagOptions.length ? t("dirScan.directoryDialog.addTagsOptional") : t("dirScan.directoryDialog.typeToAddTags")
              }
              creatable
              disabled={isPending}
            />
            {targetInstanceMetadataError && (
              <p className="text-xs text-muted-foreground">
                {t("dirScan.directoryDialog.tagsLoadError")}
              </p>
            )}
          </div>

          <div className="space-y-2">
            <Label htmlFor="scan-interval" className="flex items-center gap-1">
              {t("dirScan.directoryDialog.intervalLabel")}
              <FieldHelp>{t("dirScan.directoryDialog.intervalHelp")}</FieldHelp>
            </Label>
            <Input
              id="scan-interval"
              type="number"
              min={60}
              value={form.scanIntervalMinutes}
              onChange={(e) => {
                const parsed = parseInt(e.target.value, 10)
                setForm((prev) => ({
                  ...prev,
                  scanIntervalMinutes: Number.isNaN(parsed) ? 1440 : Math.max(parsed, 60),
                }))
              }}
            />
          </div>

          <div className="flex items-center gap-2">
            <Switch
              id="dir-skip-individual-episodes"
              checked={form.skipIndividualEpisodes ?? false}
              onCheckedChange={(checked) =>
                setForm((prev) => ({ ...prev, skipIndividualEpisodes: checked }))
              }
            />
            <Label htmlFor="dir-skip-individual-episodes" className="flex items-center gap-1">
              {t("dirScan.directoryDialog.skipIndividualEpisodesLabel")}
              <FieldHelp>{t("dirScan.directoryDialog.skipIndividualEpisodesHelp")}</FieldHelp>
            </Label>
          </div>

          <div className="flex items-center gap-2">
            <Switch
              id="dir-enabled"
              checked={form.enabled}
              onCheckedChange={(checked) =>
                setForm((prev) => ({ ...prev, enabled: checked }))
              }
            />
            <Label htmlFor="dir-enabled">{t("dirScan.directoryDialog.enabledLabel")}</Label>
          </div>

          <Disclosure
            title={t("dirScan.directoryDialog.advanced")}
            summary={t("dirScan.directoryDialog.advancedSummary")}
            forceOpen={Boolean(form.qbitPathPrefix || form.allowedDownloadClients?.length)}
          >
            <div className="space-y-2">
              <Label htmlFor="qbit-path-prefix" className="flex items-center gap-1">
                {t("dirScan.directoryDialog.qbitPathPrefixLabel")}
                <FieldHelp>{t("dirScan.directoryDialog.qbitPathPrefixHelp")}</FieldHelp>
              </Label>
              <Input
                id="qbit-path-prefix"
                placeholder={t("dirScan.directoryDialog.qbitPathPrefixPlaceholder")}
                value={form.qbitPathPrefix}
                onChange={(e) =>
                  setForm((prev) => ({ ...prev, qbitPathPrefix: e.target.value }))
                }
              />
            </div>

            <div className="space-y-2">
              <Label className="flex items-center gap-1">
                {t("dirScan.directoryDialog.allowedDownloadClientsLabel")}
                <FieldHelp>{t("dirScan.directoryDialog.allowedDownloadClientsHelp")}</FieldHelp>
              </Label>
              <MultiSelect
                options={(form.allowedDownloadClients ?? []).map((value) => ({ label: value, value }))}
                selected={form.allowedDownloadClients ?? []}
                onChange={(values) =>
                  setForm((prev) => ({ ...prev, allowedDownloadClients: values }))
                }
                placeholder={t("dirScan.directoryDialog.allowedDownloadClientsPlaceholder")}
                creatable
                disabled={isPending}
              />
            </div>
          </Disclosure>

          {isRegularMode && (
            <div className="rounded-lg border border-warning/50 bg-warning/5 p-4 space-y-3">
              <div className="flex items-start gap-3">
                <AlertTriangle className="size-5 text-warning shrink-0 mt-0.5" />
                <div className="space-y-2">
                  <p className="text-sm font-medium text-foreground">
                    {t("dirScan.directoryDialog.regularModeTitle")}
                  </p>
                  <p className="text-sm text-muted-foreground">
                    <Trans
                      ns="crossseed"
                      i18nKey="dirScan.orphanWarning"
                      components={{ strong: <span className="font-medium" /> }}
                    />
                  </p>
                  <p className="text-sm text-muted-foreground">
                    <Trans
                      ns="crossseed"
                      i18nKey="dirScan.directoryDialog.regularModeHelp"
                      components={{ hardlink: <span className="font-medium" />, reflink: <span className="font-medium" /> }}
                    />
                  </p>
                </div>
              </div>
              <div className="flex items-start gap-2 pl-8">
                <Checkbox
                  id="regular-mode-acknowledged"
                  checked={regularModeAcknowledged}
                  onCheckedChange={(checked) => setRegularModeAcknowledged(checked === true)}
                />
                <Label
                  htmlFor="regular-mode-acknowledged"
                  className="text-sm text-muted-foreground cursor-pointer leading-tight"
                >
                  {t("dirScan.directoryDialog.regularModeAcknowledge")}
                </Label>
              </div>
            </div>
          )}
        </div>

        <DialogFooter className="flex-shrink-0">
          <Button variant="outline" onClick={() => onOpenChange(false)}>
            {t("dirScan.directoryDialog.cancel")}
          </Button>
          <Button
            onClick={handleSave}
            pending={isPending}
            disabled={!form.path || !form.targetInstanceId || (isRegularMode && !regularModeAcknowledged)}
          >
            {isEditing ? t("dirScan.directoryDialog.saveButton") : t("dirScan.directoryDialog.addButton")}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}

function formatDuration(ms: number): string {
  if (ms < 1000) return `<${formatDurationParts({ seconds: 1 })}`
  const seconds = Math.floor(ms / 1000)
  if (seconds < 60) return formatDurationParts({ seconds })
  const minutes = Math.floor(seconds / 60)
  const remainingSeconds = seconds % 60
  if (minutes < 60) return formatDurationParts({ minutes, seconds: remainingSeconds })
  const hours = Math.floor(minutes / 60)
  const remainingMinutes = minutes % 60
  return formatDurationParts({ hours, minutes: remainingMinutes })
}
