/*
 * Copyright (c) 2025-2026, s0up and the autobrr contributors.
 * SPDX-License-Identifier: GPL-2.0-or-later
 */

import { Button } from "@/components/ui/button"
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger
} from "@/components/ui/dropdown-menu"
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip"
import { QUEUE_BULK_ACTION_IDS, type BulkActionId } from "@/lib/bulk-actions"
import type { ActionTarget } from "@/lib/torrent-selection"
import {
  ArrowDown,
  ArrowUp,
  Blocks,
  CheckCircle,
  ChevronsDown,
  ChevronsUp,
  Folder,
  FolderOpen,
  Gauge,
  List,
  Pause,
  Play,
  Radio,
  Settings2,
  Share2,
  Sprout,
  Tag,
  Trash2
} from "lucide-react"
import { memo, type ReactNode } from "react"
import { useTranslation } from "react-i18next"
import { useBulkActions } from "./bulk-actions/bulk-actions-context"

interface TorrentManagementBarProps {
  instanceId?: number
  actionTarget: ActionTarget
}

export const TorrentManagementBar = memo(function TorrentManagementBar({
  instanceId,
  actionTarget,
}: TorrentManagementBarProps) {
  const { t } = useTranslation("torrents")
  const { count: selectionCount, previewTorrents: selectedTorrents } = actionTarget
  const isAllSelected = actionTarget.kind === "selectAll"
  const hasActionScope = typeof instanceId === "number" && instanceId >= 0
  const { pick, warm, canRun } = useBulkActions()

  const hasSelection = selectionCount > 0 || isAllSelected

  if (!hasActionScope || !hasSelection) {
    return null
  }

  const isDisabled = (id: BulkActionId) => !canRun(id, actionTarget).canRun
  const seqDlStates = selectedTorrents.map(torrent => torrent.seq_dl)
  const allSeqDlEnabled = seqDlStates.length > 0 && seqDlStates.every(state => state === true)
  const seqDlAction: BulkActionId = allSeqDlEnabled ? "torrent.sequential-download-off" : "torrent.sequential-download-on"
  const tmmStates = selectedTorrents.map(torrent => torrent.auto_tmm)
  const allTmmEnabled = tmmStates.length > 0 && tmmStates.every(state => state === true)
  const tmmMixed = tmmStates.length > 0 && !tmmStates.every(state => state === allTmmEnabled)
  const tmmAction: BulkActionId = allTmmEnabled ? "torrent.auto-tmm-off" : "torrent.auto-tmm-on"
  const asksFirst = selectionCount > 1
  const countSuffix = selectionCount > 1 ? ` (${selectionCount})` : ""
  const queueDisabled = QUEUE_BULK_ACTION_IDS.every(isDisabled)
  const limitsDisabled = isDisabled("torrent.set-share-limits") && isDisabled("torrent.set-speed-limits")

  return (
    <div
      className="flex items-center h-9 dark:bg-input/30 border border-input rounded-md mr-2 px-3 py-2 gap-3 shadow-xs transition-all duration-200"
      role="toolbar"
      aria-label={t("managementBar.ariaLabel", { count: selectionCount })}
    >
      <div className="flex items-center gap-3 flex-shrink-0 min-w-0 lg:@max-[52rem]/header:hidden">
        <span className="text-xs text-muted-foreground whitespace-nowrap lg:@max-[70rem]/header:hidden">
          {t("statusBar.selected", { count: selectionCount })}
        </span>
        <span aria-hidden="true" className="hidden text-xs text-muted-foreground lg:@max-[70rem]/header:inline">
          {selectionCount}
        </span>
      </div>

      <div className="flex items-center gap-1">
        <BarButton label={t("managementBar.resume")} onClick={() => pick("torrent.resume")} disabled={isDisabled("torrent.resume")}>
          <Play className="h-4 w-4" />
        </BarButton>
        <BarButton label={t("managementBar.pause")} onClick={() => pick("torrent.pause")} disabled={isDisabled("torrent.pause")}>
          <Pause className="h-4 w-4" />
        </BarButton>
        <BarButton
          label={asksFirst ? t("managementBar.forceRecheckDialog") : t("managementBar.forceRecheck")}
          onClick={() => pick("torrent.recheck")}
          disabled={isDisabled("torrent.recheck")}
        >
          <CheckCircle className="h-4 w-4" />
        </BarButton>
        <BarButton
          label={asksFirst ? t("managementBar.reannounceDialog") : t("managementBar.reannounce")}
          onClick={() => pick("torrent.reannounce")}
          disabled={isDisabled("torrent.reannounce")}
        >
          <Radio className="h-4 w-4" />
        </BarButton>
        <BarButton
          label={allSeqDlEnabled ? t("managementBar.sequentialDownload.disable") : t("managementBar.sequentialDownload.enable")}
          onClick={() => pick(seqDlAction)}
          disabled={isDisabled(seqDlAction)}
        >
          <Blocks className="h-4 w-4" />
        </BarButton>
        <BarButton label={t("managementBar.setTags")} onClick={() => pick("torrent.set-tags")} onIntent={() => warm("setTags")} disabled={isDisabled("torrent.set-tags")}>
          <Tag className="h-4 w-4" />
        </BarButton>
        <BarButton label={t("managementBar.setCategory")} onClick={() => pick("torrent.set-category")} disabled={isDisabled("torrent.set-category")}>
          <Folder className="h-4 w-4" />
        </BarButton>
        <BarButton label={t("managementBar.setLocation")} onClick={() => pick("torrent.set-location")} disabled={isDisabled("torrent.set-location")}>
          <FolderOpen className="h-4 w-4" />
        </BarButton>

        <DropdownMenu>
          <Tooltip>
            <TooltipTrigger asChild>
              <DropdownMenuTrigger asChild>
                <Button variant="ghost" size="sm" aria-label={t("managementBar.queuePriority")} disabled={queueDisabled}>
                  <List className="h-4 w-4" />
                </Button>
              </DropdownMenuTrigger>
            </TooltipTrigger>
            <TooltipContent>{t("managementBar.queuePriority")}</TooltipContent>
          </Tooltip>
          <DropdownMenuContent align="center">
            <DropdownMenuItem onClick={() => pick("torrent.top-priority")} disabled={isDisabled("torrent.top-priority")}>
              <ChevronsUp className="h-4 w-4 mr-2" />
              {t("managementBar.topPriority")}{countSuffix}
            </DropdownMenuItem>
            <DropdownMenuItem onClick={() => pick("torrent.increase-priority")} disabled={isDisabled("torrent.increase-priority")}>
              <ArrowUp className="h-4 w-4 mr-2" />
              {t("managementBar.increasePriority")}{countSuffix}
            </DropdownMenuItem>
            <DropdownMenuItem onClick={() => pick("torrent.decrease-priority")} disabled={isDisabled("torrent.decrease-priority")}>
              <ArrowDown className="h-4 w-4 mr-2" />
              {t("managementBar.decreasePriority")}{countSuffix}
            </DropdownMenuItem>
            <DropdownMenuItem onClick={() => pick("torrent.bottom-priority")} disabled={isDisabled("torrent.bottom-priority")}>
              <ChevronsDown className="h-4 w-4 mr-2" />
              {t("managementBar.bottomPriority")}{countSuffix}
            </DropdownMenuItem>
          </DropdownMenuContent>
        </DropdownMenu>

        <DropdownMenu>
          <Tooltip>
            <TooltipTrigger asChild>
              <DropdownMenuTrigger asChild>
                <Button variant="ghost" size="sm" aria-label={t("managementBar.limits")} disabled={limitsDisabled}>
                  <Share2 className="h-4 w-4" />
                </Button>
              </DropdownMenuTrigger>
            </TooltipTrigger>
            <TooltipContent>{t("managementBar.limits")}</TooltipContent>
          </Tooltip>
          <DropdownMenuContent>
            <DropdownMenuItem onClick={() => pick("torrent.set-share-limits")} disabled={isDisabled("torrent.set-share-limits")}>
              <Sprout className="mr-2 h-4 w-4" />
              {t("managementBar.setShareLimit")}{countSuffix}
            </DropdownMenuItem>
            <DropdownMenuItem onClick={() => pick("torrent.set-speed-limits")} disabled={isDisabled("torrent.set-speed-limits")}>
              <Gauge className="mr-2 h-4 w-4" />
              {t("managementBar.setSpeedLimit")}{countSuffix}
            </DropdownMenuItem>
          </DropdownMenuContent>
        </DropdownMenu>

        <BarButton
          label={tmmMixed ? t("managementBar.tmm.enableMixed") : allTmmEnabled ? t("managementBar.tmm.disable") : t("managementBar.tmm.enable")}
          onClick={() => pick(tmmAction)}
          disabled={isDisabled(tmmAction)}
        >
          <Settings2 className="h-4 w-4" />
        </BarButton>
        <BarButton
          label={t("managementBar.delete")}
          onClick={() => pick("torrent.delete")}
          onIntent={() => warm("delete")}
          disabled={isDisabled("torrent.delete")}
          className="text-destructive hover:text-destructive"
        >
          <Trash2 className="h-4 w-4" />
        </BarButton>
      </div>
    </div>
  )
})

function BarButton({ label, onClick, onIntent, disabled, className, children }: {
  label: string
  onClick: () => void
  onIntent?: () => void
  disabled?: boolean
  className?: string
  children: ReactNode
}) {
  return (
    <Tooltip>
      <TooltipTrigger asChild>
        <Button
          variant="ghost"
          size="sm"
          onClick={onClick}
          onPointerEnter={onIntent}
          onPointerDown={onIntent}
          onFocus={onIntent}
          disabled={disabled}
          aria-label={label}
          className={className}
        >
          {children}
        </Button>
      </TooltipTrigger>
      <TooltipContent>{label}</TooltipContent>
    </Tooltip>
  )
}
