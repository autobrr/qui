/*
 * Copyright (c) 2025-2026, s0up and the autobrr contributors.
 * SPDX-License-Identifier: GPL-2.0-or-later
 */

import { TableColumnHeader, type TableColumnHeaderProps } from "@/components/torrents/table/TableColumnHeader"
import type { TorrentTable } from "@/components/torrents/tanstackTableFeatures"
import type { ColumnFilter } from "@/lib/column-filter-utils"
import { cleanup, render } from "@testing-library/react"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"

const captured: Record<string, (columnId: string, filter: ColumnFilter | null) => void> = {}
let headerRenderCount = 0
vi.mock("@/components/torrents/DraggableTableHeader", () => ({
  DraggableTableHeader: ({ header, onFilterChange }: { header: { column: { id: string } }; onFilterChange?: (id: string, f: ColumnFilter | null) => void }) => {
    headerRenderCount++
    if (onFilterChange) captured[header.column.id] = onFilterChange
    return <div data-testid={`hdr-${header.column.id}`} />
  },
}))

function fakeTable(columnIds: string[]): TorrentTable {
  return {
    getHeaderGroups: () => [{
      id: "hg-0",
      headers: columnIds.map(id => ({ id: `h-${id}`, column: { id } })),
    }],
  } as unknown as TorrentTable
}

function filter(columnId: string, value: string): ColumnFilter {
  return { columnId, value } as unknown as ColumnFilter
}

function makeProps(over: Partial<TableColumnHeaderProps> = {}): TableColumnHeaderProps {
  return {
    table: fakeTable(["name", "size"]),
    sensors: [],
    onDragEnd: vi.fn(),
    columnFilters: [],
    setColumnFilters: vi.fn(),
    minTableWidth: 600,
    viewMode: "normal",
    ...over,
  }
}

beforeEach(() => {
  headerRenderCount = 0
  for (const k of Object.keys(captured)) delete captured[k]
})
afterEach(cleanup)

describe("TableColumnHeader", () => {
  it("renders nothing in compact view", () => {
    const { container, queryByTestId } = render(<TableColumnHeader {...makeProps({ viewMode: "compact" })} />)
    expect(container.firstChild).toBeNull()
    expect(queryByTestId("hdr-name")).toBeNull()
  })

  it("removes a column filter when onFilterChange is called with null", () => {
    const setColumnFilters = vi.fn()
    const existing = [filter("name", "x"), filter("size", "y")]
    render(<TableColumnHeader {...makeProps({ columnFilters: existing, setColumnFilters })} />)

    captured["name"]("name", null)

    expect(setColumnFilters).toHaveBeenCalledWith([existing[1]])
  })

  it("appends a new column filter", () => {
    const setColumnFilters = vi.fn()
    const existing = [filter("name", "x")]
    render(<TableColumnHeader {...makeProps({ columnFilters: existing, setColumnFilters })} />)

    const added = filter("size", "y")
    captured["size"]("size", added)

    expect(setColumnFilters).toHaveBeenCalledWith([existing[0], added])
  })

  it("replaces an existing column filter in place", () => {
    const setColumnFilters = vi.fn()
    const existing = [filter("name", "x"), filter("size", "y")]
    render(<TableColumnHeader {...makeProps({ columnFilters: existing, setColumnFilters })} />)

    const replacement = filter("name", "z")
    captured["name"]("name", replacement)

    expect(setColumnFilters).toHaveBeenCalledWith([replacement, existing[1]])
  })

  it("skips rerendering header cells when table wrapper changes with identical columns and header state", () => {
    const columns = [{ id: "name" }, { id: "size" }]
    const state: {
      sorting: Array<{ id: string; desc: boolean }>
      columnVisibility: Record<string, boolean>
      columnOrder: string[]
      columnSizing: Record<string, number>
    } = { sorting: [], columnVisibility: {}, columnOrder: [], columnSizing: {} }
    const makeTableWithState = (overrideState = state) => ({
      ...fakeTable(["name", "size"]),
      options: { columns, state: overrideState },
    }) as unknown as TorrentTable

    const baseProps = makeProps({ table: makeTableWithState(), isResizingColumn: false })
    const { rerender } = render(<TableColumnHeader {...baseProps} />)
    expect(headerRenderCount).toBe(2)

    rerender(<TableColumnHeader {...baseProps} table={makeTableWithState()} />)
    expect(headerRenderCount).toBe(2)

    rerender(<TableColumnHeader {...baseProps} table={makeTableWithState({ ...state, sorting: [{ id: "name", desc: false }] })} />)
    expect(headerRenderCount).toBe(4)

    rerender(<TableColumnHeader {...baseProps} table={makeTableWithState({ ...state, sorting: [{ id: "name", desc: false }] })} isResizingColumn="name" />)
    expect(headerRenderCount).toBe(6)
  })
})
