/*
 * Copyright (c) 2025-2026, s0up and the autobrr contributors.
 * SPDX-License-Identifier: GPL-2.0-or-later
 */

import type { FilesystemMode } from "./instances"
import type { FilePath } from "./sensitive"

export type OrphanScanRunStatus =
  | "pending"
  | "scanning"
  | "preview_ready"
  | "deleting"
  | "completed"
  | "failed"
  | "canceled"

export type OrphanScanTriggerType = "manual" | "scheduled"

export type OrphanScanFileStatus = "pending" | "deleted" | "skipped" | "failed" | "kept"

export type OrphanScanPreviewSort = "size_desc" | "directory_size_desc"

export interface OrphanScanSettings {
  id?: number
  instanceId: number
  enabled: boolean
  gracePeriodMinutes: number
  ignorePaths: string[]
  scanIntervalHours: number
  previewSort: OrphanScanPreviewSort
  maxFilesPerRun: number
  autoCleanupEnabled: boolean
  autoCleanupMaxFiles: number
  scanDefaultSavePath: boolean
  scanCategoryPaths: boolean
  deleteAbandonedDirs: boolean
  createdAt?: string
  updatedAt?: string
}

export interface OrphanScanSettingsUpdate {
  enabled?: boolean
  gracePeriodMinutes?: number
  ignorePaths?: string[]
  scanIntervalHours?: number
  previewSort?: OrphanScanPreviewSort
  maxFilesPerRun?: number
  autoCleanupEnabled?: boolean
  autoCleanupMaxFiles?: number
  scanDefaultSavePath?: boolean
  scanCategoryPaths?: boolean
  deleteAbandonedDirs?: boolean
}

export interface OrphanScanRun {
  id: number
  instanceId: number
  status: OrphanScanRunStatus
  triggeredBy: OrphanScanTriggerType
  scanPaths?: string[]
  scanPathCount: number
  filesFound: number
  filesDeleted: number
  foldersDeleted: number
  bytesReclaimed: number
  truncated: boolean
  partial?: boolean
  errorMessage?: string | null
  startedAt: string
  completedAt?: string | null
  filesystemMode: FilesystemMode
  identityComplete: boolean
  linkBaseDirs?: string[]
  linkBaseDirCount: number
  linkBaseDirFiles?: number
  filesKept: number
  progress?: OrphanScanProgress
}

export type OrphanScanStage = "torrents" | "walking" | "checking" | "saving"

export interface OrphanScanProgress {
  stage: OrphanScanStage
  torrents: number
  rootsDone: number
  rootsTotal: number
  filesSeen: number
  orphansFound: number
}

export interface OrphanScanFile {
  id: number
  runId: number
  filePath: FilePath
  fileSize: number
  isAbandonedDir: boolean
  linkBaseDirOnly: boolean
  modifiedAt?: string | null
  status: OrphanScanFileStatus
  errorMessage?: string | null
}

export interface OrphanScanRunWithFiles extends OrphanScanRun {
  files: OrphanScanFile[]
}
