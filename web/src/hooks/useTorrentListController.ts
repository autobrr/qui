/*
 * Copyright (c) 2025-2026, s0up and the autobrr contributors.
 * SPDX-License-Identifier: GPL-2.0-or-later
 */

import { useDelayedVisibility } from "@/hooks/useDelayedVisibility"
import { useTorrentsList } from "@/hooks/useTorrentsList"
import { fetchTorrentListPage, TORRENT_LIST_PAGE_SIZE, torrentListQueryKey } from "@/hooks/useTorrentsListQuery"
import { getSelectionIdentity } from "@/lib/torrent-selection"
import { buildVisibleRows, COLLAPSED_COPY_GROUPS, copyGroupExpansionReducer } from "@/lib/copy-groups"
import { EMPTY_LOAD_MORE_WINDOW, LOAD_MORE_STEP, loadMoreWindowReducer } from "@/lib/load-more-window"
import { combineFilterExpr, isCrossSeedExpr } from "@/lib/torrent-filters"
import type { Torrent, TorrentFilters, TorrentResponse } from "@/types"
import { useQueryClient } from "@tanstack/react-query"
import { useCallback, useMemo, useReducer, useRef, useState } from "react"

export { TORRENT_STREAM_POLL_INTERVAL_SECONDS } from "@/hooks/useTorrentsList"

export interface UseTorrentListControllerParams {
  instanceId: number
  instanceIds?: number[]
  filters: TorrentFilters
  columnFiltersExpr?: string | null
  search: string
  sort: string
  order: "asc" | "desc"
  groupCopies?: boolean
}

export function useTorrentListController({
  instanceId,
  instanceIds,
  filters,
  columnFiltersExpr = null,
  search,
  sort,
  order,
  groupCopies = false,
}: UseTorrentListControllerParams) {
  const queryClient = useQueryClient()
  const { isHiddenDelayed, isVisible } = useDelayedVisibility(3000)

  const listFilters = useMemo(() => {
    const expr = isCrossSeedExpr(filters.expr) ? filters.expr : combineFilterExpr(columnFiltersExpr, filters.expr)
    return { ...filters, expr: expr || undefined }
  }, [filters, columnFiltersExpr])

  const requestGroups = groupCopies && !isCrossSeedExpr(filters.expr)

  const { loadMore: loadNextPage, nextPage, ...list } = useTorrentsList(instanceId, {
    pollingEnabled: isHiddenDelayed || isVisible,
    instanceIds,
    search,
    filters: listFilters,
    sort,
    order,
    groupCopies: requestGroups,
  })
  const { torrents, hasLoadedAll, isLoadingMore, showsPreviousScope } = list

  const [loadMoreWindow, dispatch] = useReducer(loadMoreWindowReducer, EMPTY_LOAD_MORE_WINDOW)
  const [groupExpansion, dispatchExpansion] = useReducer(copyGroupExpansionReducer, COLLAPSED_COPY_GROUPS)

  const listKey = useMemo(
    () => JSON.stringify([instanceId, instanceIds, filters, columnFiltersExpr, search, sort, order, requestGroups]),
    [instanceId, instanceIds, filters, columnFiltersExpr, search, sort, order, requestGroups]
  )
  const selectionScopeKey = useMemo(
    () => JSON.stringify([instanceId, instanceIds, filters, columnFiltersExpr, search]),
    [instanceId, instanceIds, filters, columnFiltersExpr, search]
  )
  const [windowListKey, setWindowListKey] = useState(listKey)
  const [expansionScopeKey, setExpansionScopeKey] = useState(selectionScopeKey)
  const isScopeLoading = showsPreviousScope || (list.isLoading && !isLoadingMore)
  const [scopeSync, setScopeSync] = useState(() => ({
    key: selectionScopeKey,
    settled: !isScopeLoading,
  }))

  const visibleRows = useMemo(() => buildVisibleRows(torrents, groupExpansion), [torrents, groupExpansion])

  if (windowListKey !== listKey) {
    setWindowListKey(listKey)
    dispatch({ type: "queryChanged" })
  }
  if (expansionScopeKey !== selectionScopeKey) {
    setExpansionScopeKey(selectionScopeKey)
    dispatchExpansion({ type: "scopeChanged" })
  }
  if (scopeSync.key !== selectionScopeKey) {
    setScopeSync({ key: selectionScopeKey, settled: !isScopeLoading })
  } else if (!scopeSync.settled && !isScopeLoading) {
    setScopeSync({ key: selectionScopeKey, settled: true })
  }
  const isSwitching = scopeSync.key !== selectionScopeKey || !scopeSync.settled
  if (loadMoreWindow.listLength !== visibleRows.length) {
    dispatch({ type: "dataArrived", length: visibleRows.length })
  }
  if (!isLoadingMore && loadMoreWindow.pageRequested && loadMoreWindow.listLength > loadMoreWindow.loadedRows) {
    dispatch({ type: "pageLoaded" })
  }

  const nearEndStateRef = useRef({ loadMoreWindow, loadNextPage, hasLoadedAll })
  nearEndStateRef.current = { loadMoreWindow, loadNextPage, hasLoadedAll }

  const reportNearEnd = useCallback(() => {
    const { loadMoreWindow: currentWindow, loadNextPage: loadNext, hasLoadedAll: loadedAll } = nearEndStateRef.current
    if (currentWindow.loadedRows + LOAD_MORE_STEP >= currentWindow.listLength) {
      loadNext()
    }
    const event = { type: "nearEnd", hasMorePages: !loadedAll } as const
    if (loadMoreWindowReducer(currentWindow, event) !== currentWindow) {
      dispatch(event)
    }
  }, [])

  const findUnloadedTorrent = async (excluded: ReadonlySet<string>, signal: AbortSignal) => {
    if (hasLoadedAll) return
    const view = { instanceId, instanceIds, filters: listFilters, search, sort, order, groupCopies: requestGroups }
    let selected: Torrent | undefined
    const remainingPages = Math.ceil((list.totalCount - torrents.length) / TORRENT_LIST_PAGE_SIZE)
    for (let page = nextPage; page < nextPage + remainingPages; page++) {
      const query = queryClient.getQueryCache().find<TorrentResponse>({ queryKey: torrentListQueryKey(view, page) })
      const inFlight = query?.state.fetchStatus === "fetching" ? query.promise : undefined
      const result = await (inFlight ?? fetchTorrentListPage(view, page, { signal }))
      if (signal.aborted || result.partialResults || result.total !== list.totalCount) return
      const rows = result.crossInstanceTorrents ?? result.cross_instance_torrents ?? result.torrents
      for (const row of rows) {
        if (excluded.has(getSelectionIdentity(row, list.isCrossInstanceEndpoint, instanceId))) continue
        if (selected) return
        selected = row
      }
      if (!result.hasMore) break
    }
    return selected
  }

  const toggleGroup = useCallback((id: string) => dispatchExpansion({ type: "toggleGroup", id }), [])

  return {
    ...list,
    isSwitching,
    visibleRows,
    loadedRows: Math.min(loadMoreWindow.loadedRows, visibleRows.length),
    hasMoreRows: loadMoreWindow.loadedRows < loadMoreWindow.listLength || (!hasLoadedAll && !showsPreviousScope),
    reportNearEnd,
    findUnloadedTorrent,
    listKey,
    groupExpansion,
    toggleGroup,
  }
}
