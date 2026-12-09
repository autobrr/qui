/*
 * Copyright (c) 2026, s0up and the autobrr contributors.
 * SPDX-License-Identifier: GPL-2.0-or-later
 */

export const BULK_ACTION_IDS = [
  "torrent.pause",
  "torrent.resume",
  "torrent.recheck",
  "torrent.reannounce",
  "torrent.delete",
  "torrent.top-priority",
  "torrent.increase-priority",
  "torrent.decrease-priority",
  "torrent.bottom-priority",
  "torrent.force-start-on",
  "torrent.force-start-off",
  "torrent.sequential-download-on",
  "torrent.sequential-download-off",
  "torrent.auto-tmm-on",
  "torrent.auto-tmm-off",
  "torrent.set-category",
  "torrent.set-tags",
  "torrent.set-location",
  "torrent.set-share-limits",
  "torrent.set-speed-limits",
  "torrent.set-comment",
  "torrent.rename",
  "torrent.export",
  "torrent.transfer",
  "torrent.share",
] as const

export type BulkActionId = (typeof BULK_ACTION_IDS)[number]

export type QueueBulkActionId = Extract<
  BulkActionId,
  | "torrent.top-priority"
  | "torrent.increase-priority"
  | "torrent.decrease-priority"
  | "torrent.bottom-priority"
>

export type BulkActionDataPick = {
  kind: "category"
  category: string
}

export type BulkActionPick = BulkActionId | BulkActionDataPick
