/*
 * Copyright (c) 2026, s0up and the autobrr contributors.
 * SPDX-License-Identifier: GPL-2.0-or-later
 */

import type { TFunction } from "i18next"

import { formatNarrowAge } from "@/lib/dateTimeUtils"
import type { ScheduledDeleteRow, Torrent } from "@/types"

// i18n-namespace: torrents

const DAY_SECONDS = 86400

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

export function ratioNeverReached(torrent: Torrent): boolean {
  return !(torrent.ratio >= 0)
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

export function describeScheduledDelete(t: TFunction, torrent: Torrent, row: ScheduledDeleteRow): string[] {
  const lines = [describeScheduledDeleteTerms(t, row)]
  if (row.seeding_time_seconds) {
    const left = row.seeding_time_seconds - torrent.seeding_time
    lines.push(left > 0 ? t("scheduledDelete.seedingLeft", { left: formatNarrowAge(left * 1000) }) : t("scheduledDelete.seedingReached"))
  }
  lines.push(t("scheduledDelete.noNewCrossSeeds"))
  return lines
}
