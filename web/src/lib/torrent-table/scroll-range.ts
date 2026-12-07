/*
 * Copyright (c) 2026, s0up and the autobrr contributors.
 * SPDX-License-Identifier: GPL-2.0-or-later
 */

export interface ScrollMotionState {
  lastOffset: number
  lastTimeMs: number
  velocityPxPerMs: number
  lastDeltaPx: number
  lastMode: "rest" | "fast" | "teleport"
}

export function createScrollMotionState(): ScrollMotionState {
  return {
    lastOffset: 0,
    lastTimeMs: 0,
    velocityPxPerMs: 0,
    lastDeltaPx: 0,
    lastMode: "rest",
  }
}

export function resetScrollMotionState(motion: ScrollMotionState): void {
  motion.lastOffset = 0
  motion.lastTimeMs = 0
  motion.velocityPxPerMs = 0
  motion.lastDeltaPx = 0
  motion.lastMode = "rest"
}

export function recordScrollOffset(
  motion: ScrollMotionState,
  offset: number,
  isScrolling: boolean,
  nowMs: number
): void {
  if (!isScrolling) {
    motion.lastOffset = offset
    motion.lastTimeMs = nowMs
    motion.velocityPxPerMs = 0
    motion.lastDeltaPx = 0
    return
  }

  const deltaPx = offset - motion.lastOffset
  const dtMs = motion.lastTimeMs > 0 ? nowMs - motion.lastTimeMs : 0
  motion.lastOffset = offset
  motion.lastTimeMs = nowMs
  motion.lastDeltaPx = deltaPx

  if (deltaPx === 0) {
    return
  }

  if (dtMs <= 0 || dtMs > 180) {
    motion.velocityPxPerMs = deltaPx / 16
    return
  }

  const instantVelocity = deltaPx / Math.max(dtMs, 4)
  if ((motion.velocityPxPerMs > 0 && instantVelocity < 0) || (motion.velocityPxPerMs < 0 && instantVelocity > 0)) {
    motion.velocityPxPerMs = instantVelocity
    return
  }

  motion.velocityPxPerMs = motion.velocityPxPerMs * 0.45 + instantVelocity * 0.55
}

export interface DirectionalRangeParams {
  startIndex: number
  endIndex: number
  count: number
  rowHeight: number
  viewportHeight: number
  motion: ScrollMotionState
}

const REST_OVERSCAN_PX = 1600
const TOP_REST_LEAD_PX = 2600
const FAST_VELOCITY_PX_PER_MS = 0.4
const EXTREME_VELOCITY_PX_PER_MS = 80
const FAST_LEAD_PX = 2800
const EXTREME_LEAD_PX = 3600
const FAST_TRAIL_PX = 1200
const TELEPORT_OVERSCAN_ROWS = 12

export function computeDirectionalRange({
  startIndex,
  endIndex,
  count,
  rowHeight,
  viewportHeight,
  motion,
}: DirectionalRangeParams): number[] {
  if (count <= 0) {
    motion.lastMode = "rest"
    return []
  }

  const safeRowHeight = Math.max(1, rowHeight)
  const safeViewport = Math.max(safeRowHeight, viewportHeight)
  const teleportThresholdPx = Math.max(safeViewport * 6, 6000)

  let beforeRows: number
  let afterRows: number

  if (Math.abs(motion.lastDeltaPx) >= teleportThresholdPx) {
    beforeRows = TELEPORT_OVERSCAN_ROWS
    afterRows = TELEPORT_OVERSCAN_ROWS
    motion.lastMode = "teleport"
  } else {
    const absVelocity = Math.abs(motion.velocityPxPerMs)
    if (absVelocity >= FAST_VELOCITY_PX_PER_MS) {
      const leadPx = absVelocity >= EXTREME_VELOCITY_PX_PER_MS ? EXTREME_LEAD_PX : FAST_LEAD_PX
      const leadRows = Math.ceil(leadPx / safeRowHeight)
      const trailRows = Math.ceil(FAST_TRAIL_PX / safeRowHeight)
      if (motion.velocityPxPerMs > 0) {
        beforeRows = trailRows
        afterRows = leadRows
      } else {
        beforeRows = leadRows
        afterRows = trailRows
      }
      motion.lastMode = "fast"
    } else if (startIndex === 0) {
      beforeRows = 0
      afterRows = Math.ceil(TOP_REST_LEAD_PX / safeRowHeight)
      motion.lastMode = "rest"
    } else {
      const symmetricRows = Math.ceil(REST_OVERSCAN_PX / safeRowHeight)
      beforeRows = symmetricRows
      afterRows = symmetricRows
      motion.lastMode = "rest"
    }
  }

  const start = Math.max(0, startIndex - beforeRows)
  const end = Math.min(count - 1, endIndex + afterRows)
  const len = end - start + 1
  const indices = new Array<number>(len)
  for (let i = 0; i < len; i++) {
    indices[i] = start + i
  }
  return indices
}
