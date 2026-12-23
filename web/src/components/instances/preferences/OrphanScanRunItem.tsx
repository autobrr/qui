/*
 * Copyright (c) 2025-2026, s0up and the autobrr contributors.
 * SPDX-License-Identifier: GPL-2.0-or-later
 */

import { CopyButton } from "@/components/ui/copy-button"
import { Badge } from "@/components/ui/badge"
import { Collapsible, CollapsibleContent, CollapsibleTrigger } from "@/components/ui/collapsible"
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip"
import { getOrphanScanStatusBadge } from "@/components/instances/preferences/orphan-scan-status"
import { useOrphanScanRunPaths } from "@/hooks/useOrphanScan"
import { useIncognito } from "@/lib/incognito"
import { cn, formatBytes } from "@/lib/utils"
import { formatRelativeTime } from "@/lib/dateTimeUtils"
import type { OrphanScanProgress, OrphanScanRun } from "@/types"
import { AlertTriangle, ChevronDown as ChevronDownIcon } from "lucide-react"
import { useState } from "react"
import { useTranslation } from "react-i18next"

function ScanStage({ progress }: { progress: OrphanScanProgress }) {
  const { t, i18n } = useTranslation("instances")
  const formatCount = new Intl.NumberFormat(i18n.resolvedLanguage ?? i18n.language)
  switch (progress.stage) {
    case "torrents":
      return <span>{t("preferences.orphanScanOverview.progressTorrents")}</span>
    case "walking":
      return (
        <>
          <span>{t("preferences.orphanScanOverview.progressWalking", { current: Math.min(progress.rootsDone + 1, progress.rootsTotal), total: progress.rootsTotal })}</span>
          <span>{t("preferences.orphanScanOverview.progressFilesSeen", { count: progress.filesSeen, files: formatCount.format(progress.filesSeen) })}</span>
          <span>{t("preferences.orphanScanOverview.progressOrphans", { count: progress.orphansFound, orphans: formatCount.format(progress.orphansFound) })}</span>
        </>
      )
    case "checking":
      return <span>{t("preferences.orphanScanOverview.progressChecking")}</span>
    case "saving":
      return <span>{t("preferences.orphanScanOverview.progressSaving")}</span>
  }
}

function RunProgress({ run }: { run: OrphanScanRun }) {
  const { t } = useTranslation("instances")
  if (run.status === "pending" || run.status === "scanning") {
    if (run.progress) {
      return <ScanStage progress={run.progress} />
    }
    return <span>{t("preferences.orphanScanOverview.scanningPaths", { count: run.scanPathCount })}</span>
  }
  if (run.status === "deleting") {
    return <span>{t("preferences.orphanScanOverview.deletingItems", { count: run.filesFound })}</span>
  }
  return null
}

function RunPaths({ title, copyLabel, paths, failed }: { title: string; copyLabel: string; paths?: string[]; failed: boolean }) {
  const { t } = useTranslation("instances")
  const incognito = useIncognito()
  const box = paths
    ? { className: "font-mono", text: paths.map(incognito.savePath).join("\n") }
    : failed
      ? { className: "text-destructive", text: t("preferences.orphanScanOverview.scanPathsLoadFailed") }
      : { className: "text-muted-foreground", text: t("preferences.orphanScanOverview.scanPathsLoading") }
  return (
    <div className="space-y-1.5">
      <div className="flex items-center justify-between">
        <p className="text-xs font-medium text-muted-foreground">{title}</p>
        {paths && <CopyButton value={paths.join("\n")} label={copyLabel} className="h-7 w-7 opacity-60 hover:opacity-100" />}
      </div>
      <div className={cn("p-3 rounded-md border bg-muted/40 text-xs whitespace-pre-wrap break-all max-h-48 overflow-y-auto", box.className)}>
        {box.text}
      </div>
    </div>
  )
}

