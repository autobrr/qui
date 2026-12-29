/*
 * Copyright (c) 2026, s0up and the autobrr contributors.
 * SPDX-License-Identifier: GPL-2.0-or-later
 */

import type { ListFacts } from "@/contexts/TorrentSelectionContext"
import { useCommandOwner } from "@/hooks/useCommandOwner"
import { useCrossSeedFilter } from "@/hooks/useCrossSeedFilter"
import type { BulkActionAvailability, BulkActionBlockedReason } from "@/lib/bulk-actions"
import { crossSeedAnalysisQueryOptions } from "@/lib/cross-seed-utils"
import { queryClient } from "@/lib/query-client"
import { TORRENT_ACTION_COMMANDS, type TorrentEntryId } from "@/lib/shortcuts/commands"
import type { ActionTarget } from "@/lib/torrent-selection"
import { availableTorrentIdentifiers, type TorrentIdentifier } from "@/lib/torrent-utils"
import type { Torrent, TorrentFilters } from "@/types"
import { useCallback, useLayoutEffect, useMemo, useRef } from "react"
import { toast } from "sonner"
import type { TorrentCommand } from "./bulk-actions/useBulkActionCommands"
import { useTorrentCopyActions } from "./useTorrentCopyActions"

interface TorrentEntryOptions {
  instanceId: number
  actionTarget: ActionTarget
  lookup?: {
    listKey: string
    excluded: ReadonlySet<string>
    findUnloadedTorrent: (excluded: ReadonlySet<string>, signal: AbortSignal) => Promise<Torrent | undefined>
  }
  listFacts: Pick<ListFacts, "isSwitching" | "isCrossInstance" | "sortField" | "sortOrder">
  readOnly?: boolean
  onTorrentSelect?: (torrent: Torrent | null) => void
  onFilterChange?: (filters: TorrentFilters) => void
  canCrossSeedSearch?: boolean
  isCrossSeedSearching?: boolean
  onCrossSeedSearch?: (torrent: Torrent) => void
  onManualCrossSeed?: (torrent: Torrent) => void
}

export type TorrentEntries = Record<TorrentEntryId, TorrentCommand>

function entry(reason: BulkActionBlockedReason | undefined, run: () => void, warm?: TorrentCommand["warm"]): TorrentCommand {
  const availability: BulkActionAvailability = reason ? { canRun: false, reason } : { canRun: true }
  return {
    availability,
    warm,
    canRun: () => availability.canRun,
    run: () => {
      if (availability.canRun) run()
    },
  }
}

