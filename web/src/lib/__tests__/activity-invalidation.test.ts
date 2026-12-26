/*
 * Copyright (c) 2025-2026, s0up and the autobrr contributors.
 * SPDX-License-Identifier: GPL-2.0-or-later
 */

import { describe, expect, it, vi } from "vitest"
import { QueryClient, type QueryKey } from "@tanstack/react-query"
import { ACTIVITY_EVENT_KIND_VALUES, type ActivityEvent } from "@/types"
import {
  ACTIVITY_FEATURE_PREFIXES,
  activityQueryKeys,
  invalidateAllActivity,
  invalidateForActivity
} from "@/lib/activity-invalidation"

function isPrefixOf(prefix: QueryKey, key: QueryKey): boolean {
  return prefix.length <= key.length && prefix.every((segment, i) => segment === key[i])
}

function ev(partial: Partial<ActivityEvent> & Pick<ActivityEvent, "kind">): ActivityEvent {
  return { timestamp: "2026-01-01T00:00:00Z", ...partial }
}

describe("activityQueryKeys", () => {
  it("scopes instance-keyed feeds by instanceId when present", () => {
    expect(activityQueryKeys(ev({ kind: "backup.run", instanceId: 5 }))).toEqual([["instance-backups", 5], ["nav-status"]])
    expect(activityQueryKeys(ev({ kind: "orphanscan.run", instanceId: 3 }))).toEqual([["orphan-scan", 3]])
    expect(activityQueryKeys(ev({ kind: "discscan.run", instanceId: 3, resourceId: "7" }))).toEqual([["disc-scans", 3]])
    expect(activityQueryKeys(ev({ kind: "reannounce.activity", instanceId: 9 }))).toEqual([["instance-reannounce-activity", 9]])
    expect(activityQueryKeys(ev({ kind: "automation.activity", instanceId: 2 }))).toEqual([["automation-activity", 2], ["workflow-suggestions", 2], ["nav-status"]])
  })

  it("falls back to the feature prefix when no instanceId is present", () => {
    expect(activityQueryKeys(ev({ kind: "backup.run" }))).toEqual([["instance-backups"], ["nav-status"]])
    expect(activityQueryKeys(ev({ kind: "orphanscan.run" }))).toEqual([["orphan-scan"]])
  })

  it("keys dir-scan by directory id carried in resourceId", () => {
    expect(activityQueryKeys(ev({ kind: "dirscan.run", resourceId: "42" }))).toEqual([["dir-scan", "directory", 42]])
    expect(activityQueryKeys(ev({ kind: "dirscan.run" }))).toEqual([["dir-scan"]])
  })

  it("loads again the search status, the Library run lists, the live Library queries, and the System notices for a search event", () => {
    expect(activityQueryKeys(ev({ kind: "crossseed.search" }))).toEqual([
      ["cross-seed", "search-status"],
      ["cross-seed", "search-runs", "list"],
      ["cross-seed", "search-runs", "live"],
      ["system-notices"],
    ])
    expect(activityQueryKeys(ev({ kind: "crossseed.search", instanceId: 3 }))).toEqual([
      ["cross-seed", "search-status"],
      ["cross-seed", "search-runs", "list"],
      ["cross-seed", "search-runs", "live"],
      ["system-notices"],
    ])
  })

  it("uses global prefixes for global feeds", () => {
    expect(activityQueryKeys(ev({ kind: "crossseed.status" }))).toEqual([["cross-seed", "status"], ["cross-seed", "runs", "list"], ["cross-seed", "runs", "live"]])
    expect(activityQueryKeys(ev({ kind: "search.history" }))).toEqual([["searchHistory"]])
    expect(activityQueryKeys(ev({ kind: "indexer.activity" }))).toEqual([["indexer-activity"]])
    expect(activityQueryKeys(ev({ kind: "tracker.icons" }))).toEqual([["tracker-icons"]])
    expect(activityQueryKeys(ev({ kind: "theme.settings" }))).toEqual([["theme-settings"]])
    expect(activityQueryKeys(ev({ kind: "theme.custom" }))).toEqual([["custom-themes"]])
  })

  it("refreshes only the matching history and run when a recheck finishes", () => {
    expect(activityQueryKeys(ev({ kind: "runhistory.results", resourceId: "rss:42" }))).toEqual([["cross-seed", "runs", "live", 42]])
    expect(activityQueryKeys(ev({ kind: "runhistory.results", resourceId: "library:7" }))).toEqual([["cross-seed", "search-runs", "live", 7]])
    expect(activityQueryKeys(ev({ kind: "runhistory.results", resourceId: "rss:7:recheck" }))).toEqual([
      ["cross-seed", "runs", "list"],
      ["cross-seed", "runs", "results", 7],
    ])
    expect(activityQueryKeys(ev({ kind: "runhistory.results", resourceId: "library:7:recheck" }))).toEqual([
      ["cross-seed", "search-runs", "list"],
      ["cross-seed", "search-runs", "results", 7],
    ])
    expect(activityQueryKeys(ev({ kind: "runhistory.results", resourceId: "rss:x" }))).toEqual([
      ["cross-seed", "runs", "list"],
      ["cross-seed", "runs", "live"],
      ["cross-seed", "search-runs", "list"],
      ["cross-seed", "search-runs", "live"],
    ])
  })

  it("returns nothing for an unknown kind", () => {
    expect(activityQueryKeys(ev({ kind: "totally.unknown" as ActivityEvent["kind"] }))).toEqual([])
  })
})

describe("invalidateForActivity", () => {
  it("invalidates every matching key on the query client", () => {
    const invalidateQueries = vi.fn()
    const queryClient = { invalidateQueries } as unknown as QueryClient

    invalidateForActivity(queryClient, ev({ kind: "crossseed.search" }))

    expect(invalidateQueries).toHaveBeenCalledTimes(4)
    const calledKeys = invalidateQueries.mock.calls.map(([arg]) => (arg as { queryKey: QueryKey }).queryKey)
    expect(calledKeys).toEqual([
      ["cross-seed", "search-status"],
      ["cross-seed", "search-runs", "list"],
      ["cross-seed", "search-runs", "live"],
      ["system-notices"],
    ])
  })

  it("does nothing for an unknown kind", () => {
    const invalidateQueries = vi.fn()
    const queryClient = { invalidateQueries } as unknown as QueryClient
    invalidateForActivity(queryClient, ev({ kind: "nope" as ActivityEvent["kind"] }))
    expect(invalidateQueries).not.toHaveBeenCalled()
  })
})

describe("invalidateAllActivity", () => {
  it("invalidates every activity feature prefix exactly once", () => {
    const queryClient = new QueryClient()
    const invalidateQueries = vi.spyOn(queryClient, "invalidateQueries")

    invalidateAllActivity(queryClient)

    expect(invalidateQueries).toHaveBeenCalledTimes(ACTIVITY_FEATURE_PREFIXES.length)
    const calledKeys = invalidateQueries.mock.calls.map(([arg]) => (arg as { queryKey: QueryKey }).queryKey)
    expect(calledKeys).toEqual(ACTIVITY_FEATURE_PREFIXES)
  })

  it("covers the key family of every activity kind", () => {
    for (const kind of ACTIVITY_EVENT_KIND_VALUES) {
      const keys = activityQueryKeys(ev({ kind }))
      expect(keys.length).toBeGreaterThan(0)
      for (const key of keys) {
        const covered = ACTIVITY_FEATURE_PREFIXES.some(prefix => isPrefixOf(prefix, key))
        expect(covered, `no feature prefix covers ${JSON.stringify(key)} (kind ${kind})`).toBe(true)
      }
    }
  })
})
