/*
 * Copyright (c) 2026, s0up and the autobrr contributors.
 * SPDX-License-Identifier: GPL-2.0-or-later
 */

import { FilterClearButton } from "@/components/torrents/FilterClearButton"
import { usePersistedColumnFilters } from "@/hooks/usePersistedColumnFilters"
import { usePersistedFilters } from "@/hooks/usePersistedFilters"
import { _resetClientSettingsForTests } from "@/lib/client-settings"
import { EMPTY_SIDEBAR_FILTERS } from "@/lib/filter-views"
import { act, cleanup, render, renderHook, screen } from "@testing-library/react"
import userEvent from "@testing-library/user-event"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"

const mocks = vi.hoisted(() => ({
  navigate: vi.fn(),
  search: { q: "Ubuntu", modal: "tasks" },
}))

vi.mock("@tanstack/react-router", () => ({
  useNavigate: () => mocks.navigate,
  useSearch: () => mocks.search,
}))

vi.mock("react-i18next", () => ({
  useTranslation: () => ({ t: (key: string) => key }),
}))

const RATIO_FILTER = [{ columnId: "ratio", operation: "lt" as const, value: "1" }]

function narrow(instanceId: number, { sidebar = true, columns = true } = {}) {
  const sidebarStore = renderHook(() => usePersistedFilters(instanceId))
  const columnStore = renderHook(() => usePersistedColumnFilters(instanceId))
  act(() => {
    if (sidebar) sidebarStore.result.current[1]({ ...EMPTY_SIDEBAR_FILTERS, tags: ["kept"] })
    if (columns) columnStore.result.current[1](RATIO_FILTER)
  })
  return { sidebar: sidebarStore, columns: columnStore }
}

beforeEach(() => {
  localStorage.clear()
  _resetClientSettingsForTests()
  mocks.navigate.mockClear()
})

afterEach(() => {
  cleanup()
  _resetClientSettingsForTests()
})

describe("FilterClearButton", () => {
  it("clears sidebar and column filters while keeping the search", async () => {
    const { sidebar, columns } = narrow(1)
    render(<FilterClearButton instanceId={1} />)

    await userEvent.click(screen.getByRole("button", { name: "columnFilter.clearFilters" }))

    expect(sidebar.result.current[0].tags).toEqual([])
    expect(columns.result.current[0]).toEqual([])
    expect(mocks.navigate).not.toHaveBeenCalled()
  })

  it.each([
    ["clearSidebarFilters", true, false, false],
    ["clearColumnFilters", false, true, false],
    ["clearFiltersAndSearch", true, true, true],
  ] as const)("applies the %s scope", async (action, clearsSidebar, clearsColumns, clearsSearch) => {
    const { sidebar, columns } = narrow(1)
    render(<FilterClearButton instanceId={1} />)

    await userEvent.click(screen.getByRole("button", { name: "filterSidebar.clearOptions" }))
    await userEvent.click(screen.getByRole("menuitem", { name: `filterSidebar.${action}` }))

    expect(sidebar.result.current[0].tags).toEqual(clearsSidebar ? [] : ["kept"])
    expect(columns.result.current[0]).toEqual(clearsColumns ? [] : RATIO_FILTER)
    if (clearsSearch) {
      expect(mocks.navigate).toHaveBeenCalledWith({ search: { modal: "tasks" }, replace: true })
    } else {
      expect(mocks.navigate).not.toHaveBeenCalled()
    }
  })

  it("appears for column-only filters and clears only the current instance", async () => {
    const { columns } = narrow(1, { sidebar: false })
    const other = narrow(2, { sidebar: false })
    render(<FilterClearButton instanceId={1} />)

    await userEvent.click(screen.getByRole("button", { name: "columnFilter.clearFilters" }))

    expect(screen.queryByRole("button", { name: "columnFilter.clearFilters" })).toBeNull()
    expect(columns.result.current[0]).toEqual([])
    expect(other.columns.result.current[0]).toEqual(RATIO_FILTER)
  })

  it("stays hidden when only a search narrows the list", () => {
    render(<FilterClearButton instanceId={1} />)

    expect(screen.queryByRole("button")).toBeNull()
  })
})
