/*
 * Copyright (c) 2026, s0up and the autobrr contributors.
 * SPDX-License-Identifier: GPL-2.0-or-later
 */

import { api } from "@/lib/api"
import { isAllInstancesScope } from "@/lib/instances"
import { noteListSeedingTimes } from "@/lib/scheduled-delete"
import { isCrossSeedExpr } from "@/lib/torrent-filters"
import type { TorrentFilters, TorrentResponse } from "@/types"
import { queryOptions } from "@tanstack/react-query"

export const TORRENT_LIST_PAGE_SIZE = 300
export const TORRENT_LIST_GC_TIME_MS = 300000

export interface TorrentListView {
  instanceId: number
  instanceIds?: number[]
  filters?: TorrentFilters
  search?: string
  sort: string
  order: "asc" | "desc"
  groupCopies: boolean
}

export function torrentListScope({ instanceId, instanceIds, filters, groupCopies }: TorrentListView) {
  const isCrossSeedFiltering = isCrossSeedExpr(filters?.expr)
  return {
    instanceIdsKey: instanceIds && instanceIds.length > 0 ? [...instanceIds].sort((left, right) => left - right).join(",") : "",
    useCrossInstanceEndpoint: isAllInstancesScope(instanceId) || isCrossSeedFiltering,
    isCrossSeedFiltering,
    requestGroups: groupCopies && !isCrossSeedFiltering,
  }
}

export function torrentListQueryKey(view: TorrentListView, page: number) {
  const { instanceIdsKey, useCrossInstanceEndpoint, isCrossSeedFiltering, requestGroups } = torrentListScope(view)
  return ["torrents-list", view.instanceId, instanceIdsKey, page, view.filters, view.search, view.sort, view.order, useCrossInstanceEndpoint, isCrossSeedFiltering, requestGroups] as const
}

export async function fetchTorrentListPage(
  view: TorrentListView,
  page: number,
  { preferCached = false, signal }: { preferCached?: boolean; signal?: AbortSignal } = {}
): Promise<TorrentResponse> {
  const { useCrossInstanceEndpoint, requestGroups } = torrentListScope(view)
  const { instanceId, instanceIds, filters, search, sort, order } = view
  const response = useCrossInstanceEndpoint
    ? await api.getCrossInstanceTorrents({ page, limit: TORRENT_LIST_PAGE_SIZE, sort, order, search, filters, instanceIds, groupCopies: requestGroups }, signal)
    : await api.getTorrents(instanceId, { page, limit: TORRENT_LIST_PAGE_SIZE, sort, order, search, filters, preferCached, groupCopies: requestGroups }, signal)
  noteListSeedingTimes(response, Date.now())
  return response
}

export function torrentListQueryOptions(view: TorrentListView, page = 0) {
  return queryOptions({
    queryKey: torrentListQueryKey(view, page),
    queryFn: ({ signal }) => fetchTorrentListPage(view, page, { signal }),
    gcTime: TORRENT_LIST_GC_TIME_MS,
  })
}
