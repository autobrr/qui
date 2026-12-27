/*
 * Copyright (c) 2026, s0up and the autobrr contributors.
 * SPDX-License-Identifier: GPL-2.0-or-later
 */

import { startBackgroundTimer } from "@/lib/background-timer"
import { afterEach, beforeEach, expect, it, vi } from "vitest"

class FakeWorker {
  static instances: FakeWorker[] = []
  onmessage: (() => void) | null = null
  onerror: (() => void) | null = null
  posted: unknown[] = []
  terminated = false

  constructor() {
    FakeWorker.instances.push(this)
  }

  postMessage(message: unknown) {
    this.posted.push(message)
  }

  terminate() {
    this.terminated = true
  }
}

beforeEach(() => {
  vi.useFakeTimers()
  FakeWorker.instances = []
})

afterEach(() => {
  vi.unstubAllGlobals()
  vi.useRealTimers()
})

it("ticks from the worker and stops it", () => {
  vi.stubGlobal("Worker", FakeWorker)
  const onTick = vi.fn()
  const stop = startBackgroundTimer(onTick, 3000)
  const worker = FakeWorker.instances[0]

  expect(worker.posted).toEqual([3000])
  worker.onmessage?.()
  vi.advanceTimersByTime(9000)
  expect(onTick).toHaveBeenCalledTimes(1)

  stop()
  expect(worker.terminated).toBe(true)
})

it.each([
  { name: "is missing", worker: undefined },
  { name: "cannot be created", worker: class { constructor() { throw new Error("blocked") } } },
  { name: "fails to load", worker: FakeWorker },
])("ticks from a page timer when the worker $name", ({ worker }) => {
  vi.stubGlobal("Worker", worker)
  const onTick = vi.fn()
  const stop = startBackgroundTimer(onTick, 3000)
  FakeWorker.instances[0]?.onerror?.()

  vi.advanceTimersByTime(6000)
  expect(onTick).toHaveBeenCalledTimes(2)

  stop()
  vi.advanceTimersByTime(6000)
  expect(onTick).toHaveBeenCalledTimes(2)
})
