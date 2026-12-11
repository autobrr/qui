/*
 * Copyright (c) 2026, s0up and the autobrr contributors.
 * SPDX-License-Identifier: GPL-2.0-or-later
 */

import { useCommandOwner } from "@/hooks/useCommandOwner"
import type { BulkActionCanRun, BulkActionPick } from "@/lib/bulk-actions"
import { TORRENT_ACTION_COMMANDS, type TorrentActionCommandId } from "@/lib/shortcuts/commands"
import type { CommandHandler, OwnerHandlers } from "@/lib/shortcuts/listener"
import type { ActionTarget } from "@/lib/torrent-selection"

function hasAllTorrentActionCommands(
  handlers: Partial<Record<TorrentActionCommandId, CommandHandler>>
): handlers is Record<TorrentActionCommandId, CommandHandler> {
  return TORRENT_ACTION_COMMANDS.every((command) => handlers[command.id] !== undefined)
}

function buildBulkActionHandlers(
  createHandler: (id: TorrentActionCommandId) => CommandHandler
): OwnerHandlers<"bulk-actions"> {
  const handlers: Partial<Record<TorrentActionCommandId, CommandHandler>> = {}
  for (const command of TORRENT_ACTION_COMMANDS) {
    handlers[command.id] = createHandler(command.id)
  }
  if (!hasAllTorrentActionCommands(handlers)) {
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
