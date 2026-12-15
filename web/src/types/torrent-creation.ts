/*
 * Copyright (c) 2025-2026, s0up and the autobrr contributors.
 * SPDX-License-Identifier: GPL-2.0-or-later
 */

import type { FailureReason, FilePath, TrackerAddress } from "./sensitive"

export type TorrentFormat = "v1" | "v2" | "hybrid"
export type TorrentCreationStatus = "Queued" | "Running" | "Finished" | "Failed"
export type TorrentCreationPhase = "scanning" | "matching" | "planning" | "hashing" | "finishing"
export type TorrentCreationEngine = "mkbrr" | "qbittorrent"
export type TorrentTrackerMode = "auto" | "individual"

export interface TorrentCreatorTracker {
  announceURL: string
  source?: string
}

export interface TorrentCreationParams {
  sourcePath: string
  sourceHost?: "qui" | "qbittorrent"
  torrentFilePath?: string
  private?: boolean
  format?: TorrentFormat
  optimizeAlignment?: boolean
  paddedFileSizeLimit?: number
  pieceSize?: number
  comment?: string
  source?: string
  trackers?: string[]
  trackerTargets?: TorrentCreatorTracker[]
  trackerMode?: TorrentTrackerMode
  forceNewHash?: boolean
  includePatterns?: string[]
  excludePatterns?: string[]
  entropy?: boolean
  name?: string
  noDate?: boolean
  noCreator?: boolean
  maxPieceLength?: number
  urlSeeds?: string[]
  startSeeding?: boolean
}

export interface TorrentCreationArtifact {
  index: number
  trackerHosts?: TrackerAddress[]
  pieceSize: number
  reused: boolean
  filePath?: FilePath
}

export type TorrentCreationOption = "includePatterns" | "excludePatterns" | "entropy" | "nameOverride" | "noDate" | "noCreator" | "maxPieceLength" | "trackerRules"

export type TorrentCreationWarning =
  | { code: "skippedOptions"; options: TorrentCreationOption[] }
  | { code: "renamedFile" | "endpointChanged" }
  | { code: "saveFailed" | "duplicateInfohash" | "addFailed"; number: number }

export interface TorrentCreationTask {
  taskID: string
  sourcePath: FilePath
  torrentFilePath?: string
  pieceSize: number
  private: boolean
  format?: TorrentFormat
  optimizeAlignment?: boolean
  paddedFileSizeLimit?: number
  status: TorrentCreationStatus
  comment?: string
  source?: string
  trackers?: string[]
  urlSeeds?: string[]
  timeAdded: string
  timeStarted?: string
  timeFinished?: string
  progress?: number
  errorMessage?: FailureReason
  errorCode?: "artifactStorageFull" | "artifactTaskTooLarge"
  engine?: TorrentCreationEngine
  phase?: TorrentCreationPhase
  warnings?: TorrentCreationWarning[]
  artifacts?: TorrentCreationArtifact[]
}

export interface TorrentCreationTaskResponse {
  taskID: string
}
