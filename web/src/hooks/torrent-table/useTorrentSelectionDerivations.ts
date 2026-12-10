/*
 * Copyright (c) 2025-2026, s0up and the autobrr contributors.
 * SPDX-License-Identifier: GPL-2.0-or-later
 */

import type { SelectionRow } from "@/hooks/torrent-table/useTorrentSelection"
import { buildActionTarget, EMPTY_ACTION_TARGET, liveSelectionKeys, rememberTickedTorrents, type ActionTargetScope, type TorrentSelectionState } from "@/lib/torrent-selection"
import { getTotalSize } from "@/lib/torrent-utils"
import { formatBytes } from "@/lib/utils"
import type { Torrent, TorrentFilters } from "@/types"
import { useMemo, useRef } from "react"

export interface UseTorrentSelectionDerivationsParams {
  selection: TorrentSelectionState
  getSelectionIdentity: (torrent: Torrent) => string
  getVisibleRows: () => SelectionRow[]
  sortedTorrents: Torrent[]
  isGrouped?: boolean
  columnFiltersExpr: string | null
  clientSideFiltering?: boolean
  filters: TorrentFilters
  search: string
  stats?: { totalSize?: number }
  totalCount: number
  allRowsLoaded: boolean
  isCrossInstanceEndpoint?: boolean
  instanceId: number
  instanceIds?: number[]
}

export function useTorrentSelectionDerivations({
  selection,
  getSelectionIdentity,
  getVisibleRows,
  sortedTorrents,
  isGrouped = false,
  columnFiltersExpr,
  clientSideFiltering = false,
  filters,
  search,
  stats,
  totalCount,
  allRowsLoaded,
  isCrossInstanceEndpoint = false,
  instanceId,
  instanceIds,
}: UseTorrentSelectionDerivationsParams) {
  const getVisibleRowsRef = useRef(getVisibleRows)
  getVisibleRowsRef.current = getVisibleRows

  const tickedTorrentsRef = useRef(new Map<string, Torrent>())

  const { actionTarget, liveKeys } = useMemo(() => {
    const { isAllSelected, selected } = selection
    if (!isAllSelected && selected.size === 0) {
      tickedTorrentsRef.current.clear()
      return { actionTarget: EMPTY_ACTION_TARGET, liveKeys: undefined }
    }
    const loaded = isGrouped ? sortedTorrents : getVisibleRowsRef.current().map(row => row.original)
    const nextLiveKeys = liveSelectionKeys(loaded, getSelectionIdentity, allRowsLoaded)
    const ticked = isAllSelected ? [] : rememberTickedTorrents(tickedTorrentsRef.current, selected, loaded, getSelectionIdentity)
    const scope: ActionTargetScope = {
      instanceId,
      instanceIds,
      filters,
      columnFilters: { expr: columnFiltersExpr, inBrowser: clientSideFiltering },
      search,
      isCrossInstance: isCrossInstanceEndpoint,
    }
    return {
      actionTarget: buildActionTarget(selection, scope, { loaded, ticked, totalCount, liveKeys: nextLiveKeys }),
      liveKeys: nextLiveKeys,
    }
  }, [selection, sortedTorrents, isGrouped, columnFiltersExpr, clientSideFiltering, filters, search, totalCount, allRowsLoaded, isCrossInstanceEndpoint, instanceId, instanceIds, getSelectionIdentity])

  const { isAllSelected, excluded } = selection
  const totalSize = isAllSelected && !clientSideFiltering ? stats?.totalSize ?? 0 : 0
  const excludedSize = useMemo(() => {
    if (!isAllSelected || clientSideFiltering || excluded.size === 0) {
      return 0
    }
    return sortedTorrents.reduce((total, torrent) => excluded.has(getSelectionIdentity(torrent)) ? total + (torrent.size || 0) : total, 0)
  }, [isAllSelected, clientSideFiltering, excluded, sortedTorrents, getSelectionIdentity])

  const selectedTotalSize = useMemo(
    () => isAllSelected && !clientSideFiltering ? Math.max(totalSize - excludedSize, 0) : getTotalSize(actionTarget.previewTorrents),
    [isAllSelected, clientSideFiltering, totalSize, excludedSize, actionTarget.previewTorrents]
  )
  const selectedFormattedSize = useMemo(() => formatBytes(selectedTotalSize), [selectedTotalSize])

  return {
    actionTarget,
    liveKeys,
    selectedTotalSize,
    selectedFormattedSize,
    totalSize,
    excludedSize,
  }
}
