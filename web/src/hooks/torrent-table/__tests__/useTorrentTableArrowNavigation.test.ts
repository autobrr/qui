/*
 * Copyright (c) 2025-2026, s0up and the autobrr contributors.
 * SPDX-License-Identifier: GPL-2.0-or-later
 */

import { TorrentSelectionProvider } from "@/contexts/TorrentSelectionContext"
import { useTorrentSelection } from "@/hooks/torrent-table/useTorrentSelection"
import {
  useTorrentTableArrowNavigation,
  type UseTorrentTableArrowNavigationParams
} from "@/hooks/torrent-table/useTorrentTableArrowNavigation"
import type { TorrentRow } from "@/components/torrents/tanstackTableFeatures"
import { COLLAPSED_COPY_GROUPS } from "@/lib/copy-groups"
import type { Torrent } from "@/types"
import type { Virtualizer } from "@tanstack/react-virtual"
import { act, cleanup, renderHook } from "@testing-library/react"
import { useState } from "react"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"

const scrollToIndex = vi.fn()
const virtualizer = { scrollToIndex } as unknown as Virtualizer<HTMLDivElement, Element>

function makeRows(n: number): TorrentRow[] {
  return Array.from({ length: n }, (_, i) => ({
    id: `hash${i}`,
    original: { hash: `hash${i}`, name: `torrent ${i}` } as Torrent,
  })) as unknown as TorrentRow[]
}

function baseProps(over: Partial<UseTorrentTableArrowNavigationParams> = {}): UseTorrentTableArrowNavigationParams {
  return {
    rows: makeRows(10),
    virtualizer,
    safeLoadedRows: 10,
    loadMore: vi.fn(),
    isReadOnly: false,
    isAllSelected: false,
    selectedTorrent: null,
    selectedKeys: new Set(),
    rangeRun: null,
    lastSelectedIndexRef: { current: null },
    getSelectionIdentity: (torrent: Torrent) => torrent.hash,
    selectOnly: vi.fn(),
    extendRange: vi.fn(),
    onTorrentSelect: vi.fn(),
    ...over,
  }
}

function press(key: string, init: KeyboardEventInit = {}) {
  const event = new KeyboardEvent("keydown", { key, bubbles: true, cancelable: true, ...init })
  act(() => {
    window.dispatchEvent(event)
  })
  return event
}

beforeEach(() => {
  scrollToIndex.mockClear()
})

afterEach(cleanup)

