/*
 * Copyright (c) 2026, s0up and the autobrr contributors.
 * SPDX-License-Identifier: GPL-2.0-or-later
 */

import type { SchedulerStatus, SchedulerTaskStatus, TorrentName } from "@/types"

export interface ActivityJob {
  jobId: number
  priority: string
  isRss: boolean
  startedAt: string
  running: SchedulerTaskStatus[]
  queued: SchedulerTaskStatus[]
  progress?: { completed: number; total: number }
  query?: TorrentName
  releaseName?: TorrentName
}

export function activityJobs(scheduler: SchedulerStatus | undefined): ActivityJob[] {
  if (!scheduler) return []
  const jobs = new Map<number, ActivityJob>()
  const add = (task: SchedulerTaskStatus, kind: "running" | "queued") => {
    const job = jobs.get(task.jobId) ?? { jobId: task.jobId, priority: task.priority, isRss: false, startedAt: task.createdAt, running: [], queued: [] }
    job[kind].push(task)
    job.isRss ||= task.isRss
    if (Date.parse(task.createdAt) < Date.parse(job.startedAt)) job.startedAt = task.createdAt
    jobs.set(task.jobId, job)
  }
  scheduler.inFlightTasks.forEach((task) => add(task, "running"))
  scheduler.queuedTasks.forEach((task) => add(task, "queued"))
  for (const { jobId, completedTasks, totalTasks, query, releaseName } of scheduler.activeJobs) {
    const job = jobs.get(jobId)
    if (!job) continue
    job.progress = { completed: completedTasks, total: totalTasks }
    job.query = query
    job.releaseName = releaseName
  }
  return [...jobs.values()]
}
