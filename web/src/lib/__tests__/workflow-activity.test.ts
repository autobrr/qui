/*
 * Copyright (c) 2026, s0up and the autobrr contributors.
 * SPDX-License-Identifier: GPL-2.0-or-later
 */

import { isRunSummary, keepRecentActivity, runResultActivity } from "@/lib/workflow-activity"
import type { AutomationActivity } from "@/types"
import { describe, expect, it } from "vitest"

function activity(overrides: Partial<AutomationActivity>): AutomationActivity {
  return {
    id: 1,
    instanceId: 1,
    hash: "",
    action: "tags_changed",
    outcome: "success",
    createdAt: "2026-12-01T12:00:00Z",
    ...overrides,
  }
}

describe("isRunSummary", () => {
  it("opens a run of many torrents and not a single torrent", () => {
    expect(isRunSummary(activity({ action: "moved" }))).toBe(true)
    expect(isRunSummary(activity({ action: "deleted_condition", outcome: "dry-run" }))).toBe(true)
    expect(isRunSummary(activity({ action: "moved", hash: "abc" }))).toBe(false)
    expect(isRunSummary(activity({ action: "dry_run_no_match", outcome: "dry-run" }))).toBe(false)
    expect(isRunSummary(activity({ action: "deleted_condition", outcome: "success" }))).toBe(false)
  })
})

describe("runResultActivity", () => {
  it("picks the first run summary of a result", () => {
    const summary = activity({ id: 7, action: "paused", outcome: "dry-run" })
    expect(runResultActivity([activity({ id: 6, action: "rule_skipped" }), summary])).toBe(summary)
    expect(runResultActivity([activity({ action: "dry_run_no_match", outcome: "dry-run" })])).toBeUndefined()
    expect(runResultActivity(undefined)).toBeUndefined()
  })
})

describe("keepRecentActivity", () => {
  const now = Date.parse("2026-12-03T12:00:00Z")
  const events = [
    activity({ id: 1, createdAt: "2026-12-03T10:00:00Z" }),
    activity({ id: 2, createdAt: "2026-12-01T10:00:00Z" }),
    activity({ id: 3, createdAt: "2026-11-20T10:00:00Z" }),
  ]

  it("keeps the events of the last days the user picked", () => {
    expect(keepRecentActivity(events, 1, now).map(event => event.id)).toEqual([1])
    expect(keepRecentActivity(events, 3, now).map(event => event.id)).toEqual([1, 2])
  })

  it("keeps nothing for Delete all", () => {
    expect(keepRecentActivity(events, 0, now)).toEqual([])
  })
})
