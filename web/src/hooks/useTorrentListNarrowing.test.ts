/*
 * Copyright (c) 2026, s0up and the autobrr contributors.
 * SPDX-License-Identifier: GPL-2.0-or-later
 */

import { usePersistedColumnFilters } from "@/hooks/usePersistedColumnFilters"
import { usePersistedFilters } from "@/hooks/usePersistedFilters"
import { ALL_NARROWINGS, useTorrentListNarrowing, type Narrowing } from "@/hooks/useTorrentListNarrowing"
import { _resetClientSettingsForTests } from "@/lib/client-settings"
import { EMPTY_SIDEBAR_FILTERS } from "@/lib/filter-views"
import { act, renderHook } from "@testing-library/react"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"

const mocks = vi.hoisted(() => ({
  navigate: vi.fn(),
  search: {} as Record<string, unknown>,
}))

vi.mock("@tanstack/react-router", () => ({
  useNavigate: () => mocks.navigate,
  useSearch: () => mocks.search,
}))

const RATIO_FILTER = [{ columnId: "ratio", operation: "lt" as const, value: "1" }]
const TAGGED = { ...EMPTY_SIDEBAR_FILTERS, tags: ["kept"] }

function narrowEverything(instanceId: number) {
  const sidebar = renderHook(() => usePersistedFilters(instanceId))
  const columns = renderHook(() => usePersistedColumnFilters(instanceId))
  act(() => {
    sidebar.result.current[1](TAGGED)
    columns.result.current[1](RATIO_FILTER)
  })
  return { sidebar, columns }
}

beforeEach(() => {
  localStorage.clear()
  _resetClientSettingsForTests()
  mocks.navigate.mockClear()
  mocks.search = { q: "Ubuntu", modal: "tasks" }
})

afterEach(() => {
  _resetClientSettingsForTests()
})

describe("useTorrentListNarrowing", () => {
  it("reports nothing active for an unfiltered list", () => {
    mocks.search = { q: "  " }
    const { result } = renderHook(() => useTorrentListNarrowing(1))

    expect(result.current.active).toEqual([])
  })

  it.each([
    ["every kind", ALL_NARROWINGS, ["sidebar", "columns", "search"]],
    ["a list without column filters", ["sidebar", "search"], ["sidebar", "search"]],
    ["the search alone", ["search"], ["search"]],
  ] as const)("reports what narrows %s", (_, applied, expected) => {
    narrowEverything(1)
    const { result } = renderHook(() => useTorrentListNarrowing(1, applied))

    expect(result.current.active).toEqual(expected)
  })

  it("counts each sidebar filter value and the expression", () => {
    const sidebar = renderHook(() => usePersistedFilters(1))
    act(() => sidebar.result.current[1]({ ...EMPTY_SIDEBAR_FILTERS, tags: ["kept", "other"], excludeStatus: ["paused"], expr: "ratio > 1" }))
    const { result } = renderHook(() => useTorrentListNarrowing(1))

    expect(result.current.sidebarCount).toBe(4)
  })

  it.each<[Narrowing[], boolean, boolean, boolean]>([
    [["sidebar"], true, false, false],
    [["columns"], false, true, false],
    [["search"], false, false, true],
    [["sidebar", "columns", "search"], true, true, true],
  ])("clears %j and nothing else", (kinds, clearsSidebar, clearsColumns, clearsSearch) => {
    const { sidebar, columns } = narrowEverything(1)
    const other = narrowEverything(2)
    const { result } = renderHook(() => useTorrentListNarrowing(1))

    act(() => result.current.clear(kinds))

    expect(sidebar.result.current[0].tags).toEqual(clearsSidebar ? [] : ["kept"])
    expect(columns.result.current[0]).toEqual(clearsColumns ? [] : RATIO_FILTER)
    if (clearsSearch) {
      expect(mocks.navigate).toHaveBeenCalledWith({ search: { modal: "tasks" }, replace: true })
    } else {
      expect(mocks.navigate).not.toHaveBeenCalled()
    }
    expect(other.sidebar.result.current[0].tags).toEqual(["kept"])
    expect(other.columns.result.current[0]).toEqual(RATIO_FILTER)
  })
})
