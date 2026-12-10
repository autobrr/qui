/*
 * Copyright (c) 2026, s0up and the autobrr contributors.
 * SPDX-License-Identifier: GPL-2.0-or-later
 */

import {
  buildActionTarget,
  EMPTY_ACTION_TARGET,
  EMPTY_SELECTION,
  selectionReducer,
  type ActionTargetScope,
  type TorrentSelectionEvent,
  type TorrentSelectionState
} from "@/lib/torrent-selection"
import { makeTorrent } from "@/test/mockTorrent"
import type { TorrentFilters } from "@/types"
import { describe, expect, it } from "vitest"

function run(...events: TorrentSelectionEvent[]): TorrentSelectionState {
  return events.reduce(selectionReducer, EMPTY_SELECTION)
}

describe("selectionReducer prune", () => {
  it("drops ticked keys that left the live list and clears an active range run", () => {
    const state = run(
      { type: "tick", keys: ["a", "b", "c"], checked: true },
      { type: "extendRange", startKey: "b", cursorKey: "c", rangeKeys: ["b", "c"] },
      { type: "prune", liveKeys: new Set(["b", "d"]) }
    )
    expect([...state.selected]).toEqual(["b"])
    expect(state.rangeRun).toBeNull()
  })

  it("keeps the same state reference when every ticked key is still live", () => {
    const before = run({ type: "tick", keys: ["a", "b"], checked: true })
    const after = selectionReducer(before, { type: "prune", liveKeys: new Set(["a", "b", "c"]) })
    expect(after).toBe(before)
  })

  it("leaves Exclusions alone in Select all mode", () => {
    const before = run({ type: "selectAll" }, { type: "tick", keys: ["a"], checked: false })
    const after = selectionReducer(before, { type: "prune", liveKeys: new Set(["b"]) })
    expect(after).toBe(before)
    expect([...after.excluded]).toEqual(["a"])
  })
})

describe("buildActionTarget with liveKeys", () => {
  const [a, b, c, z] = [makeTorrent({ hash: "a" }), makeTorrent({ hash: "b" }), makeTorrent({ hash: "c" }), makeTorrent({ hash: "z" })]
  const sidebar: TorrentFilters = { status: ["active"], excludeStatus: [], categories: [], excludeCategories: [], tags: [], excludeTags: [], trackers: [], excludeTrackers: [] }
  const single: ActionTargetScope = { instanceId: 5, filters: sidebar, columnFilters: { expr: null, inBrowser: false }, search: "x", isCrossInstance: false }

  it("drops gone ticked keys immediately when all rows are loaded", () => {
    const target = buildActionTarget(
      run({ type: "tick", keys: ["a", "z"], checked: true }),
      single,
      { loaded: [a, b, c], ticked: [a, z], totalCount: 3, liveKeys: new Set(["a", "b", "c"]) }
    )
    expect(target).toEqual({ kind: "ticks", hashes: ["a"], count: 1, previewTorrents: [a] })
  })

  it("returns EMPTY_ACTION_TARGET when every ticked key left the live list", () => {
    const target = buildActionTarget(
      run({ type: "tick", keys: ["z"], checked: true }),
      single,
      { loaded: [a, b, c], ticked: [z], totalCount: 3, liveKeys: new Set(["a", "b", "c"]) }
    )
    expect(target).toBe(EMPTY_ACTION_TARGET)
  })

  it("counts only live rows in Select all mode when all rows are loaded and an Exclusion left", () => {
    const target = buildActionTarget(
      run({ type: "selectAll" }, { type: "tick", keys: ["z"], checked: false }),
      single,
      { loaded: [a, b, c], ticked: [], totalCount: 3, liveKeys: new Set(["a", "b", "c"]) }
    )
    expect(target).toEqual({
      kind: "selectAll",
      selectAll: { filters: { ...sidebar, expr: "" }, search: "x", excludeHashes: ["z"] },
      count: 3,
      previewTorrents: [a, b, c],
    })
  })
})
