/*
 * Copyright (c) 2025-2026, s0up and the autobrr contributors.
 * SPDX-License-Identifier: GPL-2.0-or-later
 */

import { useSyncStream, type StreamState } from "@/contexts/SyncStreamContext"
import { api } from "@/lib/api"
import { isNeverCompletedTimestamp } from "@/lib/dateTimeUtils"
import { isStreamUsable, streamFallbackPollInterval } from "@/lib/sync-stream-state"
import { resolveStreamRow } from "@/lib/torrent-utils"
import type { SortedPeersResponse, Torrent, TorrentFile, TorrentProperties, TorrentStreamPayload, TorrentTracker, WebSeed } from "@/types"
import { focusManager, useQuery, useQueryClient, type Query, type QueryClient } from "@tanstack/react-query"
import { useCallback, useEffect, useMemo, useRef, useState, useSyncExternalStore } from "react"

export interface GeneralTabData {
  row: Torrent | null
  properties?: TorrentProperties
}

interface TabData {
  general: GeneralTabData
  content: TorrentFile[]
  pieces: number[]
  trackers: TorrentTracker[]
  peers: SortedPeersResponse
  webseeds: WebSeed[]
}

export type TorrentDetailTab = keyof TabData

export interface TorrentDetailTabResult<T extends TorrentDetailTab> {
  data: TabData[T] | undefined
  isLoading: boolean
  error: Error | null
  retry: () => void
}

interface TabQuery {
  key: string
  staleTime: number
  refetchInterval: number | false
  fetch: (instanceId: number, hash: string, refresh: boolean) => Promise<unknown>
  reloadGap?: (data: unknown) => number
}

const TAB_QUERIES: Record<TorrentDetailTab, TabQuery> = {
  general: { key: "torrent-properties", staleTime: 30000, refetchInterval: false, fetch: (instanceId, hash) => api.getTorrentProperties(instanceId, hash) },
  content: {
    key: "torrent-files",
    staleTime: 3000,
    refetchInterval: 3000,
    fetch: (instanceId, hash, refresh) => api.getTorrentFiles(instanceId, hash, { refresh }),
    reloadGap: data => Math.min(30000, Math.max(5000, (data as TorrentFile[] | undefined)?.length ?? 0)),
  },
  pieces: { key: "torrent-piece-states", staleTime: 3000, refetchInterval: 5000, fetch: (instanceId, hash) => api.getTorrentPieceStates(instanceId, hash), reloadGap: () => 5000 },
  trackers: { key: "torrent-trackers", staleTime: 30000, refetchInterval: false, fetch: (instanceId, hash) => api.getTorrentTrackers(instanceId, hash) },
  peers: { key: "torrent-peers", staleTime: 0, refetchInterval: 2000, fetch: (instanceId, hash) => api.getTorrentPeers(instanceId, hash) },
  webseeds: { key: "torrent-webseeds", staleTime: 30000, refetchInterval: false, fetch: (instanceId, hash) => api.getTorrentWebSeeds(instanceId, hash) },
}

const DETAIL_GC_TIME = 5 * 60 * 1000

export function prefetchTorrentDetailTab(queryClient: QueryClient, instanceId: number, hash: string, tab: TorrentDetailTab): void {
  const tabQuery = TAB_QUERIES[tab]
  void queryClient.prefetchQuery({
    queryKey: [tabQuery.key, instanceId, hash],
    queryFn: () => tabQuery.fetch(instanceId, hash, true),
    staleTime: tabQuery.staleTime,
    gcTime: DETAIL_GC_TIME,
  })
}

export function prefetchTorrentDetails(queryClient: QueryClient, instanceId: number, hash: string): void {
  prefetchTorrentDetailTab(queryClient, instanceId, hash, "general")
  prefetchTorrentDetailTab(queryClient, instanceId, hash, "trackers")
}

const CHECKING_STATES: ReadonlySet<string> = new Set(["checkingDL", "checkingUP", "checkingResumeData"])

