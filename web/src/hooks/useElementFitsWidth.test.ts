/*
 * Copyright (c) 2026, s0up and the autobrr contributors.
 * SPDX-License-Identifier: GPL-2.0-or-later
 */

import { act, cleanup, renderHook } from "@testing-library/react"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"

import { useElementFitsWidth } from "./useElementFitsWidth"

let notifyResize: () => void = () => {}
let observers = 0

class FakeResizeObserver {
  constructor(callback: () => void) {
    notifyResize = callback
  }
  observe() {
    observers += 1
  }
  unobserve() {}
  disconnect() {
    observers -= 1
  }
}

function elementWithWidth(initial: number) {
  let width = initial
  const element = document.createElement("div")
  Object.defineProperty(element, "clientWidth", { get: () => width })
  return { element, resizeTo: (next: number) => act(() => {
    width = next
    notifyResize()
  }) }
}

beforeEach(() => {
  observers = 0
  vi.stubGlobal("ResizeObserver", FakeResizeObserver)
})

afterEach(() => {
  cleanup()
  vi.unstubAllGlobals()
})

describe("useElementFitsWidth", () => {
  it("reports the fit of the first render and follows each resize across the required width", () => {
    const { element, resizeTo } = elementWithWidth(800)
    const { result } = renderHook(() => useElementFitsWidth(element, 600, true))
    expect(result.current).toBe(true)

    resizeTo(599)
    expect(result.current).toBe(false)

    resizeTo(600)
    expect(result.current).toBe(true)
  })

  it("renders nothing again while resizes stay on one side of the required width", () => {
    const { element, resizeTo } = elementWithWidth(800)
    let renders = 0
    renderHook(() => {
      renders += 1
      return useElementFitsWidth(element, 600, true)
    })
    const settled = renders

    for (let width = 790; width >= 600; width -= 10) resizeTo(width)

    expect(renders).toBe(settled)
  })

  it("measures again when the required width changes", () => {
    const { element } = elementWithWidth(800)
    const { result, rerender } = renderHook(({ required }) => useElementFitsWidth(element, required, true), { initialProps: { required: 600 } })

    rerender({ required: 801 })

    expect(result.current).toBe(false)
  })

  it("reports no fit and stops observing once disabled", () => {
    const { element } = elementWithWidth(800)
    const { result, rerender } = renderHook(({ enabled }) => useElementFitsWidth(element, 600, enabled), { initialProps: { enabled: true } })
    expect(result.current).toBe(true)

    rerender({ enabled: false })

    expect(result.current).toBe(false)
    expect(observers).toBe(0)
  })

  it("reports no fit without an element", () => {
    const { result } = renderHook(() => useElementFitsWidth(null, 0, true))

    expect(result.current).toBe(false)
    expect(observers).toBe(0)
  })

  it("stops observing on unmount", () => {
    const { element } = elementWithWidth(800)
    const { unmount } = renderHook(() => useElementFitsWidth(element, 600, true))
    expect(observers).toBe(1)

    unmount()

    expect(observers).toBe(0)
  })
})
