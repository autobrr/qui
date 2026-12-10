/*
 * Copyright (c) 2026, s0up and the autobrr contributors.
 * SPDX-License-Identifier: GPL-2.0-or-later
 */

import type { TFunction } from "i18next"

import { formatNarrowAge } from "@/lib/dateTimeUtils"
import type { ScheduledDeleteRow, Torrent, TorrentResponse } from "@/types"

// i18n-namespace: torrents

const DAY_SECONDS = 86400
const SEEDING_STATES = new Set(["uploading", "stalledUP", "forcedUP"])
const seenSeedingTimes = new Map<string, { seedingTime: number; at: number }>()

export interface DeleteLaterValues {
  days: string
  ratio: string
}

export type DeleteLaterTerms =
  | { seedingTimeSeconds: number; ratio?: number }
  | { seedingTimeSeconds?: undefined; ratio: number }

function positive(value: string): number | null | undefined {
  const trimmed = value.trim()
  if (trimmed === "") return undefined
  const parsed = Number(trimmed)
  return Number.isFinite(parsed) && parsed > 0 ? parsed : null
}

export function parseDeleteLaterTerms({ days, ratio }: DeleteLaterValues): DeleteLaterTerms | null {
  const dayCount = positive(days)
  const ratioValue = positive(ratio)
  if (dayCount === null || ratioValue === null) return null
  if (dayCount === undefined) return ratioValue === undefined ? null : { ratio: ratioValue }
  const seedingTimeSeconds = Math.round(dayCount * DAY_SECONDS)
  return Number.isSafeInteger(seedingTimeSeconds) && seedingTimeSeconds > 0 ? { seedingTimeSeconds, ratio: ratioValue } : null
}

export function scheduledDeleteRow(terms: DeleteLaterTerms, deleteFiles: boolean): ScheduledDeleteRow {
  return { seeding_time_seconds: terms.seedingTimeSeconds, ratio: terms.ratio, delete_files: deleteFiles }
}

export function describeScheduledDeleteTerms(t: TFunction, row: ScheduledDeleteRow): string {
  const days = row.seeding_time_seconds ? t("scheduledDelete.days", { count: row.seeding_time_seconds / DAY_SECONDS }) : undefined
  const ratio = { ratio: row.ratio, formatParams: { ratio: { minimumFractionDigits: 1 } } }
  const terms = days && row.ratio ? t("scheduledDelete.termsBoth", { days, ...ratio }) : days ? t("scheduledDelete.termsSeeding", { days }) : t("scheduledDelete.termsRatio", ratio)
  return `${terms} ${t(row.delete_files ? "scheduledDelete.filesGo" : "scheduledDelete.filesStay")}`
}

function rowKey(torrent: Torrent): string {
  return "instanceId" in torrent ? `${String(torrent.instanceId)}:${torrent.hash}` : torrent.hash
}

export function noteSeedingTimes(rows: Torrent[], now: number): void {
  for (const row of rows) {
    if (!row.scheduled_delete?.seeding_time_seconds) continue
    const key = rowKey(row)
    if (seenSeedingTimes.get(key)?.seedingTime !== row.seeding_time) seenSeedingTimes.set(key, { seedingTime: row.seeding_time, at: now })
  }
}

export function noteListSeedingTimes(response: TorrentResponse, now: number): void {
  noteSeedingTimes(response.torrents ?? [], now)
  noteSeedingTimes(response.cross_instance_torrents ?? response.crossInstanceTorrents ?? [], now)
}

export function seedingTimeAt(torrent: Torrent, now: number): number {
  const seen = seenSeedingTimes.get(rowKey(torrent))
  if (seen?.seedingTime !== torrent.seeding_time || !SEEDING_STATES.has(torrent.state)) return torrent.seeding_time
  return torrent.seeding_time + Math.max(0, Math.floor((now - seen.at) / 1000))
}

export function describeScheduledDelete(t: TFunction, torrent: Torrent, row: ScheduledDeleteRow, now: number): string[] {
  const lines = [describeScheduledDeleteTerms(t, row)]
  if (row.seeding_time_seconds) {
    const left = row.seeding_time_seconds - seedingTimeAt(torrent, now)
    lines.push(left > 0 ? t("scheduledDelete.seedingLeft", { left: formatNarrowAge(left * 1000) }) : t("scheduledDelete.seedingReached"))
  }
  lines.push(t("scheduledDelete.noNewCrossSeeds"))
  return lines
}
