/*
 * Copyright (c) 2025-2026, s0up and the autobrr contributors.
 * SPDX-License-Identifier: GPL-2.0-or-later
 */

import { TorrentSelectionProvider, useTorrentSelectionContext } from "@/contexts/TorrentSelectionContext"
import { type SelectionRow, type UseTorrentSelectionParams, useTorrentSelection } from "@/hooks/torrent-table/useTorrentSelection"
import { COLLAPSED_COPY_GROUPS } from "@/lib/copy-groups"
import { makeTorrent } from "@/test/mockTorrent"
import type { Torrent } from "@/types"
import { act, renderHook } from "@testing-library/react"
import { describe, expect, it } from "vitest"

function makeRows(torrents: Torrent[]): SelectionRow[] {
  return torrents.map((original, index) => ({ id: String(index), original }))
}

const DEFAULT_TORRENTS = [
  makeTorrent({ hash: "h0", name: "t0" }),
  makeTorrent({ hash: "h1", name: "t1" }),
  makeTorrent({ hash: "h2", name: "t2" }),
]

function props(torrents: Torrent[], overrides: Partial<UseTorrentSelectionParams> = {}): UseTorrentSelectionParams {
  return {
    visibleTorrents: torrents,
    groupExpansion: COLLAPSED_COPY_GROUPS,
    groupedRows: false,
    isReadOnly: false,
    isCrossInstanceEndpoint: false,
    instanceId: 1,
    getVisibleRows: () => makeRows(torrents),
    ...overrides,
  }
}

function render(overrides: Partial<UseTorrentSelectionParams> = {}) {
  return renderHook((p: UseTorrentSelectionParams) => useTorrentSelection(p), {
    initialProps: props(DEFAULT_TORRENTS, overrides),
    wrapper: TorrentSelectionProvider,
  })
}

function pointerDown(shiftKey: boolean) {
  return { shiftKey } as React.PointerEvent<HTMLDivElement>
}

describe("useTorrentSelection — read-only mode", () => {
  it("ignores every selection event", () => {
    const { result } = render({ isReadOnly: true })
    act(() => result.current.handleSelectAll())
    act(() => result.current.selectAll())
    act(() => result.current.handleCheckboxChange(DEFAULT_TORRENTS[0], "0", true))
    act(() => result.current.selectOnly(DEFAULT_TORRENTS[1], 1))
    act(() => result.current.extendRange({ startKey: "h0", cursorKey: "h1", rangeKeys: ["h0", "h1"] }, 1))
    expect(result.current.hasSelection).toBe(false)
  })
})

describe("useTorrentSelection — shift-click anchor", () => {
  it("ticks the range from the anchor to the clicked row", () => {
    const { result } = render()
    result.current.handleCheckboxPointerDown(pointerDown(false))
    act(() => result.current.handleCheckboxChange(DEFAULT_TORRENTS[0], "0", true))
    expect([...result.current.selectedKeys]).toEqual(["h0"])

    result.current.handleCheckboxPointerDown(pointerDown(true))
    act(() => result.current.handleCheckboxChange(DEFAULT_TORRENTS[2], "2", true))
    expect([...result.current.selectedKeys].sort()).toEqual(["h0", "h1", "h2"])
  })

  it("drops the anchor when the selection clears", () => {
    const { result } = render()
    act(() => result.current.handleCheckboxChange(DEFAULT_TORRENTS[0], "0", true))
    expect(result.current.lastSelectedIndexRef.current).toBe(0)
    act(() => result.current.clearSelection())
    expect(result.current.lastSelectedIndexRef.current).toBeNull()
  })

  it.each([
    ["Group copies turns off", true, false],
    ["grouped rows arrive after Grouping…", false, true],
  ])("drops the anchor when %s", (_, before, after) => {
    const { result, rerender } = render({ groupedRows: before })
    act(() => result.current.handleCheckboxChange(DEFAULT_TORRENTS[1], "1", true))
    expect(result.current.lastSelectedIndexRef.current).toBe(1)
    rerender(props(DEFAULT_TORRENTS, { groupedRows: after }))
    expect(result.current.lastSelectedIndexRef.current).toBeNull()
  })
  it("extends a range run and moves the anchor", () => {
    const { result } = render()
    act(() => result.current.selectOnly(DEFAULT_TORRENTS[0], 0))
    act(() => result.current.extendRange({ startKey: "h0", cursorKey: "h1", rangeKeys: ["h0", "h1"] }, 1))
    expect([...result.current.selectedKeys].sort()).toEqual(["h0", "h1"])
    expect(result.current.rangeRun).toMatchObject({ startKey: "h0", cursorKey: "h1" })
    expect(result.current.lastSelectedIndexRef.current).toBe(1)
  })
})

describe("useTorrentSelection — rows that are no longer visible", () => {
  it("keeps a tick on a row that is no longer visible", () => {
    const { result, rerender } = render()
    act(() => result.current.handleCheckboxChange(DEFAULT_TORRENTS[0], "0", true))
    rerender(props(DEFAULT_TORRENTS.slice(1)))
    expect([...result.current.selectedKeys]).toEqual(["h0"])
  })

  it("keeps an Exclusion on a row that is no longer visible", () => {
    const { result, rerender } = render()
    act(() => result.current.handleSelectAll())
    act(() => result.current.handleCheckboxChange(DEFAULT_TORRENTS[0], "0", false))
    rerender(props(DEFAULT_TORRENTS.slice(1)))
    expect(result.current.isAllSelected).toBe(true)
    expect([...result.current.excludedFromSelectAll]).toEqual(["h0"])
  })
})

describe("useTorrentSelection — a filter change", () => {
  it("keeps the row callbacks when nothing is ticked, and replaces them when it drops a tick", () => {
    const { result } = renderHook(() => ({
      table: useTorrentSelection(props(DEFAULT_TORRENTS)),
      dispatch: useTorrentSelectionContext().dispatch,
    }), { wrapper: TorrentSelectionProvider })

    const untouched = result.current.table
    act(() => result.current.dispatch({ type: "scope", scope: "stopped" }))
    expect(result.current.table.isTorrentSelected).toBe(untouched.isTorrentSelected)
    expect(result.current.table.handleSelectAll).toBe(untouched.handleSelectAll)

    act(() => result.current.table.handleCheckboxChange(DEFAULT_TORRENTS[0], "0", true))
    const ticked = result.current.table
    act(() => result.current.dispatch({ type: "scope", scope: "seeding" }))
    expect(result.current.table.isTorrentSelected).not.toBe(ticked.isTorrentSelected)
    expect(result.current.table.isTorrentSelected(DEFAULT_TORRENTS[0])).toBe(false)
  })
})
