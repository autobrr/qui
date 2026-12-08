/*
 * Copyright (c) 2026, s0up and the autobrr contributors.
 * SPDX-License-Identifier: GPL-2.0-or-later
 */

export interface RowSlotPool {
  indexToSlot: Map<number, number>
  freeSlots: number[]
  nextSlot: number
}

export interface RowSlotAssignment {
  slot: number
  rowIndex: number
  virtualPos: number
}

export function createRowSlotPool(): RowSlotPool {
  return {
    indexToSlot: new Map(),
    freeSlots: [],
    nextSlot: 0,
  }
}

export function resetRowSlotPool(pool: RowSlotPool): void {
  pool.indexToSlot.clear()
  pool.freeSlots.length = 0
  pool.nextSlot = 0
}

export function assignRowSlots(
  pool: RowSlotPool,
  indices: readonly number[],
  maxIdleSlots = 240
): RowSlotAssignment[] {
  if (indices.length === 0) {
    resetRowSlotPool(pool)
    return []
  }

  const active = new Set<number>(indices)
  let freedAny = false

  for (const [rowIndex, slot] of pool.indexToSlot) {
    if (!active.has(rowIndex)) {
      pool.indexToSlot.delete(rowIndex)
      pool.freeSlots.push(slot)
      freedAny = true
    }
  }

  if (freedAny && pool.freeSlots.length > 1) {
    pool.freeSlots.sort((a, b) => b - a)
  }

  const assignments = new Array<RowSlotAssignment>(indices.length)
  for (let i = 0; i < indices.length; i++) {
    const rowIndex = indices[i]
    let slot = pool.indexToSlot.get(rowIndex)
    if (slot === undefined) {
      const reused = pool.freeSlots.pop()
      slot = reused !== undefined ? reused : pool.nextSlot++
      pool.indexToSlot.set(rowIndex, slot)
    }
    assignments[i] = { slot, rowIndex, virtualPos: i }
  }

  assignments.sort((a, b) => a.slot - b.slot)

  if (pool.freeSlots.length > maxIdleSlots) {
    pool.freeSlots.splice(0, pool.freeSlots.length - maxIdleSlots)
  }

  return assignments
}