describe("useTorrentTableArrowNavigation", () => {
  it("starts at the first row when nothing is focused", () => {
    const props = baseProps()
    renderHook(() => useTorrentTableArrowNavigation(props))

    press("ArrowDown")

    expect(props.selectOnly).toHaveBeenCalledWith(props.rows[0].original, 0)
    expect(scrollToIndex).toHaveBeenCalledWith(0)
  })

  it("moves relative to the focused torrent, not a stored index", () => {
    const props = baseProps({
      rows: makeRows(10),
      selectedTorrent: { hash: "hash4" } as Torrent,
      lastSelectedIndexRef: { current: 9 },
    })
    renderHook(() => useTorrentTableArrowNavigation(props))

    press("ArrowDown")

    expect(props.selectOnly).toHaveBeenCalledWith(props.rows[5].original, 5)
    expect(props.onTorrentSelect).toHaveBeenCalledWith(props.rows[5].original)
  })

  it("clamps at both ends", () => {
    const props = baseProps({ selectedKeys: new Set(["hash0"]) })
    renderHook(() => useTorrentTableArrowNavigation(props))

    press("ArrowUp")

    expect(props.selectOnly).toHaveBeenCalledWith(props.rows[0].original, 0)
    expect(scrollToIndex).toHaveBeenCalledWith(0)
  })

  it("does not open the details panel while it is closed", () => {
    const props = baseProps({ selectedKeys: new Set(["hash2"]) })
    renderHook(() => useTorrentTableArrowNavigation(props))

    press("ArrowDown")

    expect(props.selectOnly).toHaveBeenCalledWith(props.rows[3].original, 3)
    expect(props.onTorrentSelect).not.toHaveBeenCalled()
  })

  it("opens the details panel on Enter", () => {
    const props = baseProps({ selectedKeys: new Set(["hash2"]) })
    renderHook(() => useTorrentTableArrowNavigation(props))

    press("Enter")

    expect(props.onTorrentSelect).toHaveBeenCalledWith(props.rows[2].original)
  })

  it("ignores Enter when the panel is already open", () => {
    const props = baseProps({ selectedTorrent: { hash: "hash2" } as Torrent })
    renderHook(() => useTorrentTableArrowNavigation(props))

    const event = press("Enter")

    expect(props.onTorrentSelect).not.toHaveBeenCalled()
    expect(event.defaultPrevented).toBe(false)
  })

  it("leaves Enter on a focused button to that button", () => {
    const props = baseProps({ selectedKeys: new Set(["hash2"]) })
    renderHook(() => useTorrentTableArrowNavigation(props))

    const button = document.createElement("button")
    document.body.appendChild(button)
    const event = new KeyboardEvent("keydown", { key: "Enter", bubbles: true, cancelable: true })
    act(() => {
      button.dispatchEvent(event)
    })
    button.remove()

    expect(props.onTorrentSelect).not.toHaveBeenCalled()
    expect(event.defaultPrevented).toBe(false)
  })

  it("drives only the panel in read-only mode", () => {
    const props = baseProps({ isReadOnly: true, selectedTorrent: { hash: "hash1" } as Torrent })
    renderHook(() => useTorrentTableArrowNavigation(props))

    press("ArrowDown")

    expect(props.selectOnly).not.toHaveBeenCalled()
    expect(props.onTorrentSelect).toHaveBeenCalledWith(props.rows[2].original)
  })

  it("pulls more rows when nearing the loaded window", () => {
    const props = baseProps({ rows: makeRows(200), safeLoadedRows: 100, selectedKeys: new Set(["hash59"]) })
    renderHook(() => useTorrentTableArrowNavigation(props))

    press("ArrowDown")

    expect(scrollToIndex).toHaveBeenCalledWith(60)
    expect(props.loadMore).toHaveBeenCalled()
  })

  it("stops at the virtualized window, not the full row count", () => {
    const props = baseProps({ rows: makeRows(200), safeLoadedRows: 100, selectedKeys: new Set(["hash99"]) })
    renderHook(() => useTorrentTableArrowNavigation(props))

    press("ArrowDown")

    expect(scrollToIndex).toHaveBeenCalledWith(99)
    expect(props.selectOnly).toHaveBeenCalledWith(props.rows[99].original, 99)
  })

  it("stays out of the way of typing, modifiers and handled events", () => {
    const props = baseProps()
    renderHook(() => useTorrentTableArrowNavigation(props))

    const input = document.createElement("input")
    document.body.appendChild(input)
    input.dispatchEvent(new KeyboardEvent("keydown", { key: "ArrowDown", bubbles: true, cancelable: true }))
    input.remove()

    const panel = document.createElement("div")
    panel.setAttribute("data-torrent-details-panel", "")
    const inPanel = document.createElement("button")
    panel.appendChild(inPanel)
    document.body.appendChild(panel)
    inPanel.dispatchEvent(new KeyboardEvent("keydown", { key: "ArrowDown", bubbles: true, cancelable: true }))
    panel.remove()

    press("ArrowDown", { shiftKey: true, ctrlKey: true })
    press("ArrowDown", { shiftKey: true, metaKey: true })
    press("ArrowDown", { shiftKey: true, altKey: true })
    press("ArrowDown", { ctrlKey: true })
    press("Enter", { shiftKey: true })

    expect(props.selectOnly).not.toHaveBeenCalled()
    expect(props.extendRange).not.toHaveBeenCalled()
    expect(props.onTorrentSelect).not.toHaveBeenCalled()
    expect(scrollToIndex).not.toHaveBeenCalled()
  })
})

