/*
 * Copyright (c) 2025-2026, s0up and the autobrr contributors.
 * SPDX-License-Identifier: GPL-2.0-or-later
 */

import { OrphanScanPreviewDialog } from "@/components/instances/preferences/OrphanScanPreviewDialog"
import { OrphanScanRemoteLimits } from "@/components/instances/preferences/OrphanScanRemoteLimits"
import { getOrphanScanStatusBadge } from "@/components/instances/preferences/orphan-scan-status"
import { OrphanScanRunItem } from "@/components/instances/preferences/OrphanScanRunItem"
import { OrphanScanStopDialog, type OrphanScanStop } from "@/components/instances/preferences/OrphanScanStopDialog"
import { SettingsSummary } from "@/components/instances/preferences/SettingsSummary"
import { ListPlaceholder } from "@/components/kit/Placeholder"
import { Accordion, AccordionContent, AccordionItem, AccordionTrigger } from "@/components/ui/accordion"
import { Badge } from "@/components/ui/badge"
import { Button } from "@/components/ui/button"
import { Card, CardContent, CardHeader } from "@/components/ui/card"
import { Skeleton } from "@/components/ui/skeleton"
import { Switch } from "@/components/ui/switch"
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip"
import { useInstances } from "@/hooks/useInstances"
import {
  ORPHAN_SCAN_RUNS_PAGE_SIZE,
  useCancelOrphanScanRun,
  useDiscardOrphanScanResults,
  useOrphanScanRuns,
  useOrphanScanSettings,
  usePrefetchOrphanScanPreview,
  useToggleOrphanScan,
  useTriggerOrphanScan
} from "@/hooks/useOrphanScan"
import { cn, formatBytes, formatCount } from "@/lib/utils"
import { formatRelativeTime } from "@/lib/dateTimeUtils"
import type { Instance } from "@/types"
import { AlertTriangle, ChevronDown as ChevronDownIcon, Eye, Files, Loader2, Play, Settings2, X } from "lucide-react"
import { useMemo, useState } from "react"
import { useTranslation } from "react-i18next"
import { toast } from "sonner"
import { OverviewCardHeading } from "./OverviewCardHeading"

interface OrphanScanOverviewProps {
  onConfigureInstance?: (instanceId: number) => void
  expandedInstances?: string[]
  onExpandedInstancesChange?: (values: string[]) => void
}

const MAX_RUNS_LIMIT = 100

