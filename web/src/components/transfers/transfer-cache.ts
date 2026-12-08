/*
 * Copyright (c) 2026, s0up and the autobrr contributors.
 * SPDX-License-Identifier: GPL-2.0-or-later
 */

import type { TransferCounts, TransferFilter, TransferList, TransferRow, TransferState } from "@/lib/transfers-api"

export const TRANSFER_STATUSES = ["active", "waiting", "finished", "failed"] as const satisfies readonly TransferFilter[]

const buckets: Record<TransferState, keyof TransferCounts> = {
  waiting: "waiting",
  copying: "active",
  checking: "active",
  finishing: "active",
  done: "finished",
  cancelled: "finished",
  failed: "failed",
}

export function fitsFilter(row: TransferRow, filter: TransferFilter): boolean {
  return filter === "all" || buckets[row.state] === filter
}

export function withoutRows(list: TransferList, drop: (row: TransferRow) => boolean, gone: readonly TransferRow[]): TransferList {
  const counts = { ...list.counts }
  for (const row of gone) {
    const bucket = buckets[row.state]
    counts[bucket] = Math.max(0, counts[bucket] - 1)
  }
  return { ...list, rows: list.rows.filter(row => !drop(row)), counts }
}

export function stillCancelling(cancelled: ReadonlySet<number>, rows: readonly TransferRow[]): ReadonlySet<number> {
  const ended = rows.filter(row => cancelled.has(row.id) && row.finishedAt !== null)
  if (ended.length === 0) return cancelled
  const next = new Set(cancelled)
  for (const row of ended) next.delete(row.id)
  return next
}
