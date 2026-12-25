/*
 * Copyright (c) 2025-2026, s0up and the autobrr contributors.
 * SPDX-License-Identifier: GPL-2.0-or-later
 */

import type { FailureReason, SavePath, TorrentCategory, TorrentHash, TorrentName, TorrentTag, TrackerAddress } from "./sensitive"

export type BackupRunKind = "manual" | "hourly" | "daily" | "weekly" | "monthly" | "import"

export type BackupRunStatus = "pending" | "running" | "success" | "failed" | "canceled"

export interface BackupSettings {
  instanceId: number
  enabled: boolean
  hourlyEnabled: boolean
  dailyEnabled: boolean
  weeklyEnabled: boolean
  monthlyEnabled: boolean
  keepHourly: number
  keepDaily: number
  keepWeekly: number
  keepMonthly: number
  includeCategories: boolean
  includeTags: boolean
  includeSavePaths: boolean
  createdAt?: string
  updatedAt?: string
}

export interface BackupLifetimeCounters {
  state: "available" | "unavailable"
  sizeBytes: number
}

export interface BackupRun {
  id: number
  instanceId: number
  kind: BackupRunKind
  status: BackupRunStatus
  requestedBy: string
  requestedAt: string
  startedAt?: string
  completedAt?: string
  manifestPath?: string | null
  totalBytes: number
  torrentCount: number
  categoryCounts?: Record<string, number>
  categories?: Record<string, BackupCategorySnapshot>
  tags?: TorrentTag[]
  errorMessage?: string | null
  lifetimeCounters?: BackupLifetimeCounters
  progressCurrent?: number
  progressTotal?: number
  progressPercentage?: number
}

export type RestoreStage = "planning" | "categories" | "tags" | "torrents"

export interface RestoreProgress {
  runId: number
  stage: RestoreStage
  done: number
  total: number
}

export interface BackupRunsResponse {
  runs: BackupRun[]
  hasMore: boolean
  total?: number
  restore?: RestoreProgress
}

export interface BackupManifestItem {
  hash: TorrentHash
  name: TorrentName
  category?: TorrentCategory | null
  sizeBytes: number
  infohashV1?: TorrentHash | null
  infohashV2?: TorrentHash | null
  tags?: TorrentTag[]
  torrentBlob?: string
  savePath?: SavePath | null
}

export interface BackupCategorySnapshot {
  savePath?: SavePath | null
}

export interface BackupManifest {
  instanceId: number
  kind: BackupRunKind
  generatedAt: string
  torrentCount: number
  categories?: Record<string, BackupCategorySnapshot>
  tags?: TorrentTag[]
  items: BackupManifestItem[]
  lifetimeCounters?: BackupLifetimeCounters
}

export type RestoreMode = "incremental" | "overwrite" | "complete"

export interface RestorePlanCategorySpec {
  name: TorrentCategory
  savePath?: SavePath | null
}

export interface RestorePlanCategoryUpdate {
  name: TorrentCategory
  currentPath: SavePath
  desiredPath: SavePath
}

export interface RestoreDiffChange {
  field: string
  supported: boolean
  current?: unknown
  desired?: unknown
  message?: string
}

export interface RestorePlanTorrentSpec {
  manifest: BackupManifestItem
}

export interface RestorePlanTorrentUpdate {
  hash: TorrentHash
  current: {
    hash: TorrentHash
    name: TorrentName
    category: TorrentCategory
    tags: TorrentTag[]
    trackerUrls?: TrackerAddress[]
    infoHashV1?: TorrentHash
    infoHashV2?: TorrentHash
    savePath?: SavePath
    sizeBytes?: number
  }
  desired: BackupManifestItem & { torrentBlob?: string }
  changes: RestoreDiffChange[]
}

export interface RestorePlan {
  mode: RestoreMode
  runId: number
  instanceId: number
  categories: {
    create?: RestorePlanCategorySpec[]
    update?: RestorePlanCategoryUpdate[]
    delete?: string[]
  }
  tags: {
    create?: { name: string }[]
    delete?: string[]
  }
  torrents: {
    add?: RestorePlanTorrentSpec[]
    update?: RestorePlanTorrentUpdate[]
    delete?: string[]
  }
  lifetimeCounters?: BackupLifetimeCounters
}

export interface RestoreAppliedCategories {
  created?: string[]
  updated?: string[]
  deleted?: string[]
}

export interface RestoreAppliedTags {
  created?: string[]
  deleted?: string[]
}

export interface RestoreAppliedTorrents {
  added?: string[]
  updated?: string[]
  deleted?: string[]
}

export interface RestoreAppliedTotals {
  categories: RestoreAppliedCategories
  tags: RestoreAppliedTags
  torrents: RestoreAppliedTorrents
}

export interface RestoreErrorItem {
  operation: string
  target: string
  message: FailureReason
}

export interface RestoreResult {
  mode: RestoreMode
  runId: number
  instanceId: number
  dryRun: boolean
  plan: RestorePlan
  applied: RestoreAppliedTotals
  warnings?: string[]
  errors?: RestoreErrorItem[]
}
