/*
 * Copyright (c) 2025-2026, s0up and the autobrr contributors.
 * SPDX-License-Identifier: GPL-2.0-or-later
 */

import { apiRequest, serializeFilters } from "@/lib/api"
import { queryOptions } from "@tanstack/react-query"
import type { ActionTargetRequest } from "@/lib/torrent-selection"
import type { SavePath, TorrentCategory, TorrentHash, TorrentName, TorrentTag, TransferAfter, TransferWayChoice } from "@/types"

export type TransferKind = "transfer" | "export"
export type TransferWay = "sftp" | "local" | "none" | "bittorrent"
export type TransferState = "waiting" | "copying" | "checking" | "finishing" | "done" | "failed" | "cancelled"
export type TransferFilter = "all" | "active" | "waiting" | "finished" | "failed"
export type TransferBulkAction = "retry" | "cancel" | "remove"

export interface TransferHint {
  kind: "tcpAndUtp"
  instanceId: number
}

export interface TransferProgress {
  done: number
  total: number
  speed: number
}

export interface TransferRow {
  id: number
  kind: TransferKind
  way: TransferWay | ""
  state: TransferState
  startedBy: "user" | "rule"
  ruleId: number | null
  ruleName: string
  sourceInstanceId: number
  targetInstanceId: number
  hash: TorrentHash
  name: TorrentName
  torrents: number
  size: number
  after: TransferAfter
  leaveStopped: boolean
  retryAt: string | null
  failureClass: "" | "temporary" | "permanent"
  failureReason: string
  createdAt: string
  finishedAt: string | null
  hints: TransferHint[]
  step: string
  progress: TransferProgress | null
}

export interface TransferCounts {
  active: number
  waiting: number
  finished: number
  failed: number
}

export interface TransferList {
  rows: TransferRow[]
  batchIds: number[]
  counts: TransferCounts
}

export interface TransferMember {
  hash: TorrentHash
  name: TorrentName
  targetInstanceId: number
  savePath: SavePath
  sourceSavePath: SavePath
  category: TorrentCategory
  tags: TorrentTag[]
}

export interface TransferStep {
  name: string
  at: string
  detail: string
}

export interface TransferLogLine {
  at: string
  message: string
  hint?: TransferHint
}

export interface TransferDetail extends TransferRow {
  steps: TransferStep[]
  log: TransferLogLine[]
  members: TransferMember[]
}

export interface TransferRequest {
  sourceInstanceId: number
  hash: string
  targetInstanceId: number
  savePath: string
  savePathFromSource: boolean
  category: string
  categoryFromSource: boolean
  tags: string[]
  tagsFromSource: boolean
  leaveCrossSeeds: boolean
  after: TransferAfter
  leaveStopped: boolean
  way: TransferWayChoice
}

export type TransferChoices = Omit<TransferRequest, "hash">

export type TransferDefaults = Omit<TransferChoices, "sourceInstanceId" | "targetInstanceId"> & { targetInstanceId: number | null }

export type TransferBatchRequest = TransferChoices & ActionTargetRequest

export interface TransferBatchSummary {
  torrents: number
  bytes: number
  bytesKnown: boolean
  way: TransferWay
  free: number
  freeKnown: boolean
  freeAt: string
  otherFolders: boolean
  noFileAccess: boolean
  linkedTorrents: number
}

export type TransferBatchSkipKind = "held" | "moving" | "incomplete" | "refused" | "failed" | "other"

export interface TransferBatchSkip {
  kind: TransferBatchSkipKind
  reason: string
  torrents: number
}

export interface TransferBatch {
  id: number
  sourceInstanceId: number
  targetInstanceId: number
  total: number
  planned: number
  started: number
  transfers: number
  skipped: TransferBatchSkip[]
  running: boolean
  stopped: boolean
  startedAt: string
  endedAt: string | null
}

export type TransferBulkRequest =
  | { action: TransferBulkAction; ids: number[] }
  | { action: Exclude<TransferBulkAction, "retry">; filter: TransferFilter }

export interface TransferBulkResult {
  done: number
  skipped: number
  failed: number
  reasons: string[]
}

export interface TransferSummary {
  way: TransferWay
  bytes: number
  members: TransferMember[]
  free: number
  freeKnown: boolean
  noFileAccess: boolean
  stayOnSource: number
  crossSeedsLeft: number
  crossSeedsLeftAtPath: number
  linkedFiles: number
  hints: TransferHint[]
  newCategories: TorrentCategory[]
}

export const transferPageSize = 50

export const transferListQuery = (filter: TransferFilter, page: number, pageSize = transferPageSize) => ({
  queryKey: ["transfers", "list", filter, page, pageSize],
  queryFn: () => transfersApi.list(filter, page, pageSize),
})

const json = (body: unknown): RequestInit => ({ method: "POST", body: JSON.stringify(body) })

function batchBody(req: TransferBatchRequest) {
  return "filters" in req ? { ...req, filters: serializeFilters(req.filters) } : req
}

export const transfersApi = {
  list: (filter: TransferFilter, page: number, pageSize = transferPageSize) => {
    const query = new URLSearchParams({ limit: String(pageSize), offset: String(page * pageSize) })
    if (filter !== "all") query.set("filter", filter)
    return apiRequest<TransferList>(`/transfers?${query}`)
  },
  get: (id: number) => apiRequest<TransferDetail>(`/transfers/${id}`),
  summary: (req: TransferRequest) => apiRequest<TransferSummary>("/transfers/summary", json(req)),
  start: (req: TransferRequest) => apiRequest<{ id: number }>("/transfers", json(req)),
  retry: (id: number) => apiRequest<{ id: number }>(`/transfers/${id}/retry`, { method: "POST" }),
  cancel: (id: number) => apiRequest<void>(`/transfers/${id}/cancel`, { method: "POST" }),
  remove: (id: number) => apiRequest<void>(`/transfers/${id}`, { method: "DELETE" }),
  bulk: (req: TransferBulkRequest) => apiRequest<TransferBulkResult>("/transfers/bulk", json(req)),
  batches: () => apiRequest<{ boot: number; batches: TransferBatch[] }>("/transfers/batches"),
  batchSummary: (req: TransferBatchRequest) => apiRequest<TransferBatchSummary>("/transfers/batches/summary", json(batchBody(req))),
  startBatch: (req: TransferBatchRequest) => apiRequest<TransferBatch>("/transfers/batches", json(batchBody(req))),
  stopBatch: (id: number) => apiRequest<void>(`/transfers/batches/${id}/stop`, { method: "POST" }),
  dismissBatch: (id: number) => apiRequest<void>(`/transfers/batches/${id}`, { method: "DELETE" }),
  defaults: () => apiRequest<TransferDefaults>("/transfers/defaults"),
  saveDefaults: (defaults: TransferDefaults) => apiRequest<TransferDefaults>("/transfers/defaults", { method: "PUT", body: JSON.stringify(defaults) }),
}

export const transferDefaultsQuery = queryOptions({
  queryKey: ["transferDefaults"],
  queryFn: transfersApi.defaults,
  staleTime: Infinity,
})

export const transferBatchesQueryKey = ["transfers", "batches"] as const
export const transferStartMutationKey = ["transfers", "start"] as const