function InstanceOrphanScanItem({
  instance,
  onConfigureInstance,
  isExpanded,
  onToggle,
}: {
  instance: Instance
  onConfigureInstance?: (instanceId: number) => void
  isExpanded: boolean
  onToggle: () => void
}) {
  const { t } = useTranslation("instances")
  const hasAccess = instance.capabilities.read
  const [runsLimit, setRunsLimit] = useState(ORPHAN_SCAN_RUNS_PAGE_SIZE)
  const settingsQuery = useOrphanScanSettings(instance.id, { enabled: hasAccess })
  const runsQuery = useOrphanScanRuns(instance.id, { limit: runsLimit, enabled: hasAccess })
  const triggerMutation = useTriggerOrphanScan(instance.id)
  const toggleMutation = useToggleOrphanScan(instance.id)
  const cancelMutation = useCancelOrphanScanRun(instance.id)
  const discardMutation = useDiscardOrphanScanResults(instance.id)
  const prefetchPreview = usePrefetchOrphanScanPreview(instance.id)
  const [previewOpen, setPreviewOpen] = useState(false)
  const [stop, setStop] = useState<OrphanScanStop | null>(null)

  const settings = settingsQuery.data
  const runs = runsQuery.data ?? []
  const latestRun = runs[0]

  const isEnabled = settings?.enabled ?? false
  const isActiveRun = latestRun !== undefined && ["pending", "scanning", "deleting"].includes(latestRun.status)
  const canCancel = latestRun !== undefined && ["pending", "scanning"].includes(latestRun.status)

  const handleToggleEnabled = (enabled: boolean) => {
    if (toggleMutation.isPending) return
    toggleMutation.mutate(enabled, {
      onError: (error) => {
        toast.error(t("preferences.orphanScanOverview.toast.updateFailed"), {
          description: error instanceof Error ? error.message : t("preferences.orphanScanOverview.toast.updateFailedDescription"),
        })
      },
    })
  }

  const handleTriggerScan = () => {
    triggerMutation.mutate(undefined, {
      onSuccess: () => {
        toast.success(t("preferences.orphanScanOverview.toast.scanStarted"), { description: instance.name })
      },
      onError: (error) => {
        toast.error(t("preferences.orphanScanOverview.toast.scanStartFailed"), {
          description: error instanceof Error ? error.message : undefined,
        })
      },
    })
  }

  const handleStop = (confirmed: OrphanScanStop) => {
    setStop(null)
    if (confirmed.kind === "discard") {
      discardMutation.mutate(confirmed.runId, {
        onError: (error) => {
          toast.error(t("preferences.orphanScanOverview.toast.discardFailed"), {
            description: error instanceof Error ? error.message : undefined,
          })
        },
      })
      return
    }
    cancelMutation.mutate(confirmed.runId, {
      onSuccess: () => {
        toast.success(t("preferences.orphanScanOverview.toast.scanCanceled"), { description: instance.name })
      },
      onError: (error) => {
        toast.error(t("preferences.orphanScanOverview.toast.cancelFailed"), {
          description: error instanceof Error ? error.message : undefined,
        })
      },
    })
  }

  const latestRunBadge = latestRun ? getOrphanScanStatusBadge(latestRun, t) : null
  const showPreviewBanner = latestRun?.status === "preview_ready" && latestRun.filesFound > 0

  if (!hasAccess) {
    return (
      <AccordionItem value={String(instance.id)} disabled>
        <div className="px-6 py-4 flex items-center justify-between opacity-60">
          <div className="flex items-center gap-3">
            <span className="font-medium">{instance.name}</span>
            <Badge variant="outline">{t("preferences.orphanScanOverview.noFilesystemAccess")}</Badge>
          </div>
          <Tooltip>
            <TooltipTrigger asChild>
              <AlertTriangle className="h-4 w-4 text-muted-foreground cursor-help" />
            </TooltipTrigger>
            <TooltipContent className="max-w-[250px]">
              <p>{t("preferences.orphanScanOverview.noFilesystemAccessTooltip")}</p>
            </TooltipContent>
          </Tooltip>
        </div>
      </AccordionItem>
    )
  }

  const scanNowButton = (
    <Button
      variant="outline"
      size="sm"
      onClick={handleTriggerScan}
      disabled={isActiveRun}
      pending={triggerMutation.isPending}
      className="h-8"
    >
      <Play />
      {t("preferences.orphanScanOverview.scanNow")}
    </Button>
  )

  return (
    <AccordionItem value={String(instance.id)} className="group/item">
      <div className="grid grid-cols-[minmax(0,1fr)_auto] items-center px-6">
        <AccordionTrigger className="min-w-0 py-4 pr-4 hover:no-underline [&>svg]:hidden">
          <div className="flex items-center justify-between gap-3 w-full min-w-0">
            <div className="flex flex-wrap items-center gap-x-3 gap-y-1 min-w-0">
              <span className="font-medium min-w-0 wrap-anywhere">{instance.name}</span>
              {latestRunBadge && <Badge variant={latestRunBadge.variant}>{latestRunBadge.label}</Badge>}
              {showPreviewBanner && (
                <Badge variant="outline">
                  {t("preferences.orphanScanOverview.itemsSummary", {
                    count: latestRun.filesFound,
                    items: formatCount(latestRun.filesFound),
                    size: formatBytes(latestRun.bytesReclaimed || 0),
                  })}
                </Badge>
              )}
              {latestRun?.status === "completed" && latestRun.errorMessage && !latestRun.partial && (
                <Tooltip>
                  <TooltipTrigger asChild openOnTap>
                    <AlertTriangle className="h-4 w-4 text-warning" />
                  </TooltipTrigger>
                  <TooltipContent>
                    <p>{t("preferences.orphanScanOverview.partialFailure")}</p>
                  </TooltipContent>
                </Tooltip>
              )}
            </div>

            {latestRun?.completedAt && (
              <span className="text-xs text-muted-foreground hidden sm:block shrink-0 whitespace-nowrap">
                {formatRelativeTime(latestRun.completedAt)}
              </span>
            )}
          </div>
        </AccordionTrigger>
        <div className="flex items-center gap-4 py-4">
          <div
            className="flex items-center gap-2"
            onClick={(e) => e.stopPropagation()}
          >
            {toggleMutation.isPending && <span className="animate-appear"><Loader2 aria-hidden="true" className="size-3.5 animate-spin text-muted-foreground" /></span>}
            <span className={cn(
              "text-xs font-medium",
              isEnabled ? "text-success" : "text-muted-foreground"
            )}>
              {settingsQuery.isLoading ? null : isEnabled ? t("preferences.orphanScanOverview.on") : t("preferences.orphanScanOverview.off")}
            </span>
            <Switch
              aria-label={instance.name}
              checked={isEnabled}
              onCheckedChange={handleToggleEnabled}
              disabled={settingsQuery.isLoading}
              aria-busy={toggleMutation.isPending || undefined}
              className="scale-90"
            />
          </div>
          <button
            type="button"
            onClick={onToggle}
            aria-expanded={isExpanded}
            aria-label={isExpanded ? t("preferences.orphanScan.collapse") : t("preferences.orphanScan.expand")}
          >
            <ChevronDownIcon className="h-4 w-4 shrink-0 text-muted-foreground transition-transform duration-200 group-data-[state=open]/item:rotate-180" />
          </button>
        </div>
      </div>

      <AccordionContent className="px-6 pb-4">
        <div className="space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-y-3 p-3 rounded-lg bg-muted/40 border">
            <div className="space-y-0.5 flex-1">
              {settings ? (
                <>
                  <p className="text-sm text-muted-foreground">
                    <SettingsSummary
                      parts={[
                        t("preferences.orphanScanOverview.summaryGrace", { grace: formatCount(settings.gracePeriodMinutes) }),
                        t("preferences.orphanScanOverview.summaryInterval", { interval: formatCount(settings.scanIntervalHours) }),
                        t("preferences.orphanScanOverview.summaryMax", { max: formatCount(settings.maxFilesPerRun) }),
                      ]}
                    />
                  </p>
                  <p className="text-xs text-muted-foreground/70">
                    {instance.filesystemMode === "remote" && !instance.capabilities.identity ? t("preferences.orphanScanOverview.autoCleanupRemote") : settings.autoCleanupEnabled ? t("preferences.orphanScanOverview.autoCleanupEnabled", { max: formatCount(settings.autoCleanupMaxFiles) }) : t("preferences.orphanScanOverview.autoCleanupDisabled")}
                    {settings.ignorePaths && settings.ignorePaths.length > 0 && (
                      <>{t("preferences.orphanScanOverview.pathsIgnored", { count: settings.ignorePaths.length })}</>
                    )}
                  </p>
                </>
              ) : (
                <div aria-busy="true" className="space-y-1.5 py-0.5">
                  <Skeleton className="h-3.5 w-64 max-w-full" />
                  <Skeleton className="h-3 w-40" />
                </div>
              )}
            </div>
            <div className="flex flex-wrap items-center gap-2">
              {isActiveRun ? (
                <Tooltip>
                  <TooltipTrigger asChild>
                    <span className="inline-flex" tabIndex={0}>{scanNowButton}</span>
                  </TooltipTrigger>
                  <TooltipContent>{t("preferences.orphanScanOverview.scanNowBlocked")}</TooltipContent>
                </Tooltip>
              ) : scanNowButton}
              {canCancel && (
                <Button
                  variant="outline"
                  size="sm"
                  onClick={() => setStop({ kind: "cancel", runId: latestRun.id })}
                  pending={cancelMutation.isPending}
                  className="h-8"
                >
                  <X />
                  {t("preferences.orphanScanOverview.cancelScan")}
                </Button>
              )}
              {onConfigureInstance && (
                <Button
                  variant="outline"
                  size="sm"
                  onClick={() => onConfigureInstance(instance.id)}
                  className="h-8"
                >
                  <Settings2 className="h-4 w-4 mr-2" />
                  {t("preferences.orphanScanOverview.configure")}
                </Button>
              )}
            </div>
          </div>

          {instance.filesystemMode === "remote" && <OrphanScanRemoteLimits hasIdentity={instance.capabilities.identity} />}

          {showPreviewBanner && (
            <div className="p-4 rounded-lg border border-warning/40 bg-warning/10 space-y-3">
              <div className="flex items-start gap-3">
                <Files className="h-5 w-5 text-warning shrink-0 mt-0.5" />
                <div className="flex-1 min-w-0">
                  <p className="font-medium text-sm">
                    {t("preferences.orphanScanOverview.orphanItemsFound", { count: latestRun.filesFound, items: formatCount(latestRun.filesFound) })}
                  </p>
                  <p className="text-xs text-muted-foreground">
                    {t("preferences.orphanScanOverview.totalSize", { size: formatBytes(latestRun.bytesReclaimed || 0) })}
                    {latestRun.truncated && t("preferences.orphanScanOverview.scanTruncated")}
                  </p>
                </div>
              </div>
              <div className="flex flex-wrap items-center gap-2">
                <Button
                  variant="outline"
                  size="sm"
                  onClick={() => setPreviewOpen(true)}
                  onPointerEnter={() => prefetchPreview(latestRun.id)}
                  onFocus={() => prefetchPreview(latestRun.id)}
                  className="h-auto min-h-8 max-w-full py-1.5"
                >
                  <Eye className="h-4 w-4 mr-2" />
                  <span className="whitespace-normal text-left">{t("preferences.orphanScanOverview.viewPreview")}</span>
                </Button>
                <Button
                  variant="ghost"
                  size="sm"
                  onClick={() => setStop({ kind: "discard", runId: latestRun.id, count: latestRun.filesFound })}
                  className="h-8"
                >
                  <X className="h-4 w-4 mr-2" />
                  {t("preferences.orphanScanOverview.discardResults")}
                </Button>
              </div>
            </div>
          )}

          {previewOpen && showPreviewBanner && (
            <OrphanScanPreviewDialog
              open={previewOpen}
              onOpenChange={setPreviewOpen}
              instanceId={instance.id}
              run={latestRun}
            />
          )}

          {runsQuery.isLoading ? (
            <ListPlaceholder rows={2} />
          ) : runs.length > 0 ? (
            <div className="space-y-2">
              <h4 className="text-sm font-medium">{t("preferences.orphanScanOverview.recentScans")}</h4>
              <div aria-busy={runsQuery.isPlaceholderData || undefined} className={cn("rounded-md border divide-y", runsQuery.isPlaceholderData && "opacity-60")}>
                {runs.map((run) => (
                  <OrphanScanRunItem key={run.id} run={run} />
                ))}
              </div>
              {runs.length >= runsLimit && runsLimit < MAX_RUNS_LIMIT && (
                <Button
                  variant="ghost"
                  size="xs"
                  className="w-full"
                  pending={runsQuery.isPlaceholderData}
                  onClick={() => setRunsLimit((limit) => Math.min(MAX_RUNS_LIMIT, limit + ORPHAN_SCAN_RUNS_PAGE_SIZE * 4))}
                >
                  {t("preferences.orphanScanOverview.showOlderScans")}
                </Button>
              )}
            </div>
          ) : runsQuery.isError ? (
            <div className="flex flex-col items-center justify-center py-6 text-center space-y-2 border border-dashed rounded-lg">
              <p className="text-sm text-muted-foreground">{t("preferences.orphanScanOverview.runsLoadFailed")}</p>
              <Button variant="outline" size="xs" onClick={() => runsQuery.refetch()}>
                {t("preferences.orphanScanSettings.retry")}
              </Button>
            </div>
          ) : (
            <div className="flex flex-col items-center justify-center py-6 text-center space-y-2 border border-dashed rounded-lg">
              <div className="p-2 rounded-full bg-muted/50">
                <Files className="h-5 w-5 text-muted-foreground/50" />
              </div>
              <p className="text-sm text-muted-foreground">
                {t("preferences.orphanScanOverview.noScansYet")}
              </p>
            </div>
          )}
        </div>
      </AccordionContent>
      <OrphanScanStopDialog stop={stop} onOpenChange={(open) => !open && setStop(null)} onConfirm={handleStop} />
    </AccordionItem>
  )
}