export function useTorrentDetailTab<T extends TorrentDetailTab>(
  instanceId: number,
  hash: string | null,
  tab: T,
  liveHash: string | null = hash
): TorrentDetailTabResult<T> {
  const tabQuery = TAB_QUERIES[tab]
  const queryClient = useQueryClient()
  const { row, streamState } = useLiveRow(instanceId, tab === "general" || tab === "trackers" || tabQuery.reloadGap ? liveHash : null, hash !== null)
  const streamUsable = isStreamUsable(streamState)
  const checking = CHECKING_STATES.has(row?.state ?? "")
  const rowKey = tabQuery.reloadGap && row ? reloadKey(row) : null
  const torrent = `${instanceId}|${hash}`
  const fetched = useRef({ torrent, ok: false, key: null as string | null })
  if (fetched.current.torrent !== torrent) {
    fetched.current = { torrent, ok: false, key: null }
  }
  const query = useQuery<unknown, Error>({
    queryKey: [tabQuery.key, instanceId, hash],
    queryFn: async () => {
      const key = rowKey
      const last = fetched.current
      const refresh = checking || !last.ok || (streamUsable && key !== last.key)
      const data = await tabQuery.fetch(instanceId, hash!, refresh)
      last.ok = true
      if (refresh && key !== null) {
        last.key = key
      }
      return data
    },
    enabled: hash !== null,
    placeholderData: hash === null && liveHash !== null ? () => queryClient.getQueryData([tabQuery.key, instanceId, liveHash]) : undefined,
    staleTime: tabQuery.staleTime,
    gcTime: DETAIL_GC_TIME,
    refetchInterval: !tabQuery.reloadGap ? tabQuery.refetchInterval
      : !streamUsable ? streamFallbackPollInterval(streamState, tabQuery.refetchInterval || 0)
        : checking ? tabQuery.refetchInterval : false,
    refetchOnWindowFocus: tab === "trackers" ? (q: Query) => q.state.isInvalidated : false,
    refetchOnReconnect: !tabQuery.reloadGap,
  })
  useTrackersReload(instanceId, tab === "trackers" ? hash : null, row)

  const visible = useSyncExternalStore(subscribeFocus, () => focusManager.isFocused())
  const gap = tabQuery.reloadGap?.(query.data) ?? 0
  const lastFetch = Math.max(query.dataUpdatedAt, query.errorUpdatedAt)
  const { isFetching, refetch } = query
  useEffect(() => {
    if (hash === null || rowKey === null) {
      return
    }
    const last = fetched.current
    if (last.key === null) {
      last.key = rowKey
    }
    if (!streamUsable || checking || !visible || isFetching || (last.ok && rowKey === last.key)) {
      return
    }
    const timer = setTimeout(() => void refetch(), Math.max(0, lastFetch + gap - Date.now()))
    return () => clearTimeout(timer)
  }, [checking, gap, hash, isFetching, lastFetch, refetch, rowKey, streamUsable, visible])

  const properties = query.data as TorrentProperties | undefined
  const general = useMemo<GeneralTabData>(
    () => ({ row, properties: properties && mergeLiveRow(properties, row) }),
    [properties, row]
  )

  const retry = useCallback(() => void refetch(), [refetch])

  return {
    data: (tab === "general" ? general : query.data) as TabData[T] | undefined,
    isLoading: query.isLoading,
    error: query.error,
    retry,
  }
}

function subscribeFocus(onChange: () => void): () => void {
  return focusManager.subscribe(onChange)
}

function reloadKey(row: Torrent): string {
  const state = row.progress < 1 || CHECKING_STATES.has(row.state) ? row.state : "complete"
  return `${row.progress}|${state}`
}

export function propertiesFromRow(row: Torrent): TorrentProperties {
  return mergeLiveRow({
    addition_date: row.added_on,
    comment: row.comment ?? "",
    completion_date: -1,
    created_by: row.created_by ?? "",
    creation_date: -1,
    dl_limit: row.dl_limit,
    dl_speed: row.dlspeed,
    dl_speed_avg: 0,
    download_path: row.download_path,
    eta: row.eta,
    hash: row.hash,
    infohash_v1: row.infohash_v1,
    infohash_v2: row.infohash_v2,
    is_private: row.private ?? false,
    last_seen: row.seen_complete,
    name: row.name,
    nb_connections: 0,
    nb_connections_limit: 0,
    peers: row.num_leechs,
    peers_total: row.num_incomplete,
    piece_size: 0,
    pieces_have: row.pieces_have ?? 0,
    pieces_num: row.pieces_num ?? 0,
    reannounce: row.reannounce ?? 0,
    save_path: row.save_path,
    seeding_time: row.seeding_time,
    seeds: row.num_seeds,
    seeds_total: row.num_complete,
    share_ratio: row.ratio,
    time_elapsed: row.time_active,
    total_downloaded: row.downloaded,
    total_downloaded_session: row.downloaded_session,
    total_size: row.total_size || row.size,
    total_uploaded: row.uploaded,
    total_uploaded_session: row.uploaded_session,
    total_wasted: 0,
    up_limit: row.up_limit,
    up_speed: row.upspeed,
    up_speed_avg: 0,
  }, row)
}

