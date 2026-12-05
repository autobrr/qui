/*
 * Copyright (c) 2026, s0up and the autobrr contributors.
 * SPDX-License-Identifier: GPL-2.0-or-later
 */

import { api } from "@/lib/api"
import { actionTargetRequest, type ActionTarget } from "@/lib/torrent-selection"
import type { TorrentFilters } from "@/types"
import type { QueryClient } from "@tanstack/react-query"

export interface TagSelectionRequest {
  instanceId: number
  instanceIds?: number[]
  hashes?: string[]
  targets?: Array<{ instanceId: number; hash: string }>
  selectAll?: boolean
  filters?: TorrentFilters
  search?: string
  excludeHashes?: string[]
  excludeTargets?: Array<{ instanceId: number; hash: string }>
}

export const TAG_BASELINE_KEY = ["torrent-field", "tags"] as const

export function tagSelectionRequest(instanceId: number, actionTarget: ActionTarget): TagSelectionRequest {
  return { instanceId, ...actionTargetRequest(actionTarget) }
}

export function canReadTagBaseline(request: TagSelectionRequest): boolean {
  const hasExplicitSelection = (request.targets?.length ?? 0) > 0 || (request.hashes?.length ?? 0) > 0
  return request.instanceId >= 0 && (request.selectAll === true || hasExplicitSelection)
}

export function tagBaselineQuery(request: TagSelectionRequest) {
  const selectAll = request.selectAll === true
  const params = {
    hashes: request.hashes,
    targets: request.targets,
    selectAll: request.selectAll,
    filters: selectAll ? request.filters : undefined,
    search: selectAll ? request.search : undefined,
    excludeHashes: selectAll ? request.excludeHashes : undefined,
    excludeTargets: selectAll ? request.excludeTargets : undefined,
    instanceIds: request.instanceIds,
  }
  return {
    queryKey: [...TAG_BASELINE_KEY, request.instanceId, params] as const,
    queryFn: () => api.getTorrentField(request.instanceId, "tags", params),
    staleTime: 5_000,
    retry: false,
  }
}

export function warmTagBaseline(client: QueryClient, instanceId: number, actionTarget: ActionTarget): void {
  if (actionTarget.count <= actionTarget.previewTorrents.length) return
  const request = tagSelectionRequest(instanceId, actionTarget)
  if (canReadTagBaseline(request)) void client.prefetchQuery(tagBaselineQuery(request))
}
