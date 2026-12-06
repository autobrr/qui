/*
 * Copyright (c) 2026, s0up and the autobrr contributors.
 * SPDX-License-Identifier: GPL-2.0-or-later
 */

import { act, renderHook } from "@testing-library/react"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"

import { useVisualViewport } from "./useVisualViewport"

type FakeViewport = EventTarget & { offsetTop: number; height: number; width: number }

let viewport: FakeViewport

function stubScreen(width: number, layoutHeight: number) {
  vi.stubGlobal("innerWidth", width)
  vi.stubGlobal("innerHeight", layoutHeight)
  viewport.width = width
}

function stubReducedMotion(reduced: boolean) {
  vi.stubGlobal("matchMedia", (query: string) => ({
    matches: reduced && query === "(prefers-reduced-motion: reduce)",
    media: query,
    addEventListener: () => {},
    removeEventListener: () => {},
  }))
}

function resizeTo(height: number, width = viewport.width) {
  viewport.height = height
  if (width !== viewport.width) stubScreen(width, window.innerHeight)
  act(() => {
    viewport.dispatchEvent(new Event("resize"))
    vi.advanceTimersToNextFrame()
  })
}

function rotateTo(width: number, layoutHeight: number, height: number) {
  stubScreen(width, layoutHeight)
  resizeTo(height)
}

function field(type = "text") {
  const input = document.createElement("input")
  input.type = type
  const panel = document.createElement("div")
  panel.setAttribute("data-viewport-reveal", "")
  panel.append(input)
  document.body.append(panel)
  return input
}

function nextFrame() {
  act(() => {
    vi.advanceTimersToNextFrame()
  })
}

beforeEach(() => {
  vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout", "requestAnimationFrame", "cancelAnimationFrame"] })
  viewport = Object.assign(new EventTarget(), { offsetTop: 0, height: 844, width: 390 })
  vi.stubGlobal("visualViewport", viewport)
  stubScreen(390, 844)
  stubReducedMotion(false)
})

afterEach(() => {
  document.body.replaceChildren()
  Reflect.deleteProperty(Element.prototype, "scrollIntoView")
  vi.useRealTimers()
})

describe("useVisualViewport", () => {
  it("updates a form sheet and a picker open over it at the same time", () => {
    const sheet = renderHook(() => useVisualViewport())
    const picker = renderHook(() => useVisualViewport())

    resizeTo(500)

    expect(sheet.result.current.height).toBe(500)
    expect(picker.result.current.height).toBe(500)

    picker.unmount()
    resizeTo(520)

    expect(sheet.result.current.height).toBe(520)
  })

  it("reads the screen again when a panel opens after the phone turned while no panel was open", () => {
    const first = renderHook(() => useVisualViewport())
    first.unmount()

    stubScreen(844, 390)
    viewport.height = 390

    const { result } = renderHook(() => useVisualViewport())

    expect(result.current).toMatchObject({ width: 844, height: 390, layoutHeight: 390, animateResize: false })
  })

  it("glides on the single jump of an iOS keyboard and tracks the small steps of an Android keyboard", () => {
    const { result } = renderHook(() => useVisualViewport())

    resizeTo(500)
    expect(result.current.animateResize).toBe(true)

    resizeTo(500)
    expect(result.current.animateResize).toBe(true)

    resizeTo(470)
    resizeTo(430)
    expect(result.current.animateResize).toBe(false)
  })

  it("follows a turn of the phone at once", () => {
    const { result } = renderHook(() => useVisualViewport())

    rotateTo(844, 390, 390)

    expect(result.current).toMatchObject({ width: 844, height: 390, animateResize: false })
  })

  it("starts to close the sheet when focus leaves the fields of an iOS keyboard", () => {
    const input = field()
    const { result } = renderHook(() => useVisualViewport())
    act(() => input.focus())
    resizeTo(500)

    act(() => input.blur())
    nextFrame()

    expect(result.current).toMatchObject({ top: 0, height: 844, animateResize: true })
  })

  it("keeps the keyboard height while the Next arrow moves to another field", () => {
    const first = field()
    const second = field()
    const { result } = renderHook(() => useVisualViewport())
    act(() => first.focus())
    resizeTo(500)

    act(() => second.focus())
    nextFrame()

    expect(result.current.height).toBe(500)
  })

  it("keeps the keyboard height when the next field takes focus a frame later", () => {
    const first = field()
    const second = field()
    const { result } = renderHook(() => useVisualViewport())
    act(() => first.focus())
    resizeTo(500)

    act(() => first.blur())
    act(() => second.focus())
    nextFrame()

    expect(result.current.height).toBe(500)
  })

  it("does not guess that an Android keyboard closes", () => {
    const input = field()
    const { result } = renderHook(() => useVisualViewport())
    act(() => input.focus())
    for (let height = 804; height >= 524; height -= 40) resizeTo(height)

    act(() => input.blur())
    nextFrame()

    expect(result.current.height).toBe(524)
  })

  it("drops the guess when the phone turns while the keyboard closes", () => {
    const input = field()
    const { result } = renderHook(() => useVisualViewport())
    act(() => input.focus())
    resizeTo(500)
    act(() => input.blur())
    nextFrame()

    rotateTo(844, 390, 200)

    expect(result.current).toMatchObject({ width: 844, height: 200, animateResize: false })
  })

  it("goes back to the real height 450 ms after a wrong guess", () => {
    const input = field()
    const button = document.createElement("button")
    document.body.append(button)
    const { result } = renderHook(() => useVisualViewport())
    act(() => input.focus())
    resizeTo(500)

    act(() => button.focus())
    nextFrame()
    expect(result.current.height).toBe(844)

    act(() => {
      vi.advanceTimersByTime(449)
    })
    expect(result.current.height).toBe(844)

    act(() => {
      vi.advanceTimersByTime(1)
    })
    expect(result.current.height).toBe(500)
  })

  it.each([
    [false, "smooth"],
    [true, "auto"],
  ] as const)("scrolls a focused field into view, smoothly unless reduced motion is on (reduced %s)", (reduced, behavior) => {
    stubReducedMotion(reduced)
    const scrollIntoView = vi.fn()
    Element.prototype.scrollIntoView = scrollIntoView
    const input = field()
    renderHook(() => useVisualViewport())

    act(() => input.focus())
    nextFrame()

    expect(scrollIntoView).toHaveBeenCalledWith({ block: "nearest", behavior })
  })

  it("scrolls the focused field after the panel takes the height of a small keyboard step", () => {
    const input = field()
    const panel = input.parentElement as HTMLElement
    const heights: string[] = []
    Element.prototype.scrollIntoView = function () {
      heights.push((this.closest("[data-viewport-reveal]") as HTMLElement).dataset.height ?? "")
    }
    renderHook(() => {
      const state = useVisualViewport()
      panel.dataset.height = String(state.height)
      return state
    })
    act(() => input.focus())
    nextFrame()
    heights.length = 0

    resizeTo(804)
    nextFrame()

    expect(heights).toEqual(["804"])
  })

  it("does not scroll a field outside a panel", () => {
    const scrollIntoView = vi.fn()
    Element.prototype.scrollIntoView = scrollIntoView
    const input = document.createElement("input")
    document.body.append(input)
    renderHook(() => useVisualViewport())

    act(() => input.focus())
    nextFrame()

    expect(scrollIntoView).not.toHaveBeenCalled()
  })
})
