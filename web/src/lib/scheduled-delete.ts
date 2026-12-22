/*
 * Copyright (c) 2026, s0up and the autobrr contributors.
 * SPDX-License-Identifier: GPL-2.0-or-later
 */

import type { TFunction } from "i18next"

import type { api } from "@/lib/api"
import { ALL_INSTANCES_ID } from "@/lib/instances"
import type { TorrentActionTarget } from "@/lib/torrent-action-targets"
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

export interface ScheduledDeleteUndoEntry {
  target: TorrentActionTarget
  previous: ScheduledDeleteRow | undefined
}

export interface ScheduledDeleteUndoStep {
  scope: number
  targets: TorrentActionTarget[]
  body: Parameters<typeof api.bulkAction>[1]
}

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

export function hasScheduledDelete(torrent: Torrent): boolean {
  return torrent.scheduled_delete !== undefined
}

export function scheduledDeleteCountSuffix(scheduledCount: number, totalCount: number, unknown: boolean): string {
  return !unknown && (scheduledCount > 1 || scheduledCount < totalCount) ? ` (${scheduledCount})` : ""
}

function scheduleKey(row: ScheduledDeleteRow): string {
  return `${row.seeding_time_seconds ?? ""}|${row.ratio ?? ""}|${row.delete_files}|${Boolean(row.block_cross_seeds)}`
}

export function scheduledDeleteEqual(left: ScheduledDeleteRow, right: ScheduledDeleteRow): boolean {
  return scheduleKey(left) === scheduleKey(right)
}

export function sharedScheduledDelete(torrents: readonly Torrent[]): ScheduledDeleteRow | undefined {
  if (torrents.length === 0) return undefined
  const first = torrents[0].scheduled_delete
  if (!first) return undefined
  return torrents.every(torrent => torrent.scheduled_delete !== undefined && scheduledDeleteEqual(torrent.scheduled_delete, first)) ? first : undefined
}

export function valuesFromScheduledDelete(row: ScheduledDeleteRow): DeleteLaterValues {
  const days = row.seeding_time_seconds !== undefined ? String(row.seeding_time_seconds / DAY_SECONDS) : ""
  const ratio = row.ratio !== undefined ? (Number.isInteger(row.ratio) ? row.ratio.toFixed(1) : String(row.ratio)) : ""
  return { days, ratio }
}

export function countReplacedSchedules(torrents: readonly Torrent[], next: ScheduledDeleteRow): number {
  let count = 0
  for (const torrent of torrents) {
    if (torrent.scheduled_delete !== undefined && !scheduledDeleteEqual(torrent.scheduled_delete, next)) {
      count++
    }
  }
  return count
}

export function scheduledDeleteRow(terms: DeleteLaterTerms, deleteFiles: boolean, blockCrossSeeds = false): ScheduledDeleteRow {
  return {
    seeding_time_seconds: terms.seedingTimeSeconds,
    ratio: terms.ratio,
    delete_files: deleteFiles,
    ...(blockCrossSeeds ? { block_cross_seeds: true } : {}),
  }
}

function undoTargetPayload(targets: TorrentActionTarget[], pageInstanceId: number): {
  scope: number
  hashes: string[]
  targets?: TorrentActionTarget[]
  selectAll: false
} {
  const singlePageScope = pageInstanceId > 0 && targets.every(target => target.instanceId === pageInstanceId)
  if (singlePageScope) {
    return { scope: pageInstanceId, hashes: targets.map(target => target.hash), selectAll: false }
  }
  return { scope: ALL_INSTANCES_ID, hashes: [], targets, selectAll: false }
}

export function buildUndoScheduledDeleteSteps(entries: readonly ScheduledDeleteUndoEntry[], pageInstanceId: number): ScheduledDeleteUndoStep[] {
  const toCancel: TorrentActionTarget[] = []
  const toRestore = new Map<string, { schedule: ScheduledDeleteRow; targets: TorrentActionTarget[] }>()
  for (const { target, previous } of entries) {
    if (!previous) {
      toCancel.push(target)
      continue
    }
    const key = scheduleKey(previous)
    const group = toRestore.get(key)
    if (group) {
      group.targets.push(target)
    } else {
      toRestore.set(key, { schedule: previous, targets: [target] })
    }
  }

  const steps: ScheduledDeleteUndoStep[] = []
  if (toCancel.length > 0) {
    const { scope, ...selection } = undoTargetPayload(toCancel, pageInstanceId)
    steps.push({ scope, targets: toCancel, body: { action: "cancelScheduledDelete", ...selection } })
  }
  for (const { schedule, targets } of toRestore.values()) {
    const { scope, ...selection } = undoTargetPayload(targets, pageInstanceId)
    steps.push({
      scope,
      targets,
      body: {
        action: "scheduleDelete",
        ...selection,
        seedingTimeSeconds: schedule.seeding_time_seconds,
        ratio: schedule.ratio,
        deleteFiles: schedule.delete_files,
        blockCrossSeeds: Boolean(schedule.block_cross_seeds),
      },
    })
  }
  return steps
}

export function describeScheduledDeleteTerms(t: TFunction, row: ScheduledDeleteRow): string {
  const days = row.seeding_time_seconds ? t("scheduledDelete.days", { count: row.seeding_time_seconds / DAY_SECONDS }) : undefined
  const ratio = { ratio: row.ratio, formatParams: { ratio: { minimumFractionDigits: 1 } } }
  const terms = days && row.ratio ? t("scheduledDelete.termsBoth", { days, ...ratio }) : days ? t("scheduledDelete.termsSeeding", { days }) : t("scheduledDelete.termsRatio", ratio)
  return `${terms} ${t(row.delete_files ? "scheduledDelete.filesGo" : "scheduledDelete.filesStay")}`
}
