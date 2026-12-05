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
import type { ActionTarget } from "@/lib/torrent-selection"
import { formatCount } from "@/lib/utils"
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
import { memo, useCallback, type ReactNode } from "react"
import { useTranslation } from "react-i18next"
import { TORRENT_ACTIONS } from "./bulk-actions/bulk-action-requests"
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
  const { pick, warm, isPending } = useBulkActions()

  const handleQueueAction = useCallback((action: "topPriority" | "increasePriority" | "decreasePriority" | "bottomPriority") => {
    pick({ action })
  }, [pick])

  const hasSelection = selectionCount > 0 || isAllSelected

  if (!hasActionScope || !hasSelection) {
    return null
  }

  const seqDlStates = selectedTorrents.map(torrent => torrent.seq_dl)
  const allSeqDlEnabled = seqDlStates.length > 0 && seqDlStates.every(state => state === true)
  const tmmStates = selectedTorrents.map(torrent => torrent.auto_tmm)
  const allTmmEnabled = tmmStates.length > 0 && tmmStates.every(state => state === true)
  const tmmMixed = tmmStates.length > 0 && !tmmStates.every(state => state === allTmmEnabled)
  const asksFirst = selectionCount > 1
  const countSuffix = selectionCount > 1 ? ` (${formatCount(selectionCount)})` : ""

  return (
    <div
      className="flex items-center h-9 dark:bg-input/30 border border-input rounded-md mr-2 px-3 py-2 gap-3 shadow-xs transition-all duration-200"
      role="toolbar"
      aria-label={t("managementBar.ariaLabel", { count: selectionCount })}
    >
      <div className="flex items-center gap-3 flex-shrink-0 min-w-0 lg:@max-[52rem]/header:hidden">
        <span className="text-xs text-muted-foreground whitespace-nowrap lg:@max-[70rem]/header:hidden">
          {t("statusBar.selected", { selected: formatCount(selectionCount) })}
        </span>
        <span aria-hidden="true" className="hidden text-xs text-muted-foreground lg:@max-[70rem]/header:inline">
          {formatCount(selectionCount)}
        </span>
      </div>

      <div className="flex items-center gap-1">
        <BarButton label={t("managementBar.resume")} onClick={() => pick({ action: TORRENT_ACTIONS.RESUME })}>
          <Play className="h-4 w-4" />
        </BarButton>
        <BarButton label={t("managementBar.pause")} onClick={() => pick({ action: TORRENT_ACTIONS.PAUSE })}>
          <Pause className="h-4 w-4" />
        </BarButton>
        <BarButton
          label={asksFirst ? t("managementBar.forceRecheckDialog") : t("managementBar.forceRecheck")}
          onClick={() => pick({ action: TORRENT_ACTIONS.RECHECK })}
        >
          <CheckCircle className="h-4 w-4" />
        </BarButton>
        <BarButton
          label={asksFirst ? t("managementBar.reannounceDialog") : t("managementBar.reannounce")}
          onClick={() => pick({ action: TORRENT_ACTIONS.REANNOUNCE })}
        >
          <Radio className="h-4 w-4" />
        </BarButton>
        <BarButton
          label={allSeqDlEnabled ? t("managementBar.sequentialDownload.disable") : t("managementBar.sequentialDownload.enable")}
          onClick={() => pick({ action: TORRENT_ACTIONS.TOGGLE_SEQUENTIAL_DOWNLOAD, enable: !allSeqDlEnabled })}
        >
          <Blocks className="h-4 w-4" />
        </BarButton>
        <BarButton label={t("managementBar.setTags")} onClick={() => pick({ action: "setTags" })} onIntent={() => warm("setTags")}>
          <Tag className="h-4 w-4" />
        </BarButton>
        <BarButton label={t("managementBar.setCategory")} onClick={() => pick({ action: "setCategory" })}>
          <Folder className="h-4 w-4" />
        </BarButton>
        <BarButton label={t("managementBar.setLocation")} onClick={() => pick({ action: "setLocation" })} disabled={isPending}>
          <FolderOpen className="h-4 w-4" />
        </BarButton>

        <DropdownMenu>
          <Tooltip>
            <TooltipTrigger asChild>
              <DropdownMenuTrigger asChild>
                <Button variant="ghost" size="sm" aria-label={t("managementBar.queuePriority")}>
                  <List className="h-4 w-4" />
                </Button>
              </DropdownMenuTrigger>
            </TooltipTrigger>
            <TooltipContent>{t("managementBar.queuePriority")}</TooltipContent>
          </Tooltip>
          <DropdownMenuContent align="center">
            <DropdownMenuItem onClick={() => handleQueueAction("topPriority")}>
              <ChevronsUp className="h-4 w-4 mr-2" />
              {t("managementBar.topPriority")}{countSuffix}
            </DropdownMenuItem>
            <DropdownMenuItem onClick={() => handleQueueAction("increasePriority")}>
              <ArrowUp className="h-4 w-4 mr-2" />
              {t("managementBar.increasePriority")}{countSuffix}
            </DropdownMenuItem>
            <DropdownMenuItem onClick={() => handleQueueAction("decreasePriority")}>
              <ArrowDown className="h-4 w-4 mr-2" />
              {t("managementBar.decreasePriority")}{countSuffix}
            </DropdownMenuItem>
            <DropdownMenuItem onClick={() => handleQueueAction("bottomPriority")}>
              <ChevronsDown className="h-4 w-4 mr-2" />
              {t("managementBar.bottomPriority")}{countSuffix}
            </DropdownMenuItem>
          </DropdownMenuContent>
        </DropdownMenu>

        <DropdownMenu>
          <Tooltip>
            <TooltipTrigger asChild>
              <DropdownMenuTrigger asChild>
                <Button variant="ghost" size="sm" aria-label={t("managementBar.limits")}>
                  <Share2 className="h-4 w-4" />
                </Button>
              </DropdownMenuTrigger>
            </TooltipTrigger>
            <TooltipContent>{t("managementBar.limits")}</TooltipContent>
          </Tooltip>
          <DropdownMenuContent>
            <DropdownMenuItem onClick={() => pick({ action: "setShareLimit" })}>
              <Sprout className="mr-2 h-4 w-4" />
              {t("managementBar.setShareLimit")}{countSuffix}
            </DropdownMenuItem>
            <DropdownMenuItem onClick={() => pick({ action: "setSpeedLimits" })}>
              <Gauge className="mr-2 h-4 w-4" />
              {t("managementBar.setSpeedLimit")}{countSuffix}
            </DropdownMenuItem>
          </DropdownMenuContent>
        </DropdownMenu>

        <BarButton
          label={tmmMixed ? t("managementBar.tmm.enableMixed") : allTmmEnabled ? t("managementBar.tmm.disable") : t("managementBar.tmm.enable")}
          onClick={() => pick({ action: TORRENT_ACTIONS.TOGGLE_AUTO_TMM, enable: !allTmmEnabled })}
        >
          <Settings2 className="h-4 w-4" />
        </BarButton>
        <BarButton
          label={t("managementBar.delete")}
          onClick={() => pick({ action: TORRENT_ACTIONS.DELETE })}
          onIntent={() => warm("delete")}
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
