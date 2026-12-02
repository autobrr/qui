/*
 * Copyright (c) 2025-2026, s0up and the autobrr contributors.
 * SPDX-License-Identifier: GPL-2.0-or-later
 */

import { act, renderHook } from "@testing-library/react"
import { beforeEach, describe, expect, it, vi } from "vitest"
import { speedAt } from "./rabbit-run"
import { jumpRabbit, resetRabbitRun, useRabbitRun } from "./rabbit-run-store"

const FRAME_MS = 16
const START_AT = 1000

let frames: Map<number, FrameRequestCallback>
let nextHandle: number
let now: number

function runFrame(ms = FRAME_MS) {
  now += ms
  const waiting = [...frames.values()]
  frames.clear()
  act(() => {
    for (const callback of waiting) callback(now)
  })
}

beforeEach(() => {
  frames = new Map()
  nextHandle = 0
  now = START_AT
  vi.spyOn(performance, "now").mockImplementation(() => now)
  vi.spyOn(Math, "random").mockReturnValue(0)
  vi.stubGlobal("requestAnimationFrame", (callback: FrameRequestCallback) => {
    nextHandle += 1
    frames.set(nextHandle, callback)
    return nextHandle
  })
  vi.stubGlobal("cancelAnimationFrame", (handle: number) => {
    frames.delete(handle)
  })
  act(() => resetRabbitRun())
})

describe("useRabbitRun", () => {
  it("moves the run on with each frame after the first jump", () => {
    const { result } = renderHook(() => useRabbitRun())
    runFrame()
    expect(result.current.phase).toBe("ready")

    act(() => jumpRabbit())
    runFrame()
    const afterOne = result.current.distance
    runFrame()

    expect(result.current.phase).toBe("running")
    expect(afterOne).toBeGreaterThan(0)
    expect(result.current.distance).toBeGreaterThan(afterOne)
  })

  it("counts a long pause between two frames as one short frame", () => {
    const { result } = renderHook(() => useRabbitRun())
    act(() => jumpRabbit())

    runFrame(60_000)

    expect(result.current.distance).toBeLessThan(speedAt(0) * 0.1)
  })

  it("stops asking for frames when the last reader unmounts", () => {
    const { unmount } = renderHook(() => useRabbitRun())
    expect(frames.size).toBe(1)

    unmount()

    expect(frames.size).toBe(0)
  })

  it("puts the rabbit back at the start and keeps the best score", () => {
    const { result } = renderHook(() => useRabbitRun())
    act(() => jumpRabbit())
    for (let frame = 0; frame < 1000 && result.current.phase === "running"; frame += 1) runFrame()
    const crashed = result.current
    expect(crashed.phase).toBe("over")
    expect(crashed.best).toBeGreaterThan(0)

    act(() => resetRabbitRun())

    expect(result.current.phase).toBe("ready")
    expect(result.current.distance).toBe(0)
    expect(result.current.best).toBe(crashed.best)
  })
})
