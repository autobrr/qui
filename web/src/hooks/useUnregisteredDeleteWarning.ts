/*
 * Copyright (c) 2026, s0up and the autobrr contributors.
 * SPDX-License-Identifier: GPL-2.0-or-later
 */

import { useQuery, type QueryClient } from "@tanstack/react-query"
import { useMemo } from "react"

import { api } from "@/lib/api"
import { buildTorrentActionTargets } from "@/lib/torrent-action-targets"
import type { Torrent, TorrentSelection, UnregisteredDeleteWarning } from "@/types"

interface UseUnregisteredDeleteWarningOptions {
  open: boolean
  instanceId: number
  torrents: Torrent[]
  selectAll?: Omit<TorrentSelection, "targets" | "selectAll">
}

export interface UnregisteredDeleteWarningState {
  warning: UnregisteredDeleteWarning | null
  isLoading: boolean
}

export function unregisteredDeleteWarningSelection(instanceId: number, torrents: Torrent[], selectAll?: Omit<TorrentSelection, "targets" | "selectAll">): TorrentSelection {
  return selectAll ? { selectAll: true, ...selectAll } : { targets: buildTorrentActionTargets(torrents, instanceId) }
}

function hasWarningTargets(selection: TorrentSelection): boolean {
  return selection.selectAll === true || (selection.targets?.length ?? 0) > 0
}

function mayHoldUnregistered(torrents: Torrent[], selectAll: boolean): boolean {
  return selectAll || torrents.some(torrent => torrent.tracker_health === "unregistered")
}

export function prefetchUnregisteredDeleteWarning(client: QueryClient, instanceId: number, torrents: Torrent[], selectAll?: Omit<TorrentSelection, "targets" | "selectAll">): void {
  const selection = unregisteredDeleteWarningSelection(instanceId, torrents, selectAll)
  if (hasWarningTargets(selection)) void client.prefetchQuery(unregisteredDeleteWarningQuery(instanceId, selection))
}

export function unregisteredDeleteWarningQuery(instanceId: number, selection: TorrentSelection) {
  return {
    queryKey: ["unregistered-delete-warning", instanceId, selection] as const,
    queryFn: ({ signal }: { signal: AbortSignal }) => api.getUnregisteredDeleteWarning(instanceId, selection, signal),
    staleTime: 10_000,
    gcTime: 30_000,
    retry: false,
  }
}

export function useUnregisteredDeleteWarningQuery({
  open,
  instanceId,
  torrents,
  selectAll,
}: UseUnregisteredDeleteWarningOptions): UnregisteredDeleteWarningState {
  const selection = useMemo(
    () => unregisteredDeleteWarningSelection(instanceId, torrents, selectAll),
    [instanceId, torrents, selectAll]
  )
  const enabled = open && hasWarningTargets(selection)
  const { data, isError, isPending } = useQuery({
    ...unregisteredDeleteWarningQuery(instanceId, selection),
    enabled,
    refetchOnWindowFocus: false,
  })
  return {
    warning: enabled && !isError && data && data.count > 0 ? data : null,
    isLoading: enabled && isPending && mayHoldUnregistered(torrents, selectAll !== undefined),
  }
}

export function useUnregisteredDeleteWarning(options: UseUnregisteredDeleteWarningOptions): UnregisteredDeleteWarning | null {
  return useUnregisteredDeleteWarningQuery(options).warning
}
