/*
 * Copyright (c) 2026, s0up and the autobrr contributors.
 * SPDX-License-Identifier: GPL-2.0-or-later
 */

import { describe, expect, it } from "vitest"
import { nextScrollWindow, type ScrollSample, type ScrollWindow } from "../scroll-window"

const ROW_HEIGHT = 40
const VISIBLE_ROWS = 20

function sample(firstVisible: number, time: number, isScrolling = true, count = 10_000): ScrollSample {
  return {
    startIndex: firstVisible,
    endIndex: Math.min(count - 1, firstVisible + VISIBLE_ROWS - 1),
    count,
    rowHeight: ROW_HEIGHT,
    offset: firstVisible * ROW_HEIGHT,
    time,
    isScrolling,
  }
}

function play(samples: ScrollSample[]): ScrollWindow[] {
  const windows: ScrollWindow[] = []
  for (const next of samples) {
    windows.push(nextScrollWindow(windows.at(-1) ?? null, next))
  }
  return windows
}

function drawn(scrollWindow: ScrollWindow): [number, number] {
  return [scrollWindow.start, scrollWindow.end]
}

function reach(scrollWindow: ScrollWindow): [number, number] {
  return [scrollWindow.reachStart, scrollWindow.reachEnd]
}

describe("nextScrollWindow", () => {
  it("draws a 160 px margin on both sides at rest, clamps it to the list, and lets the scroll reach only the visible rows", () => {
    const [middle] = play([sample(100, 0, false)])
    expect(drawn(middle)).toEqual([96, 123])
    expect(reach(middle)).toEqual([100, 119])

    const [short] = play([sample(0, 0, false, 22)])
    expect(drawn(short)).toEqual([0, 21])
  })

  it("shrinks the lead again above 6 px/ms and drops it at 12 px/ms", () => {
    const fast = play([sample(100, 0, false), sample(145, 200)])
    expect(fast[1].velocity).toBe(9)
    expect(drawn(fast[1])).toEqual([141, 176])

    const flick = play([sample(100, 0, false), sample(170, 200)])
    expect(flick[1].velocity).toBe(14)
    expect(drawn(flick[1])).toEqual([166, 193])
  })

  it("reaches only the visible rows on the first update in a new direction", () => {
    const down = play([sample(100, 0, false), sample(102, 40), sample(104, 80), sample(103, 100), sample(102, 120)])
    expect(reach(down[1])).toEqual([102, 121])
    expect(reach(down[3])).toEqual([103, 122])
    expect(reach(down[4])).toEqual([95, 121])

    const up = play([sample(100, 0, false), sample(98, 40), sample(96, 80), sample(97, 100), sample(98, 120)])
    expect(reach(up[1])).toEqual([98, 117])
    expect(reach(up[3])).toEqual([97, 116])
    expect(reach(up[4])).toEqual([98, 124])
  })

  it("keeps the reach while the direction holds, inside a list that shrinks, and returns it to the visible rows on a stop", () => {
    const down = play([sample(100, 0, false), sample(103, 20), sample(106, 40), sample(107, 42.5)])
    expect(down[2].reachEnd).toBe(145)
    expect(down[3].velocity).toBe(16)
    expect(down[3].reachEnd).toBe(145)
    expect(reach(nextScrollWindow(down[3], sample(107, 300, false)))).toEqual([107, 126])
    expect(reach(nextScrollWindow(down[2], sample(107, 60, true, 135)))).toEqual([107, 134])

    const up = play([sample(200, 0, false), sample(197, 20), sample(194, 40), sample(193, 42.5)])
    expect(up[2].reachStart).toBe(174)
    expect(up[3].reachStart).toBe(174)
  })

  it("never draws more than the largest lead, and never lets the scroll reach a row that is neither visible nor already drawn", () => {
    let seed = 7
    const random = () => {
      seed = (seed * 1103515245 + 12345) % 2147483648
      return seed / 2147483648
    }
    let count = 400
    let first = 0
    let time = 0
    let previous: ScrollWindow | null = null
    for (let step = 0; step < 2000; step++) {
      const stride = Math.round((random() - 0.5) * (random() < 0.1 ? 600 : 30))
      if (random() < 0.05) {
        count = 100 + Math.round(random() * 300)
      }
      first = Math.max(0, Math.min(count - VISIBLE_ROWS, first + stride))
      time += Math.round(random() * 40)
      const current = sample(first, time, random() < 0.9, count)
      const next: ScrollWindow = nextScrollWindow(previous, current)

      expect(next.start).toBeGreaterThanOrEqual(0)
      expect(next.end).toBeLessThan(count)
      expect(next.end - next.start + 1).toBeLessThanOrEqual(VISIBLE_ROWS + 4 + 23)
      expect(next.start).toBeLessThanOrEqual(next.reachStart)
      expect(next.reachStart).toBeLessThanOrEqual(current.startIndex)
      expect(next.reachEnd).toBeGreaterThanOrEqual(current.endIndex)
      expect(next.reachEnd).toBeLessThanOrEqual(next.end)
      if (previous) {
        expect(next.reachStart).toBeGreaterThanOrEqual(Math.min(previous.start, current.startIndex))
        expect(next.reachEnd).toBeLessThanOrEqual(Math.max(previous.end, current.endIndex))
      }
      if (next.velocity === 0) {
        expect(reach(next)).toEqual([current.startIndex, current.endIndex])
      }
      previous = next
    }
  })
})