interface IntegratedOptions {
  rowCount?: number
  safeLoadedRows?: number
  initialSelectedTorrent?: Torrent | null
  isReadOnly?: boolean
}

function renderWithSelection(options: IntegratedOptions = {}) {
  const initialRows = makeRows(options.rowCount ?? 10)
  const loadMore = vi.fn()
  const onTorrentSelectSpy = vi.fn()

  const rendered = renderHook(
    (over: { isReadOnly?: boolean; rows?: TorrentRow[]; safeLoadedRows?: number }) => {
      const [selectedTorrent, setSelectedTorrent] = useState<Torrent | null>(
        () => options.initialSelectedTorrent ?? null
      )
      const isReadOnly = over.isReadOnly ?? options.isReadOnly ?? false
      const activeRows = over.rows ?? initialRows
      const activeSafeLoadedRows = over.safeLoadedRows ?? options.safeLoadedRows ?? activeRows.length

      const selection = useTorrentSelection({
        visibleTorrents: activeRows.map(row => row.original),
        groupExpansion: COLLAPSED_COPY_GROUPS,
        groupedRows: false,
        isReadOnly,
        instanceId: 1,
        getVisibleRows: () => activeRows,
      })

      const onTorrentSelect = (torrent: Torrent | null) => {
        onTorrentSelectSpy(torrent)
        setSelectedTorrent(torrent)
      }

      useTorrentTableArrowNavigation({
        rows: activeRows,
        virtualizer,
        safeLoadedRows: activeSafeLoadedRows,
        loadMore,
        isReadOnly,
        isAllSelected: selection.isAllSelected,
        selectedTorrent,
        selectedKeys: selection.selectedKeys,
        rangeRun: selection.rangeRun,
        lastSelectedIndexRef: selection.lastSelectedIndexRef,
        getSelectionIdentity: selection.getSelectionIdentity,
        selectOnly: selection.selectOnly,
        extendRange: selection.extendRange,
        onTorrentSelect,
      })

      return { selection, selectedTorrent }
    },
    { initialProps: {}, wrapper: TorrentSelectionProvider }
  )

  return {
    ...rendered,
    rows: initialRows,
    loadMore,
    onTorrentSelectSpy,
    selected: () => [...rendered.result.current.selection.selectedKeys].sort(),
  }
}