function mergeLiveRow(properties: TorrentProperties, row: Torrent | null): TorrentProperties {
  if (!row) {
    return properties
  }
  return {
    ...properties,
    ...(row.pieces_num ? { pieces_have: row.pieces_have ?? 0, pieces_num: row.pieces_num } : {}),
    dl_speed: row.dlspeed,
    up_speed: row.upspeed,
    seeds: row.num_seeds,
    seeds_total: row.num_complete,
    peers: row.num_leechs,
    peers_total: row.num_incomplete,
    share_ratio: row.ratio,
    total_downloaded: row.downloaded,
    total_uploaded: row.uploaded,
    time_elapsed: row.time_active,
    seeding_time: row.seeding_time,
    save_path: row.save_path,
    download_path: row.download_path,
    dl_limit: row.dl_limit,
    up_limit: row.up_limit,
    completion_date: isNeverCompletedTimestamp(row.completion_on) ? -1 : row.completion_on,
  }
}

function useTrackersReload(instanceId: number, hash: string | null, row: Torrent | null) {
  const queryClient = useQueryClient()
  const torrentKey = `${instanceId}|${hash}`
  const trackerState = hash !== null && row?.hash === hash ? `${row.trackers_count}|${row.tracker_health ?? ""}` : null
  const seen = useRef(new Map<string, string>())
  useEffect(() => {
    if (trackerState === null) {
      return
    }
    const last = seen.current.get(torrentKey)
    seen.current.set(torrentKey, trackerState)
    if (last === undefined || last === trackerState) {
      return
    }
    void queryClient.invalidateQueries({
      queryKey: [TAB_QUERIES.trackers.key, instanceId, hash],
      refetchType: focusManager.isFocused() ? "active" : "none",
    })
  }, [hash, instanceId, queryClient, torrentKey, trackerState])
}

function useLiveRow(instanceId: number, hash: string | null, ready: boolean): { row: Torrent | null; streamState: StreamState } {
  const streamParams = useMemo(() => hash === null ? null : {
    instanceId,
    page: 0,
    limit: 1,
    sort: "added_on",
    order: "desc" as const,
    filters: {
      hashes: [hash],
      status: [],
      excludeStatus: [],
      categories: [],
      excludeCategories: [],
      tags: [],
      excludeTags: [],
      trackers: [],
      excludeTrackers: [],
    },
  }, [hash, instanceId])

  const [snapshot, setSnapshot] = useState<{ instanceId: number; hash: string; row: Torrent | null } | null>(null)
  const handleStreamPayload = useCallback((payload: TorrentStreamPayload) => {
    if (!payload?.data || hash === null) {
      return
    }
    const data = payload.data
    setSnapshot(previous => ({
      instanceId,
      hash,
      row: resolveStreamRow(previous?.instanceId === instanceId && previous.hash === hash ? previous.row : null, data),
    }))
  }, [hash, instanceId])

  const streamState = useSyncStream(streamParams, {
    enabled: streamParams !== null,
    onMessage: handleStreamPayload,
  })
  const streamUsable = isStreamUsable(streamState)
  const shouldPoll = ready && streamParams !== null && !streamUsable

  const { data: polledRow } = useQuery({
    queryKey: ["torrent-live-state", instanceId, hash],
    queryFn: async () => {
      const response = await api.getTorrents(instanceId, { filters: streamParams!.filters, limit: 1 })
      return response.torrents[0] ?? null
    },
    enabled: shouldPoll,
    staleTime: 1000,
    refetchInterval: shouldPoll ? streamFallbackPollInterval(streamState, 2000) : false,
  })

  const streamRow = streamUsable && snapshot?.instanceId === instanceId && snapshot.hash === hash ? snapshot.row : null
  return { row: streamRow ?? polledRow ?? null, streamState }
}
