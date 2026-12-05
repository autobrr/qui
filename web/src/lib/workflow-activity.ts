/*
 * Copyright (c) 2026, s0up and the autobrr contributors.
 * SPDX-License-Identifier: GPL-2.0-or-later
 */

import { api } from "@/lib/api"
import type { AutomationActivity, AutomationActivityRun, AutomationActivityRunItem } from "@/types"
import { infiniteQueryOptions } from "@tanstack/react-query"

export const runSummaryActions = new Set<AutomationActivity["action"]>([
  "tags_changed",
  "category_changed",
  "speed_limits_changed",
  "share_limits_changed",
  "paused",
  "resumed",
  "rechecked",
  "reannounced",
  "auto_managed",
  "moved",
  "exported_to_instance",
  "unregistered_wait_started",
  "unregistered_wait_ended",
])

export function isRunSummary(event: AutomationActivity): boolean {
  if (event.action === "dry_run_no_match" || event.action === "rule_skipped") return false
  if (event.hash !== "") return false
  return event.outcome === "dry-run"
    || (event.outcome === "success" && runSummaryActions.has(event.action))
}

export function runResultActivity(activities: readonly AutomationActivity[] | undefined): AutomationActivity | undefined {
  return activities?.find(isRunSummary)
}

export function keepRecentActivity(events: readonly AutomationActivity[], keepDays: number, now: number): AutomationActivity[] {
  if (keepDays <= 0) return []
  const cutoff = now - keepDays * 24 * 60 * 60 * 1000
  return events.filter(event => Date.parse(event.createdAt) >= cutoff)
}

const RUN_PAGE_SIZE = 200

export function isRunNotAvailable(error: unknown): boolean {
  if (!(error instanceof Error)) return false
  const message = error.message.toLowerCase()
  return ["not available", "status: 404", "http error! status: 404"].some(fragment => message.includes(fragment))
}

export function activityRunQueryOptions(instanceId: number, activityId: number) {
  return infiniteQueryOptions({
    queryKey: ["automation-activity-run", instanceId, activityId],
    queryFn: ({ pageParam }) => api.getAutomationActivityRun(instanceId, activityId, { limit: RUN_PAGE_SIZE, offset: pageParam }),
    initialPageParam: 0,
    getNextPageParam: (lastPage: AutomationActivityRun, pages: AutomationActivityRun[]) => {
      const loaded = pages.reduce((sum, page) => sum + page.items.length, 0)
      return lastPage.items.length > 0 && loaded < lastPage.total ? pages.length * RUN_PAGE_SIZE : undefined
    },
    retry: (failureCount, error) => !isRunNotAvailable(error) && failureCount < 2,
    staleTime: 30000,
  })
}

export function uniqueRunItems(pages: readonly AutomationActivityRun[] | undefined): AutomationActivityRunItem[] {
  const seen = new Set<string>()
  const items: AutomationActivityRunItem[] = []
  for (const page of pages ?? []) {
    for (const item of page.items) {
      if (seen.has(item.hash)) continue
      seen.add(item.hash)
      items.push(item)
    }
  }
  return items
}
