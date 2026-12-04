/*
 * Copyright (c) 2026, s0up and the autobrr contributors.
 * SPDX-License-Identifier: GPL-2.0-or-later
 */

import { describe, expect, it } from "vitest"

import { HISTORY_WRITE_MS } from "@/lib/statistics"
import { chartQuery, heldPresetPeriod, transferRowsKey } from "@/lib/statistics-queries"

const START = Date.UTC(2026, 5, 10, 12, 0, 0)

describe("heldPresetPeriod", () => {
  it("holds one period and query key for each preset until a history write has passed, then gives a new one", () => {
    const first = heldPresetPeriod("30d", new Date(START))
    const day = heldPresetPeriod("24h", new Date(START + 1000))
    const later = heldPresetPeriod("30d", new Date(START + HISTORY_WRITE_MS - 1))
    const next = heldPresetPeriod("30d", new Date(START + HISTORY_WRITE_MS))

    expect(later).toBe(first)
    expect(transferRowsKey(1, chartQuery(later))).toEqual(transferRowsKey(1, chartQuery(first)))
    expect(day.to.getTime()).toBe(START + 1000)
    expect(heldPresetPeriod("24h", new Date(START + 2000))).toBe(day)
    expect(next).not.toBe(first)
    expect(next.to.getTime()).toBe(START + HISTORY_WRITE_MS)
    expect(transferRowsKey(1, chartQuery(next))).not.toEqual(transferRowsKey(1, chartQuery(first)))
  })

  it("gives a new period when the clock moved back before the held one", () => {
    const first = heldPresetPeriod("all", new Date(START))
    const earlier = heldPresetPeriod("all", new Date(START - 1000))

    expect(earlier).not.toBe(first)
    expect(earlier.to.getTime()).toBe(START - 1000)
  })
})