export function OrphanScanOverview({
  onConfigureInstance,
  expandedInstances: controlledExpanded,
  onExpandedInstancesChange,
}: OrphanScanOverviewProps) {
  const { t } = useTranslation("instances")
  const { instances, isLoading } = useInstances()

  const [internalExpanded, setInternalExpanded] = useState<string[]>([])

  const expandedInstances = controlledExpanded ?? internalExpanded
  const setExpandedInstances = onExpandedInstancesChange ?? setInternalExpanded

  const activeInstances = useMemo(
    () => (instances ?? []).filter((inst) => inst.isActive),
    [instances]
  )

  if (isLoading) {
    return (
      <Card>
        <CardHeader>
          <OverviewCardHeading title={t("preferences.orphanScanOverview.title")} description={t("preferences.orphanScanOverview.description")} />
        </CardHeader>
        <CardContent>
          <ListPlaceholder />
        </CardContent>
      </Card>
    )
  }

  if (!instances || instances.length === 0) {
    return (
      <Card>
        <CardHeader>
          <OverviewCardHeading title={t("preferences.orphanScanOverview.title")} description={t("preferences.orphanScanOverview.noInstancesDescription")} />
        </CardHeader>
      </Card>
    )
  }

  return (
    <Card className="pb-0">
      <CardHeader>
        <OverviewCardHeading
          title={t("preferences.orphanScanOverview.title")}
          description={t("preferences.orphanScanOverview.description")}
          help={t("preferences.orphanScanOverview.tooltip")}
        />
      </CardHeader>

      <CardContent className="p-0">
        <Accordion
          type="multiple"
          value={expandedInstances}
          onValueChange={setExpandedInstances}
          className="border-t"
        >
          {activeInstances.map((instance) => {
            const itemValue = String(instance.id)
            return (
              <InstanceOrphanScanItem
                key={instance.id}
                instance={instance}
                onConfigureInstance={onConfigureInstance}
                isExpanded={expandedInstances.includes(itemValue)}
                onToggle={() => {
                  if (expandedInstances.includes(itemValue)) {
                    setExpandedInstances(expandedInstances.filter((v) => v !== itemValue))
                  } else {
                    setExpandedInstances([...expandedInstances, itemValue])
                  }
                }}
              />
            )
          })}
        </Accordion>
      </CardContent>
    </Card>
  )
}
