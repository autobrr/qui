/*
 * Copyright (c) 2025-2026, s0up and the autobrr contributors.
 * SPDX-License-Identifier: GPL-2.0-or-later
 */

import { Button } from "@/components/ui/button"
import {
  DropdownMenu,
  DropdownMenuContent,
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
import { memo } from "react"
import { useTranslation } from "react-i18next"
import { CommandEntry } from "./CommandEntry"
import { bulkActionCommands } from "./bulk-actions/useBulkActionCommands"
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

  const commands = bulkActionCommands({ getActionTarget: () => actionTarget, pick, warm, canRun })
  const isDisabled = (id: BulkActionId) => !commands[id].canRun()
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
        <CommandEntry type="button" commands={commands} id="torrent.resume" label={t("managementBar.resume")}>
          <Play className="h-4 w-4" />
        </CommandEntry>
        <CommandEntry type="button" commands={commands} id="torrent.pause" label={t("managementBar.pause")}>
          <Pause className="h-4 w-4" />
        </CommandEntry>
        <CommandEntry
          type="button"
          commands={commands}
          id="torrent.recheck"
          label={asksFirst ? t("managementBar.forceRecheckDialog") : t("managementBar.forceRecheck")}
        >
          <CheckCircle className="h-4 w-4" />
        </CommandEntry>
        <CommandEntry
          type="button"
          commands={commands}
          id="torrent.reannounce"
          label={asksFirst ? t("managementBar.reannounceDialog") : t("managementBar.reannounce")}
        >
          <Radio className="h-4 w-4" />
        </CommandEntry>
        <CommandEntry
          type="button"
          commands={commands}
          id={seqDlAction}
          label={allSeqDlEnabled ? t("managementBar.sequentialDownload.disable") : t("managementBar.sequentialDownload.enable")}
        >
          <Blocks className="h-4 w-4" />
        </CommandEntry>
        <CommandEntry type="button" commands={commands} id="torrent.set-tags" label={t("managementBar.setTags")}>
          <Tag className="h-4 w-4" />
        </CommandEntry>
        <CommandEntry type="button" commands={commands} id="torrent.set-category" label={t("managementBar.setCategory")}>
          <Folder className="h-4 w-4" />
        </CommandEntry>
        <CommandEntry type="button" commands={commands} id="torrent.set-location" label={t("managementBar.setLocation")}>
          <FolderOpen className="h-4 w-4" />
        </CommandEntry>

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
            <CommandEntry type="dropdown" commands={commands} id="torrent.top-priority">
              <ChevronsUp className="h-4 w-4 mr-2" />
              {t("managementBar.topPriority")}{countSuffix}
            </CommandEntry>
            <CommandEntry type="dropdown" commands={commands} id="torrent.increase-priority">
              <ArrowUp className="h-4 w-4 mr-2" />
              {t("managementBar.increasePriority")}{countSuffix}
            </CommandEntry>
            <CommandEntry type="dropdown" commands={commands} id="torrent.decrease-priority">
              <ArrowDown className="h-4 w-4 mr-2" />
              {t("managementBar.decreasePriority")}{countSuffix}
            </CommandEntry>
            <CommandEntry type="dropdown" commands={commands} id="torrent.bottom-priority">
              <ChevronsDown className="h-4 w-4 mr-2" />
              {t("managementBar.bottomPriority")}{countSuffix}
            </CommandEntry>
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
            <CommandEntry type="dropdown" commands={commands} id="torrent.set-share-limits">
              <Sprout className="mr-2 h-4 w-4" />
              {t("managementBar.setShareLimit")}{countSuffix}
            </CommandEntry>
            <CommandEntry type="dropdown" commands={commands} id="torrent.set-speed-limits">
              <Gauge className="mr-2 h-4 w-4" />
              {t("managementBar.setSpeedLimit")}{countSuffix}
            </CommandEntry>
          </DropdownMenuContent>
        </DropdownMenu>

        <CommandEntry
          type="button"
          commands={commands}
          id={tmmAction}
          label={tmmMixed ? t("managementBar.tmm.enableMixed") : allTmmEnabled ? t("managementBar.tmm.disable") : t("managementBar.tmm.enable")}
        >
          <Settings2 className="h-4 w-4" />
        </CommandEntry>
        <CommandEntry
          type="button"
          commands={commands}
          id="torrent.delete"
          label={t("managementBar.delete")}
          destructive
        >
          <Trash2 className="h-4 w-4" />
        </CommandEntry>
      </div>
    </div>
  )
})
