/*
 * Copyright (c) 2026, s0up and the autobrr contributors.
 * SPDX-License-Identifier: GPL-2.0-or-later
 */

import { makeTorrent } from "@/test/mockTorrent"
import type { TorrentRow } from "@/components/torrents/tanstackTableFeatures"
import { useIncognito } from "@/lib/incognito"
import type { Torrent } from "@/types"
import { cleanup, render, renderHook, screen } from "@testing-library/react"
import { afterEach, describe, expect, it, vi } from "vitest"
import "@/i18n"
import { createColumns } from "@/components/torrents/TorrentTableColumns"
import { TooltipProvider } from "@/components/ui/tooltip"
import i18n from "@/i18n"
import { TorrentTableRow, torrentTableRowPropsAreEqual, type PreparedTableLayout, type TorrentTableRowProps } from "../TorrentTableRow"

vi.mock("react-i18next", async (importOriginal) => ({
  ...await importOriginal<typeof import("react-i18next")>(),
  useTranslation: () => ({
    t: (key: string) => key,
  }),
}))

const EMPTY_LAYOUT: PreparedTableLayout = {
  columns: [],
  pillColId: undefined,
  busyColId: undefined,
}

afterEach(cleanup)

function makeRow(torrent: Torrent, id = torrent.hash): TorrentRow {
  return { id, original: torrent } as TorrentRow
}

function makeProps(overrides: Partial<TorrentTableRowProps> = {}): TorrentTableRowProps {
  const torrent = makeTorrent({ hash: "a" })
  return {
    row: makeRow(torrent),
    virtualIndex: 0,
    virtualStart: 0,
    virtualSize: 40,
    isSelected: false,
    isRowSelected: false,
    desktopViewMode: "normal",
    minTableWidth: 800,
    preparedLayout: EMPTY_LAYOUT,
    compact: {} as TorrentTableRowProps["compact"],
    onRowClick: () => {},
    onRowContextMenu: () => {},
    onRowPointerDown: () => {},
    onToggleCopyGroup: () => {},
    ...overrides,
  }
}

describe("torrentTableRowPropsAreEqual", () => {
  it("treats a rebuilt Row wrapper around the same torrent object as equal", () => {
    const prev = makeProps()
    const next = { ...prev, row: makeRow(prev.row.original, prev.row.id) }
    expect(torrentTableRowPropsAreEqual(prev, next)).toBe(true)
  })

  it("re-renders when the torrent object identity changes, even for equal values", () => {
    const prev = makeProps()
    const next = { ...prev, row: makeRow(makeTorrent({ hash: "a" }), prev.row.id) }
    expect(torrentTableRowPropsAreEqual(prev, next)).toBe(false)
  })

  it("re-renders when the row id changes", () => {
    const prev = makeProps()
    const next = { ...prev, row: makeRow(prev.row.original, "other-id") }
    expect(torrentTableRowPropsAreEqual(prev, next)).toBe(false)
  })

  it("re-renders when a table-level display token changes identity", () => {
    const prev = makeProps()
    expect(torrentTableRowPropsAreEqual(prev, { ...prev, preparedLayout: { ...EMPTY_LAYOUT } })).toBe(false)
    expect(torrentTableRowPropsAreEqual(prev, { ...prev, compact: {} as TorrentTableRowProps["compact"] })).toBe(false)
  })

  it("re-renders on primitive prop changes", () => {
    const prev = makeProps()
    expect(torrentTableRowPropsAreEqual(prev, { ...prev, isRowSelected: true })).toBe(false)
    expect(torrentTableRowPropsAreEqual(prev, { ...prev, virtualStart: 40 })).toBe(false)
    expect(torrentTableRowPropsAreEqual(prev, { ...prev, desktopViewMode: "dense" })).toBe(false)
  })

  it("compares props it does not know about, so a new prop is never silently ignored", () => {
    const prev = makeProps()
    const next = { ...prev, futureProp: 1 } as TorrentTableRowProps
    const prevWithOld = { ...prev, futureProp: 0 } as TorrentTableRowProps
    expect(torrentTableRowPropsAreEqual(prevWithOld, next)).toBe(false)
  })
})

