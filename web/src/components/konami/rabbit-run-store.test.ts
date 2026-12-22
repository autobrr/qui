/*
 * Copyright (c) 2025-2026, s0up and the autobrr contributors.
 * SPDX-License-Identifier: GPL-2.0-or-later
 */

import { act, renderHook } from "@testing-library/react"
import { HttpResponse, http } from "msw"
import { afterAll, beforeEach, describe, expect, it, vi } from "vitest"
import { _resetClientSettingsForTests, applyServerSettings, seedAndMarkReady } from "@/lib/client-settings"
import { server } from "@/test/msw/server"
import { RESTART_MS, speedAt, type RabbitRun } from "./rabbit-run"
import { jumpRabbit, useBestScore, useRabbitRun } from "./rabbit-run-store"

const FRAME_MS = 16
const START_AT = 1000
const BEST_SCORE_KEY = "qui-rabbit-run-best"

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

function runIntoAnObstacle(game: { current: RabbitRun }) {
  for (let frame = 0; frame < 60; frame += 1) runFrame()
  act(() => jumpRabbit())
  for (let frame = 0; frame < 1000 && game.current.phase === "running"; frame += 1) runFrame()
}

function loadSavedSettings(settings: Record<string, string>) {
  act(() => {
    applyServerSettings(settings)
    seedAndMarkReady(settings)
  })
}

afterAll(() => {
  _resetClientSettingsForTests()
})

beforeEach(() => {
  localStorage.clear()
  _resetClientSettingsForTests()
  server.use(http.put("*/api/client-settings", () => HttpResponse.json({})))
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
})

describe("useRabbitRun", () => {
  it("moves the run on with each frame after the first jump", () => {
    const { result } = renderHook(() => useRabbitRun())
    runFrame()
    expect(result.current.phase).toBe("ready")
    expect(frames.size).toBe(0)

    act(() => jumpRabbit())
    runFrame()
    const afterOne = result.current.distance
    runFrame()

    expect(result.current.phase).toBe("running")
    expect(afterOne).toBeGreaterThan(0)
    expect(result.current.distance).toBeGreaterThan(afterOne)
  })

  it("freezes an airborne rabbit on blur and resumes the same jump on the next input", () => {
    const { result } = renderHook(() => useRabbitRun())
    act(() => jumpRabbit())
    runFrame()
    const jumping = result.current

    act(() => { window.dispatchEvent(new Event("blur")) })
    expect(frames.size).toBe(0)
    runFrame(5000)
    expect(result.current).toEqual({ ...jumping, phase: "paused" })

    act(() => jumpRabbit())
    expect(result.current).toEqual(jumping)
    runFrame()
    expect(result.current.distance).toBeGreaterThan(jumping.distance)
  })

  it("counts a long pause between two frames as one short frame", () => {
    const { result } = renderHook(() => useRabbitRun())
    act(() => jumpRabbit())

    runFrame(60_000)

    expect(result.current.distance).toBeLessThan(speedAt(0) * 0.1)
  })

  it("stops asking for frames when the last reader unmounts", () => {
    const { unmount } = renderHook(() => useRabbitRun())
    act(() => jumpRabbit())
    expect(frames.size).toBe(1)

    unmount()

    expect(frames.size).toBe(0)
  })

  it("sleeps once retry is available and restarts with a single frame loop", () => {
    const { result } = renderHook(() => useRabbitRun())
    runIntoAnObstacle(result)
    for (let elapsed = 0; elapsed < RESTART_MS; elapsed += FRAME_MS) runFrame()

    expect(result.current.restMs).toBeGreaterThanOrEqual(RESTART_MS)
    expect(frames.size).toBe(0)
    act(() => {
      jumpRabbit()
      jumpRabbit()
    })
    expect(frames.size).toBe(1)
    runFrame()
    expect(result.current.distance).toBeGreaterThan(0)
  })

  it("puts the rabbit back at the start and keeps the best score when the last reader unmounts", () => {
    const first = renderHook(() => useRabbitRun())
    act(() => jumpRabbit())
    for (let frame = 0; frame < 1000 && first.result.current.phase === "running"; frame += 1) runFrame()
    const crashed = first.result.current
    expect(crashed.phase).toBe("over")
    expect(crashed.best).toBeGreaterThan(0)

    first.unmount()
    const { result } = renderHook(() => useRabbitRun())

    expect(result.current.phase).toBe("ready")
    expect(result.current.distance).toBe(0)
    expect(result.current.best).toBe(crashed.best)
  })

  it("keeps the run going while a second reader stays", () => {
    const first = renderHook(() => useRabbitRun())
    const { result } = renderHook(() => useRabbitRun())
    act(() => jumpRabbit())
    runFrame()
    const before = result.current.distance

    first.unmount()
    runFrame()

    expect(result.current.distance).toBeGreaterThan(before)
  })
})

describe("useBestScore", () => {
  it("saves the best score when a run ends", () => {
    loadSavedSettings({})
    const game = renderHook(() => useRabbitRun())
    const best = renderHook(() => useBestScore())

    runIntoAnObstacle(game.result)

    expect(game.result.current.phase).toBe("over")
    expect(game.result.current.best).toBeGreaterThan(0)
    expect(localStorage.getItem(BEST_SCORE_KEY)).toBe(String(game.result.current.best))
    expect(best.result.current).toBe(game.result.current.best)
  })

  it("keeps a higher score that was saved before", () => {
    loadSavedSettings({ [BEST_SCORE_KEY]: "9000" })
    const game = renderHook(() => useRabbitRun())
    const best = renderHook(() => useBestScore())

    runIntoAnObstacle(game.result)

    expect(game.result.current.phase).toBe("over")
    expect(localStorage.getItem(BEST_SCORE_KEY)).toBe("9000")
    expect(best.result.current).toBe(9000)
  })

  it("saves nothing before the saved settings load, and shows the best score of this visit", () => {
    const game = renderHook(() => useRabbitRun())
    const best = renderHook(() => useBestScore())

    runIntoAnObstacle(game.result)

    expect(game.result.current.phase).toBe("over")
    expect(localStorage.getItem(BEST_SCORE_KEY)).toBeNull()
    expect(best.result.current).toBe(game.result.current.best)
  })

  it.each<{ name: string; saved: Record<string, string>; expected: (earlier: number) => string }>([
    { name: "saves a best score from before the settings loaded once they load", saved: {},expected: (earlier: number) => String(earlier) },
    { name: "keeps a higher saved score when the settings load after a run", saved: { [BEST_SCORE_KEY]: "9000" }, expected: () => "9000" },
  ])("$name", ({ saved, expected }) => {
    const game = renderHook(() => useRabbitRun())
    runIntoAnObstacle(game.result)
    const earlier = game.result.current.best
    expect(earlier).toBeGreaterThan(0)

    loadSavedSettings(saved)

    expect(localStorage.getItem(BEST_SCORE_KEY)).toBe(expected(earlier))
  })
})