export function useTorrentEntryCommands({
  instanceId, actionTarget, listFacts, lookup, readOnly, onTorrentSelect, onFilterChange, canCrossSeedSearch,
  isCrossSeedSearching, onCrossSeedSearch, onManualCrossSeed,
}: TorrentEntryOptions) {
  const copy = useTorrentCopyActions(instanceId, actionTarget, listFacts)
  const { isFilteringCrossSeeds, filterCrossSeeds } = useCrossSeedFilter({ instanceId, onFilterChange })
  const { isSwitching } = listFacts

  const pending = useRef<AbortController | null>(null)
  const missing = actionTarget.kind === "selectAll" && actionTarget.count === 1 && !actionTarget.previewTorrents.length
  useLayoutEffect(() => {
    return () => {
      pending.current?.abort()
      pending.current = null
    }
  }, [instanceId, lookup?.listKey, lookup?.excluded, isSwitching, actionTarget.count, canCrossSeedSearch, isCrossSeedSearching, readOnly])

  const selectionIdentifiers = useMemo(
    () => actionTarget.previewTorrents.length < actionTarget.count ? undefined : availableTorrentIdentifiers(actionTarget.previewTorrents),
    [actionTarget]
  )

  const commandsFor = useCallback((row?: Torrent, resolved?: Torrent): TorrentEntries => {
    const readOnlyRow = readOnly ? row : undefined
    const single = resolved ?? (actionTarget.count === 1 && actionTarget.previewTorrents.length === 1 ? actionTarget.previewTorrents[0] : undefined)
    const torrent = row ?? single
    const selection = isSwitching ? "switching" : actionTarget.count <= 0 ? "empty" : undefined
    const copyReason = readOnlyRow && !isSwitching ? undefined : selection
    const identifiers = readOnlyRow ? availableTorrentIdentifiers([readOnlyRow]) : selectionIdentifiers
    const copyIdentifier = (identifier: TorrentIdentifier) => entry(
      copyReason ?? (identifiers && !identifiers.has(identifier) ? "no-value" : undefined),
      () => void copy(identifier, readOnlyRow)
    )
    const singleReason = selection ?? (single ? undefined : missing ? "unloaded" : "single-only")
    const rowReason = row && !isSwitching ? undefined : singleReason
    const instanceTools = !readOnly && instanceId > 0
    return {
      "torrent.copy-name": entry(copyReason, () => void copy("name", readOnlyRow)),
      "torrent.copy-hash": copyIdentifier("infohash_v1"),
      "torrent.copy-infohash-v2": copyIdentifier("infohash_v2"),
      "torrent.copy-qbittorrent-id": copyIdentifier("qbittorrent_id"),
      "torrent.copy-full-path": entry(copyReason, () => void copy("full_path", readOnlyRow)),
      "torrent.copy-magnet-link": entry(copyReason, () => void copy("magnet_uri", readOnlyRow)),
      "torrent.view-details": entry(!onTorrentSelect ? "not-offered" : rowReason, () => {
        if (torrent) onTorrentSelect?.(torrent)
      }),
      "torrent.search-cross-seeds": entry(
        !instanceTools || !canCrossSeedSearch || !onCrossSeedSearch ? "not-offered" : isCrossSeedSearching ? "pending" : rowReason,
        () => { if (torrent) onCrossSeedSearch?.(torrent) },
        {
          pointer: "enter",
          run: () => {
            if (!torrent || torrent.progress < 1) return
            void queryClient.prefetchQuery(crossSeedAnalysisQueryOptions(instanceId, torrent.hash))
          },
        }
      ),
      "torrent.manual-cross-seed": entry(
        !instanceTools || !onManualCrossSeed ? "not-offered" : rowReason ?? (torrent && torrent.progress < 1 ? "incomplete" : undefined),
        () => { if (torrent) onManualCrossSeed?.(torrent) }
      ),
      "torrent.filter-cross-seeds": entry(
        !instanceTools || !onFilterChange ? "not-offered" : isFilteringCrossSeeds ? "pending" : singleReason,
        () => { if (single) void filterCrossSeeds([single]) }
      ),
    }
  }, [actionTarget, canCrossSeedSearch, copy, filterCrossSeeds, instanceId, isCrossSeedSearching, isFilteringCrossSeeds, isSwitching, missing, onCrossSeedSearch, onFilterChange, onManualCrossSeed, onTorrentSelect, readOnly, selectionIdentifiers])

  const handlers = commandsFor()
  if (missing && lookup) {
    for (const command of TORRENT_ACTION_COMMANDS) {
      if (command.owner !== "torrent-list") continue
      const { id } = command
      const { availability } = handlers[id]
      if (availability.canRun || availability.reason !== "unloaded") continue
      handlers[id] = entry(undefined, () => {
        if (pending.current) return
        const controller = new AbortController()
        pending.current = controller
        void lookup.findUnloadedTorrent(lookup.excluded, controller.signal).then(torrent => {
          if (torrent && !controller.signal.aborted) commandsFor(undefined, torrent)[id].run()
        }).catch(error => {
          if (!controller.signal.aborted) toast.error(error.message)
        }).finally(() => {
          if (pending.current === controller) pending.current = null
        })
      })
    }
  }
  useCommandOwner("torrent-list", handlers)
  return commandsFor
}
