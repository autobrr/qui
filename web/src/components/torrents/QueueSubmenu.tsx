/*
 * Copyright (c) 2025-2026, s0up and the autobrr contributors.
 * SPDX-License-Identifier: GPL-2.0-or-later
 */

import { memo } from "react"
import {
  ContextMenuSub,
  ContextMenuSubTrigger,
  ContextMenuSubContent,
  ContextMenuItem
} from "@/components/ui/context-menu"
import {
  DropdownMenuSub,
  DropdownMenuSubTrigger,
  DropdownMenuSubContent,
  DropdownMenuItem
} from "@/components/ui/dropdown-menu"
import { QUEUE_BULK_ACTION_IDS, type BulkActionCanRun, type QueueBulkActionId } from "@/lib/bulk-actions"
import type { ActionTarget } from "@/lib/torrent-selection"
import { List, ChevronsUp, ArrowUp, ArrowDown, ChevronsDown } from "lucide-react"
import { useTranslation } from "react-i18next"

interface QueueSubmenuProps {
  type: "context" | "dropdown"
  hashCount: number
  actionTarget: ActionTarget
  canRun: BulkActionCanRun
  onQueueAction: (action: QueueBulkActionId) => void
}

export const QueueSubmenu = memo(function QueueSubmenu({
  type,
  hashCount,
  actionTarget,
  canRun,
  onQueueAction,
}: QueueSubmenuProps) {
  const { t } = useTranslation("torrents")
  const SubTrigger = type === "context" ? ContextMenuSubTrigger : DropdownMenuSubTrigger
  const Sub = type === "context" ? ContextMenuSub : DropdownMenuSub
  const SubContent = type === "context" ? ContextMenuSubContent : DropdownMenuSubContent
  const MenuItem = type === "context" ? ContextMenuItem : DropdownMenuItem

  const isDisabled = (id: QueueBulkActionId) => !canRun(id, actionTarget).canRun
  const allDisabled = QUEUE_BULK_ACTION_IDS.every(isDisabled)

  return (
    <Sub>
      <SubTrigger disabled={allDisabled}>
        <List className="mr-4 h-4 w-4" />
        {t("queueSubmenu.queue")}
      </SubTrigger>
      <SubContent>
        <MenuItem
          onClick={() => onQueueAction("torrent.top-priority")}
          disabled={isDisabled("torrent.top-priority")}
        >
          <ChevronsUp className="mr-2 h-4 w-4" />
          {hashCount > 1 ? t("queueSubmenu.topPriorityBatch", { count: hashCount }) : t("queueSubmenu.topPriority")}
        </MenuItem>
        <MenuItem
          onClick={() => onQueueAction("torrent.increase-priority")}
          disabled={isDisabled("torrent.increase-priority")}
        >
          <ArrowUp className="mr-2 h-4 w-4" />
          {hashCount > 1 ? t("queueSubmenu.increasePriorityBatch", { count: hashCount }) : t("queueSubmenu.increasePriority")}
        </MenuItem>
        <MenuItem
          onClick={() => onQueueAction("torrent.decrease-priority")}
          disabled={isDisabled("torrent.decrease-priority")}
        >
          <ArrowDown className="mr-2 h-4 w-4" />
          {hashCount > 1 ? t("queueSubmenu.decreasePriorityBatch", { count: hashCount }) : t("queueSubmenu.decreasePriority")}
        </MenuItem>
        <MenuItem
          onClick={() => onQueueAction("torrent.bottom-priority")}
          disabled={isDisabled("torrent.bottom-priority")}
        >
          <ChevronsDown className="mr-2 h-4 w-4" />
          {hashCount > 1 ? t("queueSubmenu.bottomPriorityBatch", { count: hashCount }) : t("queueSubmenu.bottomPriority")}
        </MenuItem>
      </SubContent>
    </Sub>
  )
})
