/*
 * Copyright (c) 2025-2026, s0up and the autobrr contributors.
 * SPDX-License-Identifier: GPL-2.0-or-later
 */

import { ChevronDown, Play, Settings2, Trash2, XCircle } from "lucide-react"
import { useState, type ReactNode } from "react"
import { useTranslation } from "react-i18next"
import { toast } from "sonner"

import { DirectoryStatusBadge } from "@/components/cross-seed/DirScanRunStatus"
import { CancelRunDialog } from "@/components/cross-seed/RunFooter"
import { Badge } from "@/components/ui/badge"
import { Button } from "@/components/ui/button"
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip"
import { TruncatedText } from "@/components/ui/truncated-text"
import { isRunActive, useCancelDirScan, useDirScanStatus, useTriggerDirScan } from "@/hooks/useDirScan"
import { useIncognito } from "@/lib/incognito"
import { dirScanRunState } from "@/lib/run-state"
import { cn, formatCount } from "@/lib/utils"
import type { DirScanDirectory, Instance } from "@/types"

interface DirectoryCardProps {
  directory: DirScanDirectory
  instances: Instance[]
  onEdit: (directory: DirScanDirectory) => void
  onDelete: (directory: DirScanDirectory) => void
  onSelect: (id: number | null) => void
  isSelected: boolean
  formatRelativeTime: (date: string | Date) => string
}

function IconAction({ label, reason, children }: { label: string; reason?: string; children: ReactNode }) {
  return (
    <Tooltip>
      <TooltipTrigger asChild>
        <span className={cn("inline-flex", reason && "cursor-not-allowed")}>{children}</span>
      </TooltipTrigger>
      <TooltipContent>{reason ?? label}</TooltipContent>
    </Tooltip>
  )
}

export function DirectoryCard({ directory, instances, onEdit, onDelete, onSelect, isSelected, formatRelativeTime }: DirectoryCardProps) {
  const { t } = useTranslation("crossseed")
  const incognito = useIncognito()
  const { data: status } = useDirScanStatus(directory.id)
  const triggerScan = useTriggerDirScan(directory.id)
  const cancelScan = useCancelDirScan(directory.id)
  const [confirmCancel, setConfirmCancel] = useState(false)

  const targetInstance = instances.find((instance) => instance.id === directory.targetInstanceId)
  const runs = status?.runs ?? []
  const activeRuns = runs.filter(isRunActive)
  const runState = dirScanRunState({
    directoryEnabled: directory.enabled,
    fullScanRunning: activeRuns.some((run) => run.triggeredBy !== "webhook"),
    startPending: triggerScan.isPending,
  }, t)
  const path = incognito.savePath(directory.path)

  const handleTrigger = () => {
    triggerScan.mutate(undefined, {
      onSuccess: () => toast.success(t("dirScan.toast.scanStarted")),
      onError: (error) => toast.error(t("dirScan.toast.scanStartFailed", { error: incognito.reason(error.message) })),
    })
  }

  const handleCancel = () => {
    cancelScan.mutate(undefined, {
      onSuccess: () => toast.success(t("dirScan.toast.scanCanceled")),
      onError: (error) => toast.error(t("dirScan.toast.scanCancelFailed", { error: incognito.reason(error.message) })),
    })
  }

  const toggle = () => onSelect(isSelected ? null : directory.id)
  const scanLabel = t("dirScan.actions.scanNow")

  return (
    <div
      className={cn("rounded-lg border p-4 transition-colors cursor-pointer", isSelected ? "border-primary bg-primary/5" : "hover:border-muted-foreground/50")}
      onClick={toggle}
    >
      <div className="grid grid-cols-[1fr_auto] items-start gap-4">
        <div className="min-w-0 space-y-2">
          <div className="flex min-w-0 items-center gap-2">
            <TruncatedText className="min-w-0 font-mono text-sm">{path}</TruncatedText>
            {!directory.enabled && (
              <Badge variant="secondary">
                {t("dirScan.disabled")}
              </Badge>
            )}
          </div>
          <div className="flex flex-wrap gap-x-4 gap-y-1 text-xs text-muted-foreground">
            <span>{targetInstance?.name ? t("dirScan.target", { name: targetInstance.name }) : t("dirScan.targetUnknown")}</span>
            <span>{t("dirScan.interval", { minutes: formatCount(directory.scanIntervalMinutes) })}</span>
            {directory.category && <span>{t("dirScan.category", { category: incognito.category(directory.category) })}</span>}
            {directory.lastScanAt && (
              <span>{t("dirScan.lastScan", { time: formatRelativeTime(directory.lastScanAt) })}</span>
            )}
          </div>
          {runs.map((run) => (
            <DirectoryStatusBadge key={run.id} run={run} />
          ))}
          <Button
            variant="ghost"
            size="xs"
            aria-expanded={isSelected}
            onClick={(event) => {
              event.stopPropagation()
              toggle()
            }}
          >
            <ChevronDown className={cn("transition-transform", isSelected && "rotate-180")} />
            {t(isSelected ? "dirScan.actions.hideRuns" : "dirScan.actions.showRuns")}
          </Button>
        </div>
        <div className="flex items-center gap-2" onClick={(event) => event.stopPropagation()}>
          {activeRuns.length > 0 && (
            <IconAction label={t("dirScan.actions.cancelScan")}>
              <Button variant="outline" size="sm" aria-label={t("dirScan.actions.cancelScan")} onClick={() => setConfirmCancel(true)} pending={cancelScan.isPending}>
                <XCircle className="size-4" />
              </Button>
            </IconAction>
          )}
          {runState.kind !== "running" && (
            <IconAction label={scanLabel} reason={runState.kind === "blocked" ? runState.reason : undefined}>
              <Button variant="outline" size="sm" aria-label={scanLabel} onClick={handleTrigger} pending={triggerScan.isPending} disabled={runState.kind === "blocked"}>
                <Play className="size-4" />
              </Button>
            </IconAction>
          )}
          <IconAction label={t("dirScan.actions.edit")}>
            <Button variant="ghost" size="sm" aria-label={t("dirScan.actions.edit")} onClick={() => onEdit(directory)}>
              <Settings2 className="size-4" />
            </Button>
          </IconAction>
          <IconAction label={t("dirScan.actions.delete")}>
            <Button variant="ghost" size="sm" aria-label={t("dirScan.actions.delete")} onClick={() => onDelete(directory)}>
              <Trash2 className="size-4 text-destructive" />
            </Button>
          </IconAction>
        </div>
      </div>
      <div onClick={(event) => event.stopPropagation()}>
        <CancelRunDialog
          open={confirmCancel}
          onOpenChange={setConfirmCancel}
          onCancel={handleCancel}
          title={t("dirScan.cancelDialog.title")}
          description={t("dirScan.cancelDialog.description", { path })}
        />
      </div>
    </div>
  )
}
