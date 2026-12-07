/*
 * Copyright (c) 2025-2026, s0up and the autobrr contributors.
 * SPDX-License-Identifier: GPL-2.0-or-later
 */

import type { Virtualizer } from "@tanstack/react-virtual"
import { renderHook } from "@testing-library/react"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import { useKeyboardNavigation } from "./useKeyboardNavigation"

interface NavOptions {
  clientHeight?: number
  scrollHeight?: number
  scrollTop?: number
  safeLoadedRows?: number
  hasLoadedAll?: boolean
  isLoadingMore?: boolean
  estimatedRowHeight?: number
  totalSize?: number
}

function createContainer({ clientHeight = 905, scrollHeight = 260000, scrollTop = 0 }: NavOptions = {}) {
  const element = document.createElement("div")
  let currentScrollTop = scrollTop
  const maxScroll = Math.max(0, scrollHeight - clientHeight)

  Object.defineProperty(element, "clientHeight", { configurable: true, get: () => clientHeight })
  Object.defineProperty(element, "scrollHeight", { configurable: true, get: () => scrollHeight })
  Object.defineProperty(element, "scrollTop", {
    configurable: true,
    get: () => currentScrollTop,
    set: (value: number) => {
      currentScrollTop = Math.max(0, Math.min(maxScroll, value))
    },
  })

  const scrollTo = vi.fn((options?: ScrollToOptions | number, y?: number) => {
    if (typeof options === "number") element.scrollTop = y ?? 0
    else if (options && typeof options.top === "number" && options.behavior !== "smooth") element.scrollTop = options.top
  })
  element.scrollTo = scrollTo as unknown as HTMLDivElement["scrollTo"]
  document.body.appendChild(element)
  return { element, scrollTo }
}

function stubMatchMedia(reducedMotion: boolean) {
  vi.stubGlobal(
    "matchMedia",
    vi.fn((query: string) => ({
      matches: query === "(prefers-reduced-motion: reduce)" ? reducedMotion : false,
      media: query,
      onchange: null,
      addListener: vi.fn(),
      removeListener: vi.fn(),
      addEventListener: vi.fn(),
      removeEventListener: vi.fn(),
      dispatchEvent: vi.fn(),
    }))
  )
}

function pressKey(key: string, { repeat = false, target = document.body }: { repeat?: boolean; target?: EventTarget } = {}) {
  const event = new KeyboardEvent("keydown", { key, repeat, bubbles: true, cancelable: true })
  target.dispatchEvent(event)
  return event
}

function renderNavigation(overrides: NavOptions = {}) {
  const container = createContainer(overrides)
  const parentRef = { current: container.element }
  const loadMore = vi.fn()
  let currentTotalSize = overrides.totalSize ?? overrides.scrollHeight ?? 260000
  const virtualizer = { getTotalSize: () => currentTotalSize } as unknown as Virtualizer<HTMLDivElement, Element>
  const initialProps = {
    safeLoadedRows: overrides.safeLoadedRows ?? 10000,
    hasLoadedAll: overrides.hasLoadedAll ?? true,
    isLoadingMore: overrides.isLoadingMore ?? false,
    estimatedRowHeight: overrides.estimatedRowHeight ?? 26,
  }
  const hook = renderHook(
    props => useKeyboardNavigation({ parentRef, virtualizer, loadMore, ...props }),
    { initialProps }
  )
  return {
    container,
    loadMore,
    setTotalSize: (size: number) => { currentTotalSize = size },
    ...hook,
  }
}

function startPageDownHold(container: ReturnType<typeof createContainer>) {
  pressKey("PageDown", { repeat: false })
  container.element.scrollTop = 884
  vi.advanceTimersByTime(400)
  container.scrollTo.mockClear()
}

beforeEach(() => {
  vi.useFakeTimers()
  stubMatchMedia(false)
})

afterEach(() => {
  document.body.innerHTML = ""
  vi.useRealTimers()
})