describe("useTorrentTableArrowNavigation — Shift+Arrow selection", () => {
  it("extends the selection down and unticks the last row when reversing", () => {
    const { result, rows, selected } = renderWithSelection()
    act(() => result.current.selection.selectOnly(rows[5].original, 5))

    press("ArrowDown", { shiftKey: true })
    expect(selected()).toEqual(["hash5", "hash6"])

    press("ArrowDown", { shiftKey: true })
    expect(selected()).toEqual(["hash5", "hash6", "hash7"])

    press("ArrowUp", { shiftKey: true })
    expect(selected()).toEqual(["hash5", "hash6"])
  })

  it("crosses the start row and drops the rows on the first side", () => {
    const { result, rows, selected } = renderWithSelection()
    act(() => result.current.selection.selectOnly(rows[5].original, 5))

    press("ArrowDown", { shiftKey: true })
    press("ArrowDown", { shiftKey: true })
    press("ArrowUp", { shiftKey: true })
    press("ArrowUp", { shiftKey: true })
    press("ArrowUp", { shiftKey: true })

    expect(selected()).toEqual(["hash4", "hash5"])
  })

  it("keeps rows ticked before the run after the cursor passes them and comes back", () => {
    const { result, rows, selected } = renderWithSelection()
    act(() => {
      result.current.selection.tickRows([rows[1], rows[5], rows[6]], true)
      result.current.selection.lastSelectedIndexRef.current = 5
    })

    press("ArrowDown", { shiftKey: true })
    press("ArrowDown", { shiftKey: true })
    expect(selected()).toEqual(["hash1", "hash5", "hash6", "hash7"])

    press("ArrowUp", { shiftKey: true })
    press("ArrowUp", { shiftKey: true })
    expect(selected()).toEqual(["hash1", "hash5", "hash6"])

    press("ArrowUp", { shiftKey: true })
    expect(selected()).toEqual(["hash1", "hash4", "hash5", "hash6"])
  })

  it("ends the run on a plain arrow key and starts a new run at the new cursor", () => {
    const { result, rows, selected } = renderWithSelection()
    act(() => result.current.selection.selectOnly(rows[5].original, 5))

    press("ArrowDown", { shiftKey: true })
    press("ArrowDown", { shiftKey: true })
    expect(selected()).toEqual(["hash5", "hash6", "hash7"])

    press("ArrowDown")
    expect(selected()).toEqual(["hash8"])

    press("ArrowDown", { shiftKey: true })
    expect(selected()).toEqual(["hash8", "hash9"])

    press("ArrowUp", { shiftKey: true })
    press("ArrowUp", { shiftKey: true })
    expect(selected()).toEqual(["hash7", "hash8"])
  })

  it("ends the run on a click or another selection change and starts a new run at the new cursor", () => {
    const { result, rows, selected } = renderWithSelection()
    act(() => result.current.selection.selectOnly(rows[5].original, 5))

    press("ArrowDown", { shiftKey: true })
    press("ArrowDown", { shiftKey: true })
    expect(selected()).toEqual(["hash5", "hash6", "hash7"])

    act(() => {
      result.current.selection.handleCheckboxChange(rows[2].original, rows[2].id, true)
    })

    press("ArrowDown", { shiftKey: true })
    expect(selected()).toEqual(["hash2", "hash3", "hash5", "hash6", "hash7"])

    press("ArrowUp", { shiftKey: true })
    expect(selected()).toEqual(["hash2", "hash5", "hash6", "hash7"])
  })

  it("acts like the plain arrow key when there is no cursor", () => {
    const down = renderWithSelection()
    press("ArrowDown", { shiftKey: true })
    expect(down.selected()).toEqual(["hash0"])
    expect(scrollToIndex).toHaveBeenCalledWith(0)

    press("ArrowDown", { shiftKey: true })
    expect(down.selected()).toEqual(["hash0", "hash1"])
    down.unmount()

    scrollToIndex.mockClear()
    const up = renderWithSelection({ rowCount: 10 })
    press("ArrowUp", { shiftKey: true })
    expect(up.selected()).toEqual(["hash9"])
    expect(scrollToIndex).toHaveBeenCalledWith(9)
  })

  it("does nothing in Select all mode", () => {
    const { result, selected } = renderWithSelection()
    act(() => result.current.selection.selectAll())

    const downEvent = press("ArrowDown", { shiftKey: true })
    const upEvent = press("ArrowUp", { shiftKey: true })

    expect(downEvent.defaultPrevented).toBe(false)
    expect(upEvent.defaultPrevented).toBe(false)
    expect(result.current.selection.isAllSelected).toBe(true)
    expect(selected()).toEqual([])
    expect(scrollToIndex).not.toHaveBeenCalled()
  })

  it("does nothing on a read-only instance", () => {
    const { selected, onTorrentSelectSpy } = renderWithSelection({
      isReadOnly: true,
      initialSelectedTorrent: { hash: "hash5" } as Torrent,
    })

    const downEvent = press("ArrowDown", { shiftKey: true })
    const upEvent = press("ArrowUp", { shiftKey: true })

    expect(downEvent.defaultPrevented).toBe(false)
    expect(upEvent.defaultPrevented).toBe(false)
    expect(selected()).toEqual([])
    expect(onTorrentSelectSpy).not.toHaveBeenCalled()
    expect(scrollToIndex).not.toHaveBeenCalled()
  })

  it.each<[string, () => HTMLElement]>([
    ["a dialog", () => {
      const dialog = document.createElement("div")
      dialog.setAttribute("role", "dialog")
      dialog.appendChild(document.createElement("button"))
      return dialog
    }],
    ["a combobox", () => {
      const combo = document.createElement("div")
      combo.setAttribute("role", "combobox")
      combo.appendChild(document.createElement("button"))
      return combo
    }],
  ])("stays quiet in %s", (_name, makeTarget) => {
    const { result, rows, selected } = renderWithSelection()
    act(() => result.current.selection.selectOnly(rows[5].original, 5))

    const root = makeTarget()
    document.body.appendChild(root)
    const dispatchTarget = root.firstElementChild ?? root
    const event = new KeyboardEvent("keydown", { key: "ArrowDown", shiftKey: true, bubbles: true, cancelable: true })
    act(() => {
      dispatchTarget.dispatchEvent(event)
    })
    root.remove()

    expect(event.defaultPrevented).toBe(false)
    expect(selected()).toEqual(["hash5"])
    expect(scrollToIndex).not.toHaveBeenCalled()
  })

  it("scrolls to the cursor, loads more rows near the end, and keeps the run across loaded pages", () => {
    const allRows = makeRows(200)
    const { result, rerender, selected, loadMore } = renderWithSelection({
      rowCount: 200,
      safeLoadedRows: 100,
    })
    act(() => result.current.selection.selectOnly(allRows[58].original, 58))

    press("ArrowDown", { shiftKey: true })
    expect(scrollToIndex).toHaveBeenCalledWith(59)
    expect(loadMore).toHaveBeenCalledTimes(1)

    rerender({ rows: allRows, safeLoadedRows: 200 })

    press("ArrowDown", { shiftKey: true })
    expect(scrollToIndex).toHaveBeenCalledWith(60)
    expect(selected()).toEqual(["hash58", "hash59", "hash60"])

    press("ArrowUp", { shiftKey: true })
    expect(selected()).toEqual(["hash58", "hash59"])
  })

  it("moves the details panel while open and keeps it open at the boundary", () => {
    const rows = makeRows(3)
    const { result, onTorrentSelectSpy } = renderWithSelection({
      rowCount: 3,
      initialSelectedTorrent: rows[1].original,
    })
    act(() => result.current.selection.selectOnly(rows[1].original, 1))

    press("ArrowDown", { shiftKey: true })
    expect(result.current.selectedTorrent?.hash).toBe("hash2")
    expect(onTorrentSelectSpy).toHaveBeenCalledTimes(1)

    press("ArrowDown", { shiftKey: true })
    expect(result.current.selectedTorrent?.hash).toBe("hash2")
    expect(onTorrentSelectSpy).toHaveBeenCalledTimes(1)

    press("ArrowUp", { shiftKey: true })
    expect(result.current.selectedTorrent?.hash).toBe("hash1")
    expect(onTorrentSelectSpy).toHaveBeenCalledTimes(2)
  })

  it("rebuilds the range after rows reorder even if a boundary press happens first", () => {
    const initial = makeRows(4)
    const { result, rerender, selected } = renderWithSelection({ rowCount: 4 })
    act(() => result.current.selection.selectOnly(initial[1].original, 1))

    press("ArrowDown", { shiftKey: true })
    press("ArrowDown", { shiftKey: true })
    expect(selected()).toEqual(["hash1", "hash2", "hash3"])

    const reordered = [initial[3], initial[0], initial[1], initial[2]]
    rerender({ rows: reordered, safeLoadedRows: 4 })

    press("ArrowUp", { shiftKey: true })
    expect(selected()).toEqual(["hash0", "hash1", "hash3"])

    press("ArrowDown", { shiftKey: true })
    expect(selected()).toEqual(["hash0", "hash1"])
  })
})
