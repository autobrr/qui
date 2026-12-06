/*
 * Copyright (c) 2026, s0up and the autobrr contributors.
 * SPDX-License-Identifier: GPL-2.0-or-later
 */

import { describe, expect, it } from "vitest"
import {
  acknowledgeKnownCards,
  addCard,
  allPlacedCards,
  cloneDashboardLayout,
  DASHBOARD_CARD_IDS,
  DASHBOARD_LAYOUT_PRESETS,
  DEFAULT_DASHBOARD_LAYOUT,
  DEFAULT_SPLIT_PERCENT,
  hiddenCardIds,
  hideCard,
  MAX_SPLIT_PERCENT,
  MIN_SPLIT_PERCENT,
  moveCardToZone,
  newCardIds,
  parseDashboardLayout,
  parseZoneDropId,
  reorderCardInFlatOrder,
  reorderCardInZone,
  setLayoutColumnMode,
  snapSplitPercent,
  zoneDropId
} from "@/lib/dashboard-layout"

describe("parseDashboardLayout", () => {
  it.each(DASHBOARD_LAYOUT_PRESETS)("round-trips preset $id without loss", ({ layout }) => {
    const parsed = parseDashboardLayout(JSON.stringify(layout))
    expect(parsed).toEqual(layout)
    expect(parseDashboardLayout(JSON.stringify(parsed))).toEqual(parsed)
  })

  it("falls back to default on invalid JSON or empty zones", () => {
    expect(parseDashboardLayout("{bad json")).toEqual(DEFAULT_DASHBOARD_LAYOUT)
    expect(parseDashboardLayout(JSON.stringify({
      version: 1,
      columnMode: "2-col",
      splitPercent: 72,
      chartHeight: "standard",
      zones: { top: [], col1: [], col2: [], col3: [], bottom: [] },
    }))).toEqual(DEFAULT_DASHBOARD_LAYOUT)
  })

  it("deduplicates cards, drops unknown IDs, clamps splitPercent, and folds inactive columns", () => {
    const raw = JSON.stringify({
      version: 1,
      columnMode: "1-col",
      splitPercent: 999,
      chartHeight: "tall",
      zones: {
        top: ["library", "removed-future-card"],
        col1: ["instances", "library"],
        col2: ["speed-chart"],
        col3: ["storage", "instances"],
        bottom: [],
      },
      knownCards: ["library", "instances", "speed-chart", "storage"],
    })

    const parsed = parseDashboardLayout(raw)
    expect(parsed.columnMode).toBe("1-col")
    expect(parsed.splitPercent).toBe(MAX_SPLIT_PERCENT)
    expect(parsed.chartHeight).toBe("tall")
    expect(parsed.zones).toEqual({
      top: ["library"],
      col1: ["instances", "speed-chart", "storage"],
      col2: [],
      col3: [],
      bottom: [],
    })
    expect(parseDashboardLayout(JSON.stringify(parsed))).toEqual(parsed)
  })

  it("clamps too-small and non-finite split percentages", () => {
    const low = parseDashboardLayout(JSON.stringify({ ...DEFAULT_DASHBOARD_LAYOUT, splitPercent: 5 }))
    expect(low.splitPercent).toBe(MIN_SPLIT_PERCENT)

    const invalid = parseDashboardLayout(JSON.stringify({ ...DEFAULT_DASHBOARD_LAYOUT, splitPercent: "wide" }))
    expect(invalid.splitPercent).toBe(DEFAULT_SPLIT_PERCENT)
  })
})

describe("dashboard layout transitions", () => {
  it("preserves every placed card when switching between 3-col, 2-col, and 1-col", () => {
    const three = cloneDashboardLayout(DASHBOARD_LAYOUT_PRESETS.find(p => p.id === "threeColumn")!.layout)
    const before = new Set(allPlacedCards(three))

    const two = setLayoutColumnMode(three, "2-col")
    expect(two.zones.col3).toEqual([])
    expect(new Set(allPlacedCards(two))).toEqual(before)
    expect(allPlacedCards(two)).toHaveLength(before.size)

    const one = setLayoutColumnMode(two, "1-col")
    expect(one.zones.col2).toEqual([])
    expect(one.zones.col3).toEqual([])
    expect(new Set(allPlacedCards(one))).toEqual(before)
    expect(allPlacedCards(one)).toHaveLength(before.size)
  })

  it("ignores moves into inactive zones and moves cleanly into active zones", () => {
    const blocked = moveCardToZone(DEFAULT_DASHBOARD_LAYOUT, "instances", "col3")
    expect(blocked).toEqual(DEFAULT_DASHBOARD_LAYOUT)

    const moved = moveCardToZone(DEFAULT_DASHBOARD_LAYOUT, "instances", "top", 0)
    expect(moved.zones.top).toEqual(["instances"])
    expect(moved.zones.col1).toEqual(["speed-chart", "top-trackers"])
  })

  it("reorders cards within a zone and across zones in flat order", () => {
    const inZone = reorderCardInZone(DEFAULT_DASHBOARD_LAYOUT, "col1", 0, 2)
    expect(inZone.zones.col1).toEqual(["instances", "top-trackers", "speed-chart"])

    const across = reorderCardInFlatOrder(DEFAULT_DASHBOARD_LAYOUT, "needs-attention", -1)
    expect(across.zones.col1).toEqual(["speed-chart", "instances", "needs-attention", "top-trackers"])
    expect(across.zones.col2).toEqual(["storage", "library"])
  })

  it("hides and restores cards without duplicating them", () => {
    const hidden = hideCard(DEFAULT_DASHBOARD_LAYOUT, "top-trackers")
    expect(hiddenCardIds(hidden)).toEqual(["top-trackers"])

    const restored = addCard(hidden, "top-trackers")
    expect(hiddenCardIds(restored)).toEqual([])
    expect(restored.zones.col1).toContain("top-trackers")

    const duplicate = addCard(restored, "top-trackers")
    expect(duplicate).toEqual(restored)
  })

  it("flags cards absent from knownCards as new until acknowledged", () => {
    const olderLayout = parseDashboardLayout(JSON.stringify({
      ...DEFAULT_DASHBOARD_LAYOUT,
      zones: {
        top: [],
        col1: ["speed-chart", "instances"],
        col2: ["storage", "library"],
        col3: [],
        bottom: [],
      },
      knownCards: ["speed-chart", "instances", "storage", "library", "needs-attention"],
    }))

    expect(hiddenCardIds(olderLayout)).toEqual(["top-trackers", "needs-attention"])
    expect(newCardIds(olderLayout)).toEqual(["top-trackers"])

    const acknowledged = acknowledgeKnownCards(olderLayout)
    expect(newCardIds(acknowledged)).toEqual([])
    expect(acknowledged.knownCards).toEqual([...DASHBOARD_CARD_IDS])
  })

  it("snaps splitPercent to nearby ticks and parses zone drop IDs", () => {
    expect(snapSplitPercent(51)).toBe(50)
    expect(snapSplitPercent(71)).toBe(72)
    expect(snapSplitPercent(44)).toBe(44)
    expect(snapSplitPercent(10)).toBe(MIN_SPLIT_PERCENT)
    expect(snapSplitPercent(95)).toBe(MAX_SPLIT_PERCENT)

    expect(parseZoneDropId(zoneDropId("col2"))).toBe("col2")
    expect(parseZoneDropId("zone:unknown")).toBeNull()
    expect(parseZoneDropId("instances")).toBeNull()
  })
})