export function OrphanScanRunItem({ run }: { run: OrphanScanRun }) {
  const { t } = useTranslation("instances")
  const incognito = useIncognito()
  const statusBadge = getOrphanScanStatusBadge(run, t)
  const hasError = !!run.errorMessage
  const hasScanPaths = run.scanPathCount > 0
  const hasLinkBaseDirs = run.linkBaseDirCount > 0
  const hasDetails = hasError || hasScanPaths || hasLinkBaseDirs
  const [opened, setOpened] = useState(false)
  const pathsQuery = useOrphanScanRunPaths(run, opened && (hasScanPaths || hasLinkBaseDirs))

  const hasWarning = run.status === "completed" && hasError && !run.partial
  const kept = run.status === "completed" && run.filesKept > 0
  const deleted = run.status === "completed" && run.filesFound > 0 && (!kept || run.filesDeleted + run.foldersDeleted > 0)
  const hasResult = deleted || kept || run.status === "pending" || run.status === "scanning" || run.status === "deleting"

  const rowContent = (
    <div className="p-3 flex items-center gap-3">
      <div className="flex flex-1 min-w-0 flex-wrap items-center justify-between gap-x-3 gap-y-1">
        <div className="flex items-center gap-3">
          <Badge variant={statusBadge.variant}>{statusBadge.label}</Badge>
          {hasWarning && (
            <Tooltip>
              <TooltipTrigger asChild openOnTap>
                <AlertTriangle className="h-3.5 w-3.5 text-warning" />
              </TooltipTrigger>
              <TooltipContent>
                <p>{t("preferences.orphanScanOverview.partialFailureExpand")}</p>
              </TooltipContent>
            </Tooltip>
          )}
          <span className="text-xs text-muted-foreground capitalize">{run.triggeredBy}</span>
        </div>
        {hasResult && (
          <div className="order-last flex basis-full flex-wrap items-center gap-x-3 gap-y-1 text-xs text-muted-foreground sm:order-none sm:basis-auto sm:flex-1 sm:justify-end">
            <RunProgress run={run} />
            {deleted && (
              <span>
                {t("preferences.orphanScanOverview.deletedStats", {
                  deleted: [
                    ...run.filesDeleted > 0 || run.foldersDeleted === 0 ? [t("preferences.orphanScanOverview.deletedFiles", { count: run.filesDeleted })] : [],
                    ...run.foldersDeleted > 0 ? [t("preferences.orphanScanOverview.deletedDirs", { count: run.foldersDeleted })] : [],
                  ].join(t("preferences.orphanScanOverview.deletedSeparator")),
                  size: formatBytes(run.bytesReclaimed).replace(" ", "\u00a0"),
                })}
              </span>
            )}
            {kept && <span>{t("preferences.orphanScanOverview.keptFiles", { count: run.filesKept })}</span>}
          </div>
        )}
        <div className="ml-auto flex items-center gap-x-3 text-xs text-muted-foreground">
          {(run.status === "completed" || run.status === "preview_ready") && run.filesFound === 0 && !run.partial && !hasError && (
            <span>{t("preferences.orphanScanOverview.zeroOrphans")}</span>
          )}
          {run.startedAt && (
            <span className="whitespace-nowrap">{formatRelativeTime(run.startedAt)}</span>
          )}
        </div>
      </div>
      {hasDetails && (
        <ChevronDownIcon className="h-4 w-4 shrink-0 text-muted-foreground transition-transform duration-200 group-data-[state=open]:rotate-180" />
      )}
    </div>
  )

  if (!hasDetails) {
    return <div>{rowContent}</div>
  }

  return (
    <Collapsible className="group" onOpenChange={(open) => open && setOpened(true)}>
      <CollapsibleTrigger className="w-full text-left cursor-pointer hover:bg-muted/50 transition-colors">
        {rowContent}
      </CollapsibleTrigger>
      <CollapsibleContent>
        <div className="px-3 pb-3 pt-0 space-y-3">
          {hasError && (
            <div className={cn(
              "relative p-3 rounded-md text-sm font-mono whitespace-pre-wrap break-all border",
              run.status === "failed" ? "bg-destructive/10 text-destructive border-destructive/20" : "bg-warning/10 text-warning border-warning/20"
            )}>
              <CopyButton value={run.errorMessage ?? ""} label={t("preferences.orphanScanOverview.errorMessage")} className="absolute top-1 right-1 h-7 w-7 opacity-60 hover:opacity-100" />
              {incognito.reason(run.errorMessage ?? "")}
            </div>
          )}
          {hasScanPaths && (
            <RunPaths
              title={t("preferences.orphanScanOverview.scannedPaths", { total: run.scanPathCount })}
              copyLabel={t("preferences.orphanScanOverview.scanPaths")}
              paths={pathsQuery.data?.scanPaths}
              failed={pathsQuery.isError}
            />
          )}
          {hasLinkBaseDirs && (
            <RunPaths
              title={t("preferences.orphanScanOverview.linkBaseDirsTotal", { total: run.linkBaseDirCount })}
              copyLabel={t("preferences.orphanScanOverview.linkBaseDirs")}
              paths={pathsQuery.isPlaceholderData ? undefined : pathsQuery.data?.linkBaseDirs}
              failed={pathsQuery.isError}
            />
          )}
        </div>
      </CollapsibleContent>
    </Collapsible>
  )
}
