/*
 * Copyright (c) 2026, s0up and the autobrr contributors.
 * SPDX-License-Identifier: GPL-2.0-or-later
 */

const REST_OVERSCAN_PX = 160
const LOOKAHEAD_MS = 150
const PEAK_LEAD_SPEED_PX_PER_MS = 6

export interface ScrollSample {
  startIndex: number
  endIndex: number
  count: number
  rowHeight: number
  offset: number
  time: number
  isScrolling: boolean
}

export interface ScrollWindow {
  offset: number
  time: number
  velocity: number
  start: number
  end: number
  reachStart: number
  reachEnd: number
}

function leadPx(speed: number): number {
  return Math.min(speed, 2 * PEAK_LEAD_SPEED_PX_PER_MS - speed) * LOOKAHEAD_MS
}

function scrollVelocity(previous: ScrollWindow | null, sample: ScrollSample): number {
  if (!previous || !sample.isScrolling) {
    return 0
  }
  const moved = sample.offset - previous.offset
  if (moved === 0) {
    return previous.velocity
  }
  const elapsed = sample.time - previous.time
  return elapsed > 0 ? moved / elapsed : 0
}

export function nextScrollWindow(previous: ScrollWindow | null, sample: ScrollSample): ScrollWindow {
  const velocity = scrollVelocity(previous, sample)
  const restRows = Math.ceil(REST_OVERSCAN_PX / sample.rowHeight)
  const reachRows = Math.ceil(leadPx(Math.abs(velocity)) / sample.rowHeight)
  const leadRows = Math.max(restRows, reachRows)

  let start = sample.startIndex - (velocity < 0 ? leadRows : restRows)
  let end = sample.endIndex + (velocity > 0 ? leadRows : restRows)
  let reachStart = sample.startIndex
  let reachEnd = sample.endIndex
  if (previous && velocity < 0) {
    start = Math.min(start, previous.start)
    if (previous.velocity < 0) {
      reachStart = Math.min(reachStart, Math.max(previous.start, Math.min(sample.startIndex - reachRows, previous.reachStart)))
    }
  }
  if (previous && velocity > 0) {
    end = Math.max(end, previous.end)
    if (previous.velocity > 0) {
      reachEnd = Math.max(reachEnd, Math.min(previous.end, Math.max(sample.endIndex + reachRows, previous.reachEnd)))
    }
  }
  start = Math.max(0, start)
  end = Math.min(sample.count - 1, end)

  return { offset: sample.offset, time: sample.time, velocity, start, end, reachStart, reachEnd: Math.min(end, reachEnd) }
}
