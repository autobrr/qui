/*
 * Copyright (c) 2026, s0up and the autobrr contributors.
 * SPDX-License-Identifier: GPL-2.0-or-later
 */

import type { ListFacts } from "@/contexts/TorrentSelectionContext"
import { useCommandOwner } from "@/hooks/useCommandOwner"
import { useCrossSeedFilter } from "@/hooks/useCrossSeedFilter"
import type { BulkActionAvailability, BulkActionBlockedReason } from "@/lib/bulk-actions"
import type { TorrentEntryId } from "@/lib/shortcuts/commands"
import type { CommandHandler } from "@/lib/shortcuts/listener"
import type { ActionTarget } from "@/lib/torrent-selection"
import type { Torrent, TorrentFilters } from "@/types"
import { useCallback } from "react"
import { useTorrentCopyActions } from "./useTorrentCopyActions"

interface TorrentEntryOptions {
  instanceId: number
  actionTarget: ActionTarget
  listFacts: Pick<ListFacts, "isSwitching" | "isCrossInstance" | "sortField" | "sortOrder">
  readOnly?: boolean
  onTorrentSelect?: (torrent: Torrent | null) => void
  onFilterChange?: (filters: TorrentFilters) => void
  canCrossSeedSearch?: boolean
  isCrossSeedSearching?: boolean
  onCrossSeedSearch?: (torrent: Torrent) => void
  onManualCrossSeed?: (torrent: Torrent) => void
}

export type TorrentEntries = Record<TorrentEntryId, CommandHandler & { availability: BulkActionAvailability }>

function entry(reason: BulkActionBlockedReason | undefined, run: () => void) {
  const availability: BulkActionAvailability = reason ? { canRun: false, reason } : { canRun: true }
  return {
    availability,
    canRun: () => availability.canRun,
    run: () => {
      if (availability.canRun) run()
    },
  }
}

export function useTorrentEntryCommands({
  instanceId, actionTarget, listFacts, readOnly, onTorrentSelect, onFilterChange, canCrossSeedSearch,
  isCrossSeedSearching, onCrossSeedSearch, onManualCrossSeed,
}: TorrentEntryOptions) {
  const copy = useTorrentCopyActions(instanceId, actionTarget, listFacts)
  const { isFilteringCrossSeeds, filterCrossSeeds } = useCrossSeedFilter({ instanceId, onFilterChange })
  const { isSwitching } = listFacts

  const commandsFor = useCallback((row?: Torrent): TorrentEntries => {
    const readOnlyRow = readOnly ? row : undefined
    const single = actionTarget.count === 1 ? actionTarget.previewTorrents[0] : undefined
    const torrent = row ?? single
    const selection = isSwitching ? "switching" : actionTarget.count <= 0 ? "empty" : undefined
    const copyReason = readOnlyRow && !isSwitching ? undefined : selection
    const rowReason = isSwitching ? "switching" : torrent ? undefined : selection ?? "single-only"
    const instanceTools = !readOnly && instanceId > 0
    return {
      "torrent.copy-name": entry(copyReason, () => void copy("name", readOnlyRow)),
      "torrent.copy-hash": entry(copyReason, () => void copy("hash", readOnlyRow)),
      "torrent.copy-full-path": entry(copyReason, () => void copy("full_path", readOnlyRow)),
      "torrent.copy-magnet-link": entry(copyReason, () => void copy("magnet_uri", readOnlyRow)),
      "torrent.view-details": entry(!onTorrentSelect ? "not-offered" : rowReason, () => {
        if (torrent) onTorrentSelect?.(torrent)
      }),
      "torrent.search-cross-seeds": entry(
        !instanceTools || !canCrossSeedSearch || !onCrossSeedSearch ? "not-offered" : isCrossSeedSearching ? "pending" : rowReason,
        () => { if (torrent) onCrossSeedSearch?.(torrent) }
      ),
      "torrent.manual-cross-seed": entry(
        !instanceTools || !onManualCrossSeed ? "not-offered" : rowReason ?? (torrent && torrent.progress < 1 ? "incomplete" : undefined),
        () => { if (torrent) onManualCrossSeed?.(torrent) }
      ),
      "torrent.filter-cross-seeds": entry(
        !instanceTools || !onFilterChange ? "not-offered" : isFilteringCrossSeeds ? "pending" : selection ?? (single ? undefined : "single-only"),
        () => void filterCrossSeeds(actionTarget.previewTorrents)
      ),
    }
  }, [actionTarget, canCrossSeedSearch, copy, filterCrossSeeds, instanceId, isCrossSeedSearching, isFilteringCrossSeeds, isSwitching, onCrossSeedSearch, onFilterChange, onManualCrossSeed, onTorrentSelect, readOnly])

  useCommandOwner("torrent-list", commandsFor())
  return commandsFor
}
