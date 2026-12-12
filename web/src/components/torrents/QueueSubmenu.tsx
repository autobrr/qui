/*
 * Copyright (c) 2025-2026, s0up and the autobrr contributors.
 * SPDX-License-Identifier: GPL-2.0-or-later
 */

import { memo } from "react"
import {
  ContextMenuSub,
  ContextMenuSubTrigger,
  ContextMenuSubContent
} from "@/components/ui/context-menu"
import {
  DropdownMenuSub,
  DropdownMenuSubTrigger,
  DropdownMenuSubContent
} from "@/components/ui/dropdown-menu"
import { QUEUE_BULK_ACTION_IDS, type QueueBulkActionId } from "@/lib/bulk-actions"
import type { TorrentCommand } from "./bulk-actions/useBulkActionCommands"
import { CommandEntry } from "./CommandEntry"
import { List, ChevronsUp, ArrowUp, ArrowDown, ChevronsDown } from "lucide-react"
import { useTranslation } from "react-i18next"

interface QueueSubmenuProps {
  type: "context" | "dropdown"
  hashCount: number
  commands: Record<QueueBulkActionId, TorrentCommand>
}

export const QueueSubmenu = memo(function QueueSubmenu({
  type,
  hashCount,
  commands,
}: QueueSubmenuProps) {
  const { t } = useTranslation("torrents")
  const SubTrigger = type === "context" ? ContextMenuSubTrigger : DropdownMenuSubTrigger
  const Sub = type === "context" ? ContextMenuSub : DropdownMenuSub
  const SubContent = type === "context" ? ContextMenuSubContent : DropdownMenuSubContent
  const allDisabled = QUEUE_BULK_ACTION_IDS.every(id => !commands[id].canRun())

  return (
    <Sub>
      <SubTrigger disabled={allDisabled}>
        <List className="mr-4 h-4 w-4" />
        {t("queueSubmenu.queue")}
      </SubTrigger>
      <SubContent>
        <CommandEntry type={type} commands={commands} id="torrent.top-priority">
          <ChevronsUp className="mr-2 h-4 w-4" />
          {hashCount > 1 ? t("queueSubmenu.topPriorityBatch", { count: hashCount }) : t("queueSubmenu.topPriority")}
        </CommandEntry>
        <CommandEntry type={type} commands={commands} id="torrent.increase-priority">
          <ArrowUp className="mr-2 h-4 w-4" />
          {hashCount > 1 ? t("queueSubmenu.increasePriorityBatch", { count: hashCount }) : t("queueSubmenu.increasePriority")}
        </CommandEntry>
        <CommandEntry type={type} commands={commands} id="torrent.decrease-priority">
          <ArrowDown className="mr-2 h-4 w-4" />
          {hashCount > 1 ? t("queueSubmenu.decreasePriorityBatch", { count: hashCount }) : t("queueSubmenu.decreasePriority")}
        </CommandEntry>
        <CommandEntry type={type} commands={commands} id="torrent.bottom-priority">
          <ChevronsDown className="mr-2 h-4 w-4" />
          {hashCount > 1 ? t("queueSubmenu.bottomPriorityBatch", { count: hashCount }) : t("queueSubmenu.bottomPriority")}
        </CommandEntry>
      </SubContent>
    </Sub>
  )
})
