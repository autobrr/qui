/*
 * Copyright (c) 2025-2026, s0up and the autobrr contributors.
 * SPDX-License-Identifier: GPL-2.0-or-later
 */

import { CheckCircle2, Clock, Loader2, XCircle } from "lucide-react"
import type { ReactNode } from "react"
import { useTranslation } from "react-i18next"

import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip"
import i18n from "@/i18n"
import { formatCount } from "@/lib/utils"
import type { DirScanRun, DirScanRunStatus } from "@/types"

function getRunDiscoveredFiles(run: DirScanRun): number {
  return run.filesFound + run.filesSkipped
}

function getRunFilesLabel(run: DirScanRun): string {
  return i18n.t("dirScan.eligible", { ns: "crossseed", count: run.filesFound, total: formatCount(run.filesFound) })
}

export function RunFilesBadge({ run }: { run: DirScanRun }) {
  const { t } = useTranslation("crossseed")
  const discovered = getRunDiscoveredFiles(run)
  const showDetails = discovered > run.filesFound

  if (!showDetails) {
    return <span className="text-muted-foreground">{getRunFilesLabel(run)}</span>
  }

  return (
    <Tooltip>
      <TooltipTrigger className="cursor-default text-muted-foreground">
        {getRunFilesLabel(run)}
      </TooltipTrigger>
      <TooltipContent>
        {t("dirScan.discovered", { count: discovered, total: formatCount(discovered), skipped: formatCount(run.filesSkipped) })}
      </TooltipContent>
    </Tooltip>
  )
}

export function DirectoryStatusBadge({ run }: { run: DirScanRun }) {
  const { t } = useTranslation("crossseed")
  const statusConfig: Record<DirScanRunStatus, { icon: ReactNode; color: string; label: string }> = {
    queued: { icon: <Clock className="size-3" />, color: "text-info", label: t("dirScan.statusLabels.queued") },
    scanning: { icon: <Loader2 className="size-3 animate-spin" />, color: "text-info", label: t("dirScan.statusLabels.scanning") },
    searching: { icon: <Loader2 className="size-3 animate-spin" />, color: "text-info", label: t("dirScan.statusLabels.searching") },
    injecting: { icon: <Loader2 className="size-3 animate-spin" />, color: "text-info", label: t("dirScan.statusLabels.injecting") },
    success: { icon: <CheckCircle2 className="size-3" />, color: "text-success", label: t("dirScan.statusLabels.success") },
    failed: { icon: <XCircle className="size-3" />, color: "text-destructive", label: t("dirScan.statusLabels.failed") },
    canceled: { icon: <Clock className="size-3" />, color: "text-warning", label: t("dirScan.statusLabels.canceled") },
  }

  const config = statusConfig[run.status]
  const hasStats = run.filesFound > 0 || run.filesSkipped > 0 || run.matchesFound > 0 || run.torrentsAdded > 0

  return (
    <div className={`flex items-center gap-1.5 text-xs ${config.color}`}>
      {config.icon}
      <span>
        {run.triggeredBy === "webhook" ? t("dirScan.webhookScanStatus", { status: config.label }) : config.label}
      </span>
      {hasStats && (
        <span className="inline-flex items-center gap-1">
          <span className="text-muted-foreground">(</span>
          <RunFilesBadge run={run} />
          <span className="text-muted-foreground">
            {run.filesSkipped > 0 ? `, ${t("dirScan.skipped", { count: run.filesSkipped })}` : ""}
            , {t("dirScan.matches", { count: run.matchesFound, total: formatCount(run.matchesFound) })}, {t("dirScan.added", { count: run.torrentsAdded })})
          </span>
        </span>
      )}
    </div>
  )
}