describe("TorrentTableRow slot recycling focus", () => {
  function makeInteractiveProps(torrent: Torrent, overrides: Partial<TorrentTableRowProps> = {}): TorrentTableRowProps {
    const incognito = renderHook(() => useIncognito()).result.current
    const onCheckboxChange = vi.fn()
    const preparedLayout: PreparedTableLayout = {
      columns: [{
        id: "select",
        width: 40,
        flexGrow: 0,
        cellClassName: "flex items-center justify-center",
        renderCell: (cellTorrent, rowId) => (
          <button
            type="button"
            role="checkbox"
            aria-checked={false}
            aria-label={`Select ${cellTorrent.name}`}
            onClick={() => onCheckboxChange(cellTorrent, rowId, true)}
          />
        ),
      }],
      pillColId: undefined,
      busyColId: undefined,
    }
    return makeProps({
      row: makeRow(torrent, torrent.hash),
      preparedLayout,
      compact: {
        showCheckbox: true,
        incognito,
        speedUnit: "bytes",
        supportsTrackerHealth: false,
        trackerIcons: undefined,
        trackerCustomizationLookup: new Map(),
        onCheckboxPointerDown: () => {},
        onCheckboxChange,
      },
      ...overrides,
    })
  }

  it.each(["normal", "compact"] as const)("blurs a focused row checkbox when the slot switches to a different torrent (%s)", (desktopViewMode) => {
    const first = makeTorrent({ hash: "aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa", name: "First Torrent" })
    const second = makeTorrent({ hash: "bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb", name: "Second Torrent" })
    const initialProps = makeInteractiveProps(first, { desktopViewMode })
    const { container, rerender } = render(<TorrentTableRow {...initialProps} />)

    const checkbox = container.querySelector<HTMLButtonElement>("[role=\"checkbox\"]")!
    checkbox.focus()
    expect(document.activeElement).toBe(checkbox)

    rerender(<TorrentTableRow {...initialProps} row={makeRow(second, second.hash)} virtualIndex={40} virtualStart={1600} />)

    expect(container.contains(document.activeElement)).toBe(false)
  })
})

describe("TorrentTableRow Scheduled delete clock in a closed Copy group", () => {
  function renderGroupRow(top: Torrent, sorted: Torrent) {
    const incognito = renderHook(() => useIncognito()).result.current
    const name = createColumns({ incognito }, i18n.getFixedT(null, "torrents")).find(col => "accessorKey" in col && col.accessorKey === "name")!
    const preparedLayout: PreparedTableLayout = {
      columns: [{ id: "name", width: 300, flexGrow: 1, cellClassName: "", renderCell: name.renderTorrentCell! }],
      pillColId: undefined,
      busyColId: undefined,
    }
    render(<TorrentTableRow {...makeProps({ row: makeRow(top), preparedLayout, sortedTorrent: sorted, sortedColumnId: "name" })} />, { wrapper: TooltipProvider })
  }
  const schedule = { seeding_time_seconds: 7 * 86400, delete_files: false }
  const top = makeTorrent({ hash: "abcdef0123456789abcdef0123456789abcdef21", name: "Delta Release" })
  const sorted = makeTorrent({ hash: "abcdef0123456789abcdef0123456789abcdef22", name: "Alpha Copy Of Delta" })

  it("shows the clock of the Group representative while the name of another copy sorts first", () => {
    renderGroupRow({ ...top, scheduled_delete: schedule }, sorted)

    expect(screen.getByText("Alpha Copy Of Delta")).not.toBeNull()
    expect(screen.getByRole("img", { name: "scheduledDelete.mark" })).not.toBeNull()
  })

  it("shows no clock for a schedule that only another copy has", () => {
    renderGroupRow(top, { ...sorted, scheduled_delete: schedule })

    expect(screen.queryByRole("img", { name: "scheduledDelete.mark" })).toBeNull()
  })
})
