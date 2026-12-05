/*
 * Copyright (c) 2026, s0up and the autobrr contributors.
 * SPDX-License-Identifier: GPL-2.0-or-later
 */

import { describe, expect, it } from "vitest"

import { missingIndexers, namedMissingIndexers, searchProgress } from "@/lib/search-progress"
import type { IndexerActivityStatus, SchedulerTaskStatus, SearchHistoryEntry } from "@/types"

const NOW = Date.parse("2026-12-03T12:00:00Z")

function task(jobId: number, indexerId: number, edit: Partial<SchedulerTaskStatus> = {}): SchedulerTaskStatus {
  return { jobId, taskId: jobId * 100 + indexerId, indexerId, indexerName: `Indexer ${indexerId}`, priority: "interactive", createdAt: "2026-12-03T11:59:00Z", isRss: false, ...edit }
}

function activity(edit: Partial<NonNullable<IndexerActivityStatus["scheduler"]>>, cooldownIndexers: IndexerActivityStatus["cooldownIndexers"] = []): IndexerActivityStatus {
  return {
    scheduler: { queuedTasks: [], inFlightTasks: [], activeJobs: [], queueLength: 0, workerCount: 4, workersInUse: 0, ...edit },
    cooldownIndexers,
  }
}

describe("searchProgress", () => {
  it("counts the answered indexers of the job that runs the asked indexers, and names the ones it waits on", () => {
    const status = activity({
      inFlightTasks: [task(7, 2), task(9, 1, { priority: "background" })],
      queuedTasks: [task(7, 3)],
      activeJobs: [{ jobId: 7, totalTasks: 5, completedTasks: 3 }, { jobId: 9, totalTasks: 1, completedTasks: 0 }],
    })

    expect(searchProgress(status, [1, 2, 3, 4, 5], NOW)).toEqual({
      answered: 3,
      total: 5,
      waitingOn: [
        { indexerId: 2, name: "Indexer 2", state: "running" },
        { indexerId: 3, name: "Indexer 3", state: "queued" },
      ],
    })
  })

  it("gives no count before the scheduler lists the job or without activity data, and names an asked indexer that waits out a rate limit once", () => {
    const cooldown = { indexerId: 4, indexerName: "Indexer 4", cooldownEnd: "2026-12-03T12:05:00Z", kind: "rate_limit" as const, scopes: ["query" as const] }
    const status = activity({}, [cooldown, { ...cooldown, scopes: ["grab"] }, { ...cooldown, indexerId: 8 }, { ...cooldown, indexerId: 5, cooldownEnd: "2026-12-03T11:00:00Z" }])

    expect(searchProgress(status, [4, 5], NOW)).toEqual({
      answered: null,
      total: 2,
      waitingOn: [{ indexerId: 4, name: "Indexer 4", state: "cooldown", wait: { kind: "rate_limit", until: "2026-12-03T12:05:00Z" } }],
    })
    expect(searchProgress(undefined, [1, 2], NOW)).toEqual({ answered: null, total: 2, waitingOn: [] })
  })
})

describe("missingIndexers", () => {
  const entry = (edit: Partial<SearchHistoryEntry>): SearchHistoryEntry => ({
    id: 1, jobId: 7, taskId: 1, indexerId: 1, indexerName: "Indexer 1", priority: "interactive", status: "success", resultCount: 3,
    startedAt: "2026-12-03T11:59:00Z", completedAt: "2026-12-03T11:59:30Z", durationMs: 30000, ...edit,
  })

  it("lists each indexer of the job that did not answer, once, with its reason", () => {
    const entries = [
      entry({ id: 1, indexerId: 1 }),
      entry({ id: 2, indexerId: 2, indexerName: "Indexer 2", status: "error", errorMessage: "timeout" }),
      entry({ id: 3, indexerId: 2, indexerName: "Indexer 2", status: "error", errorMessage: "timeout" }),
      entry({ id: 4, indexerId: 3, indexerName: "Indexer 3", status: "rate_limited", wait: { kind: "rate_limit", until: "2026-12-03T12:05:00Z" } }),
      entry({ id: 5, indexerId: 4, jobId: 8, status: "error" }),
    ]

    expect(missingIndexers(entries, 7)).toEqual([
      { indexerId: 2, name: "Indexer 2", status: "error", error: "timeout", wait: undefined },
      { indexerId: 3, name: "Indexer 3", status: "rate_limited", error: undefined, wait: { kind: "rate_limit", until: "2026-12-03T12:05:00Z" } },
    ])
  })

  it("lists nothing for a response without a job", () => {
    expect(missingIndexers([entry({ status: "error" })], undefined)).toEqual([])
  })

  it("names each indexer the answer lists by its history row, else by the indexer list", () => {
    const fromHistory = missingIndexers([entry({ indexerId: 2, indexerName: "Indexer 2", status: "error", errorMessage: "timeout" })], 7)

    expect(namedMissingIndexers([2, 5], fromHistory, [{ id: 5, name: "Indexer 5" }])).toEqual([
      { indexerId: 2, name: "Indexer 2", status: "error", error: "timeout", wait: undefined },
      { indexerId: 5, name: "Indexer 5", status: "error" },
    ])
  })
})
