/*
 * Copyright (c) 2026, s0up and the autobrr contributors.
 * SPDX-License-Identifier: GPL-2.0-or-later
 */

import type { IndexerActivityStatus, IndexerWait, SchedulerTaskStatus, SearchHistoryEntry, TorznabIndexer } from "@/types"

export type WaitingState = "running" | "queued" | "cooldown"

export interface WaitingIndexer {
  indexerId: number
  name: string
  state: WaitingState
  wait?: IndexerWait
}

export interface SearchProgress {
  answered: number | null
  total: number
  waitingOn: WaitingIndexer[]
}

const INTERACTIVE = "interactive"

function searchJobId(tasks: readonly SchedulerTaskStatus[], asked: ReadonlySet<number>): number | null {
  const counts = new Map<number, number>()
  for (const task of tasks) {
    if (task.priority !== INTERACTIVE || task.isRss || !asked.has(task.indexerId)) continue
    counts.set(task.jobId, (counts.get(task.jobId) ?? 0) + 1)
  }
  let best: number | null = null
  for (const [jobId, count] of counts) {
    if (best === null || count > (counts.get(best) ?? 0) || (count === counts.get(best) && jobId > best)) best = jobId
  }
  return best
}

export function searchProgress(activity: IndexerActivityStatus | undefined, indexerIds: readonly number[], now = Date.now()): SearchProgress {
  const asked = new Set(indexerIds)
  const scheduler = activity?.scheduler
  const running = scheduler?.inFlightTasks ?? []
  const queued = scheduler?.queuedTasks ?? []
  const jobId = searchJobId([...running, ...queued], asked)
  const job = jobId === null ? undefined : scheduler?.activeJobs.find(candidate => candidate.jobId === jobId)
  const ofJob = (tasks: readonly SchedulerTaskStatus[], state: WaitingState): WaitingIndexer[] =>
    tasks.filter(task => task.jobId === jobId).map(task => ({ indexerId: task.indexerId, name: task.indexerName, state }))
  const coolingById = new Map<number, WaitingIndexer>()
  for (const cooldown of activity?.cooldownIndexers ?? []) {
    if (!asked.has(cooldown.indexerId) || !cooldown.scopes.includes("query") || Date.parse(cooldown.cooldownEnd) <= now || coolingById.has(cooldown.indexerId)) continue
    coolingById.set(cooldown.indexerId, { indexerId: cooldown.indexerId, name: cooldown.indexerName, state: "cooldown", wait: { kind: cooldown.kind, until: cooldown.cooldownEnd } })
  }
  const cooling = Array.from(coolingById.values())
  const coolingIds = new Set(coolingById.keys())
  const waitingOn = [...cooling, ...[...ofJob(running, "running"), ...ofJob(queued, "queued")].filter(each => !coolingIds.has(each.indexerId))]
  return {
    answered: job ? Math.min(job.completedTasks, job.totalTasks) : null,
    total: job?.totalTasks ?? asked.size,
    waitingOn,
  }
}

export interface MissingIndexer {
  indexerId: number
  name: string
  status: SearchHistoryEntry["status"]
  error?: string
  wait?: IndexerWait
}

export function missingIndexers(entries: readonly SearchHistoryEntry[] | undefined, jobId: number | undefined): MissingIndexer[] {
  if (!jobId || !entries) return []
  const seen = new Set<number>()
  return entries.flatMap(entry => {
    if (entry.jobId !== jobId || entry.status === "success" || seen.has(entry.indexerId)) return []
    seen.add(entry.indexerId)
    return [{ indexerId: entry.indexerId, name: entry.indexerName, status: entry.status, error: entry.errorMessage, wait: entry.wait }]
  })
}

export function namedMissingIndexers(ids: readonly number[], fromHistory: readonly MissingIndexer[], indexers: readonly Pick<TorznabIndexer, "id" | "name">[] | undefined): MissingIndexer[] {
  const rows = new Map(fromHistory.map(each => [each.indexerId, each]))
  return ids.map(id => rows.get(id) ?? { indexerId: id, name: indexers?.find(indexer => indexer.id === id)?.name ?? String(id), status: "error" })
}
