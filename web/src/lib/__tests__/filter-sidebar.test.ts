/*
 * Copyright (c) 2026, s0up and the autobrr contributors.
 * SPDX-License-Identifier: GPL-2.0-or-later
 */

import { afterEach, describe, expect, it, vi } from "vitest"
import {
  _resetFilterSidebarFlyoutForTests,
  baseTierForWidth,
  defaultFilterSidebarWidth,
  FILTER_SIDEBAR_MAX_WIDTH,
  FILTER_SIDEBAR_MIN_WIDTH,
  filterSidebarDragReducer,
  nextTierForWidth,
  parseFilterSidebarWidth,
  registerHiddenFilterFlyoutHandler,
  requestHiddenFilterFlyoutToggle,
  resolveFilterSidebarMode,
  serializeFilterSidebarWidth
} from "@/lib/filter-sidebar"

afterEach(() => {
  _resetFilterSidebarFlyoutForTests()
})

describe("filter-sidebar width parsing and serialization", () => {
  it("round-trips valid widths and clamps values at the bounds", () => {
    expect(parseFilterSidebarWidth("196")).toBe(196)
    expect(serializeFilterSidebarWidth(196)).toBe("196")
    expect(parseFilterSidebarWidth("50")).toBe(FILTER_SIDEBAR_MIN_WIDTH)
    expect(parseFilterSidebarWidth("999")).toBe(FILTER_SIDEBAR_MAX_WIDTH)
    expect(parseFilterSidebarWidth("")).toBeNull()
    expect(parseFilterSidebarWidth("null")).toBeNull()
    expect(serializeFilterSidebarWidth(null)).toBe("")
  })

  it("rejects non-numeric or non-positive persisted values", () => {
    expect(() => parseFilterSidebarWidth("abc")).toThrow()
    expect(() => parseFilterSidebarWidth("0")).toThrow()
    expect(() => parseFilterSidebarWidth("-20")).toThrow()
  })
})

describe("resolveFilterSidebarMode", () => {
  it.each([
    { collapsed: true, rail: true, width: 196, viewMode: "normal", expected: "hidden" },
    { collapsed: false, rail: true, width: 320, viewMode: "normal", expected: "rail" },
    { collapsed: false, rail: false, width: 196, viewMode: "normal", expected: "compact" },
    { collapsed: false, rail: false, width: 280, viewMode: "normal", expected: "full" },
    { collapsed: false, rail: false, width: null, viewMode: "normal", expected: "full" },
    { collapsed: false, rail: false, width: null, viewMode: "dense", expected: "full" },
  ])("resolves $expected for collapsed=$collapsed rail=$rail width=$width ($viewMode)", ({ collapsed, rail, width, viewMode, expected }) => {
    expect(resolveFilterSidebarMode({
      collapsed,
      rail,
      width,
      defaultWidth: defaultFilterSidebarWidth(viewMode),
    })).toBe(expected)
  })
})

describe("tier hysteresis and drag reducer", () => {
  it("applies hysteresis around the full/compact boundary", () => {
    expect(baseTierForWidth(240)).toBe("full")
    expect(baseTierForWidth(239)).toBe("compact")
    expect(nextTierForWidth(235, "full")).toBe("full")
    expect(nextTierForWidth(231, "full")).toBe("compact")
    expect(nextTierForWidth(245, "compact")).toBe("compact")
    expect(nextTierForWidth(248, "compact")).toBe("full")
  })

  it("transitions idle -> armed -> resizing -> idle and deduplicates unchanged updates", () => {
    const armed = filterSidebarDragReducer({ kind: "idle" }, {
      type: "arm",
      from: "docked",
      startX: 300,
      startWidth: 300,
      tier: "full",
      profileId: "default",
    })
    expect(armed).toEqual({ kind: "armed", from: "docked", startX: 300, startWidth: 300, tier: "full", profileId: "default" })

    const resizing = filterSidebarDragReducer(armed, {
      type: "update",
      width: 210,
      tier: "compact",
      snap: "none",
    })
    expect(resizing).toEqual({
      kind: "resizing",
      from: "docked",
      startX: 300,
      startWidth: 300,
      width: 210,
      tier: "compact",
      snap: "none",
      profileId: "default",
    })

    const unchanged = filterSidebarDragReducer(resizing, {
      type: "update",
      width: 210,
      tier: "compact",
      snap: "none",
    })
    expect(unchanged).toBe(resizing)

    expect(filterSidebarDragReducer(resizing, { type: "reset" })).toEqual({ kind: "idle" })
  })
})

describe("hidden filter flyout bridge", () => {
  it("delegates toggles only while a dock handler is registered", () => {
    expect(requestHiddenFilterFlyoutToggle(null)).toBe(false)

    const opener = document.createElement("button")
    const handler = vi.fn()
    const unregister = registerHiddenFilterFlyoutHandler(handler)

    expect(requestHiddenFilterFlyoutToggle(opener)).toBe(true)
    expect(handler).toHaveBeenCalledWith(opener)

    unregister()
    expect(requestHiddenFilterFlyoutToggle(opener)).toBe(false)
  })
})