describe("useKeyboardNavigation", () => {
  it("scrolls one row-aligned page smoothly on a single PageDown and PageUp", () => {
    const { container } = renderNavigation({ scrollTop: 0 })

    pressKey("PageDown")
    expect(container.scrollTo).toHaveBeenCalledWith({ top: 884, behavior: "smooth" })

    container.scrollTo.mockClear()
    container.element.scrollTop = 2600

    pressKey("PageUp")
    expect(container.scrollTo).toHaveBeenCalledWith({ top: 1716, behavior: "smooth" })
  })

  it.each([33, 83])("scrolls continuously without standstills when PageDown is held (%ims repeat)", repeatMs => {
    const { container } = renderNavigation({ scrollTop: 0 })
    startPageDownHold(container)

    const holdDurationMs = 1000
    let elapsedMs = 0
    let nextRepeatAt = 0
    let nextFrameAt = 16
    let repeatCount = 0
    const frameDeltas: number[] = []
    let prevTop = container.element.scrollTop

    while (elapsedMs < holdDurationMs) {
      const nextTick = Math.min(nextRepeatAt, nextFrameAt, holdDurationMs)
      if (nextTick > elapsedMs) {
        vi.advanceTimersByTime(nextTick - elapsedMs)
        elapsedMs = nextTick
      }
      if (elapsedMs === nextRepeatAt && elapsedMs < holdDurationMs) {
        pressKey("PageDown", { repeat: true })
        repeatCount++
        nextRepeatAt += repeatMs
      }
      if (elapsedMs === nextFrameAt) {
        const nowTop = container.element.scrollTop
        frameDeltas.push(nowTop - prevTop)
        prevTop = nowTop
        nextFrameAt += 16
      }
    }

    vi.advanceTimersByTime(300)

    expect(container.scrollTo).not.toHaveBeenCalledWith(expect.objectContaining({ behavior: "smooth" }))
    expect(container.element.scrollTop).toBe((repeatCount + 1) * 884)
    expect(container.element.scrollTop % 26).toBe(0)
    const steadyFrames = frameDeltas.slice(6, -1)
    expect(steadyFrames.length).toBeGreaterThan(40)
    expect(Math.min(...steadyFrames)).toBeGreaterThan(50)
  })

  it("scrolls smoothly upward when PageUp is held and clamps at 0", () => {
    const { container } = renderNavigation({ scrollTop: 4420 })

    pressKey("PageUp", { repeat: false })
    container.element.scrollTop = 3536
    vi.advanceTimersByTime(400)
    container.scrollTo.mockClear()

    for (let i = 0; i < 6; i++) {
      pressKey("PageUp", { repeat: true })
      vi.advanceTimersByTime(33)
    }
    vi.advanceTimersByTime(300)

    expect(container.scrollTo).not.toHaveBeenCalledWith(expect.objectContaining({ behavior: "smooth" }))
    expect(container.element.scrollTop).toBe(0)
  })

  it("keeps scrolling smoothly when safeLoadedRows grows mid-hold", () => {
    const { container, loadMore, rerender } = renderNavigation({ safeLoadedRows: 100, hasLoadedAll: false })
    startPageDownHold(container)

    pressKey("PageDown", { repeat: true })
    expect(loadMore).toHaveBeenCalledTimes(1)

    rerender({ safeLoadedRows: 300, hasLoadedAll: false, isLoadingMore: true, estimatedRowHeight: 26 })
    vi.advanceTimersByTime(33)
    pressKey("PageDown", { repeat: true })

    rerender({ safeLoadedRows: 600, hasLoadedAll: false, isLoadingMore: false, estimatedRowHeight: 26 })
    vi.advanceTimersByTime(33)
    pressKey("PageDown", { repeat: true })
    vi.advanceTimersByTime(300)

    expect(container.element.scrollTop).toBe(4 * 884)
  })

  it("does not restart smooth scroll when Home is held", () => {
    const { container } = renderNavigation({ scrollTop: 50000 })

    pressKey("Home", { repeat: false })
    const repeatHome = pressKey("Home", { repeat: true })

    expect(repeatHome.defaultPrevented).toBe(true)
    expect(container.scrollTo).toHaveBeenCalledTimes(1)
    expect(container.scrollTo).toHaveBeenCalledWith({ top: 0, behavior: "smooth" })
  })

  it("does not restart End while the target is unchanged, and follows newly loaded rows", () => {
    const { container, loadMore, setTotalSize, rerender } = renderNavigation({
      safeLoadedRows: 300,
      hasLoadedAll: false,
      totalSize: 7800,
    })

    pressKey("End", { repeat: false })
    expect(container.scrollTo).toHaveBeenCalledTimes(1)
    expect(container.scrollTo).toHaveBeenLastCalledWith({ top: 7800 - 905, behavior: "smooth" })
    expect(loadMore).toHaveBeenCalledTimes(1)

    rerender({ safeLoadedRows: 300, hasLoadedAll: false, isLoadingMore: true, estimatedRowHeight: 26 })
    expect(pressKey("End", { repeat: true }).defaultPrevented).toBe(true)
    expect(container.scrollTo).toHaveBeenCalledTimes(1)
    expect(loadMore).toHaveBeenCalledTimes(1)

    setTotalSize(15600)
    rerender({ safeLoadedRows: 600, hasLoadedAll: false, isLoadingMore: false, estimatedRowHeight: 26 })
    pressKey("End", { repeat: true })
    expect(container.scrollTo).toHaveBeenCalledTimes(2)
    expect(container.scrollTo).toHaveBeenLastCalledWith({ top: 15600 - 905, behavior: "smooth" })
    expect(loadMore).toHaveBeenCalledTimes(2)
  })

  it("uses instant scroll when prefers-reduced-motion is enabled", () => {
    stubMatchMedia(true)
    const { container } = renderNavigation()

    pressKey("PageDown", { repeat: false })
    expect(container.scrollTo).toHaveBeenLastCalledWith({ top: 884, behavior: "auto" })

    pressKey("PageDown", { repeat: true })
    expect(container.scrollTo).toHaveBeenLastCalledWith({ top: 1768, behavior: "auto" })
  })

  it("ignores keys inside inputs, dialogs, and comboboxes", () => {
    const { container } = renderNavigation()
    const input = document.body.appendChild(document.createElement("input"))
    const dialog = document.body.appendChild(document.createElement("div"))
    dialog.setAttribute("role", "dialog")
    const dialogChild = dialog.appendChild(document.createElement("button"))
    const combobox = document.body.appendChild(document.createElement("div"))
    combobox.setAttribute("role", "combobox")
    const comboChild = combobox.appendChild(document.createElement("span"))

    for (const target of [input, dialogChild, comboChild]) {
      expect(pressKey("PageDown", { target }).defaultPrevented).toBe(false)
    }
    expect(container.scrollTo).not.toHaveBeenCalled()
  })

  it("stops scrolling once unmounted mid-hold", () => {
    const { container, unmount } = renderNavigation()
    startPageDownHold(container)

    pressKey("PageDown", { repeat: true })
    vi.advanceTimersByTime(16)
    const topAtUnmount = container.element.scrollTop
    expect(topAtUnmount).toBeGreaterThan(884)

    unmount()
    vi.advanceTimersByTime(300)
    expect(container.element.scrollTop).toBe(topAtUnmount)
  })

  it("stops the repeat scroll when an arrow key, wheel, or external scroll takes over", () => {
    const { container } = renderNavigation()

    startPageDownHold(container)
    pressKey("PageDown", { repeat: true })
    pressKey("ArrowDown", { repeat: false })
    vi.advanceTimersByTime(300)
    expect(container.element.scrollTop).toBe(884)

    startPageDownHold(container)
    pressKey("PageDown", { repeat: true })
    window.dispatchEvent(new WheelEvent("wheel", { deltaY: -120, bubbles: true }))
    container.element.scrollTop = 764
    vi.advanceTimersByTime(300)
    expect(container.element.scrollTop).toBe(764)

    startPageDownHold(container)
    pressKey("PageDown", { repeat: true })
    vi.advanceTimersByTime(16)
    container.element.scrollTop = 200
    vi.advanceTimersByTime(300)
    expect(container.element.scrollTop).toBe(200)

    startPageDownHold(container)
    pressKey("PageDown", { repeat: true })
    container.element.scrollTop = 0
    vi.advanceTimersByTime(300)
    expect(container.element.scrollTop).toBe(0)

    container.element.scrollTop = 0
    pressKey("PageDown", { repeat: false })
    container.element.scrollTop = 52000
    vi.advanceTimersByTime(400)
    pressKey("PageDown", { repeat: true })
    vi.advanceTimersByTime(300)
    expect(container.element.scrollTop).toBe(52884)
  })
})
