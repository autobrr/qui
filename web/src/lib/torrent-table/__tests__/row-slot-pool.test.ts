/*
 * Copyright (c) 2026, s0up and the autobrr contributors.
 * SPDX-License-Identifier: GPL-2.0-or-later
 */

import { describe, expect, it } from "vitest"
import { assignRowSlots, createRowSlotPool, resetRowSlotPool } from "../row-slot-pool"

function range(start: number, length: number): number[] {
  return Array.from({ length }, (_, i) => start + i)
}

describe("assignRowSlots", () => {
  it("keeps staying rows on the same slot, reuses departing slots, and sorts output by slot ascending", () => {
    const pool = createRowSlotPool()
    const first = assignRowSlots(pool, range(0, 10))
    expect(first.map(entry => entry.slot)).toEqual(range(0, 10))
    expect(first.map(entry => entry.rowIndex)).toEqual(range(0, 10))

    const second = assignRowSlots(pool, range(4, 10))
    expect(second.map(entry => entry.slot)).toEqual(range(0, 10))

    const byRow = new Map(second.map(entry => [entry.rowIndex, entry.slot]))
    for (let row = 4; row < 10; row++) {
      expect(byRow.get(row)).toBe(row)
    }
    expect([byRow.get(10), byRow.get(11), byRow.get(12), byRow.get(13)].sort((a, b) => (a ?? 0) - (b ?? 0))).toEqual([0, 1, 2, 3])
    expect(pool.nextSlot).toBe(10)
  })

  it("maintains unique slots, stable staying assignments, and monotonic slot order across scroll and jump sequences", () => {
    const pool = createRowSlotPool()
    const windows = [
      range(0, 30),
      range(12, 30),
      range(25, 30),
      range(200, 30),
      range(185, 30),
      range(10, 20),
      range(10, 35),
      range(0, 15),
    ]

    let prevByRow = new Map<number, number>()
    for (const indices of windows) {
      const assignments = assignRowSlots(pool, indices)
      expect(assignments).toHaveLength(indices.length)

      const slots = assignments.map(entry => entry.slot)
      expect(new Set(slots).size).toBe(indices.length)
      for (let i = 1; i < slots.length; i++) {
        expect(slots[i]).toBeGreaterThan(slots[i - 1])
      }

      const nextByRow = new Map<number, number>()
      for (const entry of assignments) {
        expect(indices[entry.virtualPos]).toBe(entry.rowIndex)
        const prevSlot = prevByRow.get(entry.rowIndex)
        if (prevSlot !== undefined) {
          expect(entry.slot).toBe(prevSlot)
        }
        nextByRow.set(entry.rowIndex, entry.slot)
      }
      prevByRow = nextByRow
    }

    expect(pool.nextSlot).toBeLessThanOrEqual(35)
  })

  it("resets pool state when cleared or emptied and caps idle slots", () => {
    const pool = createRowSlotPool()
    assignRowSlots(pool, range(0, 20), 5)
    assignRowSlots(pool, range(0, 2), 5)
    expect(pool.freeSlots.length).toBeLessThanOrEqual(5)

    expect(assignRowSlots(pool, [])).toEqual([])
    expect(pool.nextSlot).toBe(0)
    expect(pool.indexToSlot.size).toBe(0)

    assignRowSlots(pool, range(50, 4))
    resetRowSlotPool(pool)
    expect(pool.nextSlot).toBe(0)
    expect(pool.indexToSlot.size).toBe(0)
  })
})
