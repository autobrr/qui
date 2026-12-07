/*
 * Copyright (c) 2026, s0up and the autobrr contributors.
 * SPDX-License-Identifier: GPL-2.0-or-later
 */

import { describe, expect, it } from "vitest"
import {
  computeDirectionalRange,
  createScrollMotionState,
  recordScrollOffset,
  resetScrollMotionState
} from "../scroll-range"

describe("computeDirectionalRange", () => {
  it("expands overscan ahead of scroll direction while preserving reversal trail", () => {
    const motion = createScrollMotionState()
    recordScrollOffset(motion, 1000, true, 100)
    recordScrollOffset(motion, 2000, true, 116)

    const down = computeDirectionalRange({
      startIndex: 200,
      endIndex: 235,
      count: 5000,
      rowHeight: 26,
      viewportHeight: 900,
      motion,
    })
    const downBefore = 200 - down[0]
    const downAfter = down[down.length - 1] - 235
    expect(motion.lastMode).toBe("fast")
    expect(downAfter).toBeGreaterThan(downBefore)
    expect(downAfter * 26).toBeGreaterThanOrEqual(2800)
    expect(downBefore * 26).toBeGreaterThanOrEqual(1200)

    recordScrollOffset(motion, 1000, true, 132)
    const up = computeDirectionalRange({
      startIndex: 160,
      endIndex: 195,
      count: 5000,
      rowHeight: 26,
      viewportHeight: 900,
      motion,
    })
    const upBefore = 160 - up[0]
    const upAfter = up[up.length - 1] - 195
    expect(motion.lastMode).toBe("fast")
    expect(upBefore).toBeGreaterThan(upAfter)
    expect(upBefore * 26).toBeGreaterThanOrEqual(2800)
    expect(upAfter * 26).toBeGreaterThanOrEqual(1200)
  })

  it("keeps fast runway for wheel bursts and shrinks overscan only on large disjoint teleports", () => {
    const motion = createScrollMotionState()
    recordScrollOffset(motion, 0, true, 100)
    recordScrollOffset(motion, 3600, true, 116)

    const wheelBurst = computeDirectionalRange({
      startIndex: 138,
      endIndex: 173,
      count: 5000,
      rowHeight: 26,
      viewportHeight: 900,
      motion,
    })
    expect(motion.lastMode).toBe("fast")
    expect(wheelBurst[wheelBurst.length - 1] - 173).toBeGreaterThan(100)

    recordScrollOffset(motion, 60000, true, 132)
    const teleport = computeDirectionalRange({
      startIndex: 2300,
      endIndex: 2335,
      count: 5000,
      rowHeight: 26,
      viewportHeight: 900,
      motion,
    })
    expect(motion.lastMode).toBe("teleport")
    expect(2300 - teleport[0]).toBe(12)
    expect(teleport[teleport.length - 1] - 2335).toBe(12)
  })

  it("uses resting lead at top, symmetric resting overscan mid-list, and respects list bounds", () => {
    const motion = createScrollMotionState()
    const top = computeDirectionalRange({
      startIndex: 0,
      endIndex: 35,
      count: 1000,
      rowHeight: 26,
      viewportHeight: 900,
      motion,
    })
    expect(motion.lastMode).toBe("rest")
    expect(top[0]).toBe(0)
    expect(top[top.length - 1]).toBe(135)

    const mid = computeDirectionalRange({
      startIndex: 400,
      endIndex: 435,
      count: 1000,
      rowHeight: 26,
      viewportHeight: 900,
      motion,
    })
    expect(400 - mid[0]).toBe(mid[mid.length - 1] - 435)

    const small = computeDirectionalRange({
      startIndex: 0,
      endIndex: 4,
      count: 5,
      rowHeight: 40,
      viewportHeight: 900,
      motion,
    })
    expect(small).toEqual([0, 1, 2, 3, 4])

    expect(computeDirectionalRange({
      startIndex: 0,
      endIndex: 0,
      count: 0,
      rowHeight: 26,
      viewportHeight: 900,
      motion,
    })).toEqual([])

    recordScrollOffset(motion, 500, true, 100)
    resetScrollMotionState(motion)
    expect(motion.velocityPxPerMs).toBe(0)
    expect(motion.lastDeltaPx).toBe(0)
    expect(motion.lastMode).toBe("rest")
  })
})
