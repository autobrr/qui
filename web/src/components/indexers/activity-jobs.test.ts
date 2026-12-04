/*
 * Copyright (c) 2026, s0up and the autobrr contributors.
 * SPDX-License-Identifier: GPL-2.0-or-later
 */

import { describe, expect, it } from "vitest"

import { activityJobs } from "@/components/indexers/activity-jobs"
import type { SchedulerTaskStatus } from "@/types"

function task(jobId: number, taskId: number, createdAt: string, extra: Partial<SchedulerTaskStatus> = {}): SchedulerTaskStatus {
  return { jobId, taskId, indexerId: taskId, indexerName: `Indexer ${taskId}`, priority: "background", createdAt, isRss: false, ...extra }
}

describe("activityJobs", () => {
  it("gives one job per job id, running jobs first, with its first start and its progress", () => {
    const jobs = activityJobs({
      inFlightTasks: [task(2, 4, "2026-12-01T12:00:05Z", { priority: "interactive" })],
      queuedTasks: [
        task(1, 1, "2026-12-01T11:59:00Z"),
        task(2, 5, "2026-12-01T12:00:01Z", { priority: "interactive", isRss: true }),
        task(1, 2, "2026-12-01T11:58:00Z"),
      ],
      activeJobs: [{ jobId: 1, totalTasks: 4, completedTasks: 2 }, { jobId: 2, totalTasks: 3, completedTasks: 1 }],
      queueLength: 3,
      workerCount: 4,
      workersInUse: 1,
    })

    expect(jobs.map((job) => job.jobId)).toEqual([2, 1])
    expect(jobs[0]).toMatchObject({
      priority: "interactive",
      isRss: true,
      startedAt: "2026-12-01T12:00:01Z",
      progress: { completed: 1, total: 3 },
    })
    expect(jobs[0].running.map((item) => item.taskId)).toEqual([4])
    expect(jobs[0].queued.map((item) => item.taskId)).toEqual([5])
    expect(jobs[1]).toMatchObject({ startedAt: "2026-12-01T11:58:00Z", progress: { completed: 2, total: 4 }, running: [] })
  })

  it("gives no job without a scheduler", () => {
    expect(activityJobs(undefined)).toEqual([])
  })
})
