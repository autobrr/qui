/*
 * Copyright (c) 2026, s0up and the autobrr contributors.
 * SPDX-License-Identifier: GPL-2.0-or-later
 */

import { useCommandOwner } from "@/hooks/useCommandOwner"
import { BULK_ACTION_IDS, type BulkActionAvailability, type BulkActionCanRun, type BulkActionId, type BulkActionPick } from "@/lib/bulk-actions"
import type { CommandHandler } from "@/lib/shortcuts/listener"
import { EMPTY_ACTION_TARGET, type ActionTarget } from "@/lib/torrent-selection"
import { prefetchShareSettings } from "../share-prefetch"
import type { BulkWarmAction } from "./bulk-action-state"

export interface TorrentCommand extends CommandHandler {
  readonly availability: BulkActionAvailability
  readonly warm?: { pointer: "down" | "enter"; run: () => void }
}

interface BulkActionCommandsOptions {
  readonly getActionTarget: () => ActionTarget | undefined
  readonly canRun: BulkActionCanRun
  readonly pick: (pick: BulkActionPick) => void
  readonly warm?: (action: BulkWarmAction) => void
}

type BulkCommands = Record<BulkActionId, TorrentCommand>

function hasAllBulkActionCommands(handlers: Partial<BulkCommands>): handlers is BulkCommands {
  return BULK_ACTION_IDS.every(id => handlers[id] !== undefined)
}

export function bulkActionCommands({ getActionTarget, canRun, pick, warm }: BulkActionCommandsOptions): BulkCommands {
  const handlers: Partial<BulkCommands> = {}
  const warmers: Partial<Record<BulkActionId, TorrentCommand["warm"]>> = {
    "torrent.delete": { pointer: "down", run: () => warm?.("delete") },
    "torrent.set-tags": { pointer: "down", run: () => warm?.("setTags") },
    "torrent.share": { pointer: "enter", run: prefetchShareSettings },
  }

  for (const id of BULK_ACTION_IDS) {
    const availability = () => canRun(id, getActionTarget() ?? EMPTY_ACTION_TARGET)
    handlers[id] = {
      get availability() { return availability() },
      canRun: () => availability().canRun,
      run: () => pick(id),
      warm: warmers[id],
    }
  }
  if (!hasAllBulkActionCommands(handlers)) {
    throw new Error("Torrent action command list is incomplete")
  }
  return handlers
}

export function useBulkActionCommands({ onTorrentList, ...options }: BulkActionCommandsOptions & { onTorrentList: boolean }): void {
  useCommandOwner("bulk-actions", bulkActionCommands(options), onTorrentList)
}
