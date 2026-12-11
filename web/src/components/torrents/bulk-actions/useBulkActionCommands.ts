/*
 * Copyright (c) 2026, s0up and the autobrr contributors.
 * SPDX-License-Identifier: GPL-2.0-or-later
 */

import { useCommandOwner } from "@/hooks/useCommandOwner"
import { BULK_ACTION_IDS, type BulkActionCanRun, type BulkActionId, type BulkActionPick } from "@/lib/bulk-actions"
import type { CommandHandler, OwnerHandlers } from "@/lib/shortcuts/listener"
import type { ActionTarget } from "@/lib/torrent-selection"

function hasAllBulkActionCommands(
  handlers: Partial<Record<BulkActionId, CommandHandler>>
): handlers is Record<BulkActionId, CommandHandler> {
  return BULK_ACTION_IDS.every((id) => handlers[id] !== undefined)
}

function buildBulkActionHandlers(
  createHandler: (id: BulkActionId) => CommandHandler
): OwnerHandlers<"bulk-actions"> {
  const handlers: Partial<Record<BulkActionId, CommandHandler>> = {}
  for (const id of BULK_ACTION_IDS) {
    handlers[id] = createHandler(id)
  }
  if (!hasAllBulkActionCommands(handlers)) {
    throw new Error("Torrent action command list is incomplete")
  }
  return handlers
}

interface BulkActionCommandsOptions {
  readonly onTorrentList: boolean
  readonly getActionTarget: () => ActionTarget | undefined
  readonly canRun: BulkActionCanRun
  readonly pick: (pick: BulkActionPick) => void
}

export function useBulkActionCommands({ onTorrentList, getActionTarget, canRun, pick }: BulkActionCommandsOptions): void {
  const handlers = buildBulkActionHandlers((id) => ({
    canRun: () => {
      const target = getActionTarget()
      return target !== undefined && canRun(id, target).canRun
    },
    run: () => pick(id),
  }))

  useCommandOwner("bulk-actions", handlers, onTorrentList)
}
