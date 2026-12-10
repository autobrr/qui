/*
 * Copyright (c) 2026, s0up and the autobrr contributors.
 * SPDX-License-Identifier: GPL-2.0-or-later
 */

import type { RowEdit } from "@/lib/pending-torrent-edits"
import { scheduledDeleteRow } from "@/lib/scheduled-delete"
import { parseTorrentTags } from "@/lib/torrent-utils"
import type { Torrent } from "@/types"

export interface PredictableRequest {
  action: string
  enable?: boolean
  deleteFiles?: boolean
  category?: string
  tags?: string
  ratioLimit?: number
  seedingTimeLimit?: number
  inactiveSeedingTimeLimit?: number
  shareLimitAction?: string
  shareLimitsMode?: string
  uploadLimit?: number
  downloadLimit?: number
  seedingTimeSeconds?: number
  ratio?: number
  blockCrossSeeds?: boolean
}

const BUSY: RowEdit = { kind: "busy" }

const byProgress = (complete: string, incomplete: string) => (row: Torrent) => ({ state: row.progress === 1 ? complete : incomplete })

const joinTags = (tags: string[]) => tags.join(", ")

export function tagsPatch(add: readonly string[], remove: readonly string[]): (row: Torrent) => Partial<Torrent> {
  const removed = new Set(remove)
  return (row) => {
    const kept = parseTorrentTags(row.tags).filter(tag => !removed.has(tag))
    return { tags: joinTags([...kept, ...add.filter(tag => !kept.includes(tag))]) }
  }
}

function defined(patch: Partial<Torrent>): Partial<Torrent> {
  return Object.fromEntries(Object.entries(patch).filter(([, value]) => value !== undefined))
}

export function predictRowEdit(request: PredictableRequest): RowEdit {
  switch (request.action) {
    case "pause":
      return { kind: "patch", patch: byProgress("pausedUP", "pausedDL") }
    case "resume":
      return { kind: "patch", patch: byProgress("queuedUP", "queuedDL") }
    case "recheck":
      return { kind: "patch", patch: byProgress("checkingUP", "checkingDL") }
    case "forceStart":
      return request.enable === false
        ? { kind: "patch", patch: () => ({ force_start: false }) }
        : { kind: "patch", patch: (row) => ({ force_start: true, ...byProgress("forcedUP", "forcedDL")(row) }) }
    case "setCategory":
      return { kind: "patch", patch: () => ({ category: request.category ?? "" }) }
    case "setTags":
      return { kind: "patch", patch: () => ({ tags: joinTags(parseTorrentTags(request.tags)) }) }
    case "addTags":
      return { kind: "patch", patch: tagsPatch(parseTorrentTags(request.tags), []) }
    case "removeTags":
      return { kind: "patch", patch: tagsPatch([], parseTorrentTags(request.tags)) }
    case "toggleAutoTMM":
      return request.enable === undefined ? BUSY : { kind: "patch", patch: () => ({ auto_tmm: request.enable }) }
    case "toggleSequentialDownload":
      return request.enable === undefined ? BUSY : { kind: "patch", patch: () => ({ seq_dl: request.enable }) }
    case "setShareLimit":
      return {
        kind: "patch",
        patch: () => defined({
          ratio_limit: request.ratioLimit,
          seeding_time_limit: request.seedingTimeLimit,
          inactive_seeding_time_limit: request.inactiveSeedingTimeLimit,
          share_limit_action: request.shareLimitAction,
          share_limits_mode: request.shareLimitsMode,
        }),
      }
    case "setUploadLimit":
      return request.uploadLimit === undefined ? BUSY : { kind: "patch", patch: () => ({ up_limit: Math.max(0, request.uploadLimit ?? 0) * 1024 }) }
    case "setDownloadLimit":
      return request.downloadLimit === undefined ? BUSY : { kind: "patch", patch: () => ({ dl_limit: Math.max(0, request.downloadLimit ?? 0) * 1024 }) }
    case "delete":
      return request.deleteFiles ? BUSY : { kind: "remove" }
    case "scheduleDelete": {
      const { seedingTimeSeconds, ratio } = request
      const terms = seedingTimeSeconds !== undefined ? { seedingTimeSeconds, ratio } : ratio !== undefined ? { ratio } : undefined
      if (!terms) return BUSY
      const scheduled = scheduledDeleteRow(terms, request.deleteFiles ?? false, request.blockCrossSeeds ?? false)
      return { kind: "patch", patch: () => ({ scheduled_delete: scheduled }) }
    }
    case "cancelScheduledDelete":
      return { kind: "patch", patch: () => ({ scheduled_delete: undefined }) }
    default:
      return BUSY
  }
}
