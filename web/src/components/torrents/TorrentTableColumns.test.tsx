/*
 * Copyright (c) 2025-2026, s0up and the autobrr contributors.
 * SPDX-License-Identifier: GPL-2.0-or-later
 */

import { TooltipProvider } from "@/components/ui/tooltip"
import i18n from "@/i18n"
import { type IncognitoView, useIncognito } from "@/lib/incognito"
import { buildTrackerCustomizationLookup } from "@/lib/tracker-customizations"
import { noteSeedingTimes } from "@/lib/scheduled-delete"
import { makeTorrent } from "@/test/mockTorrent"
import type { Torrent } from "@/types"
import { act, cleanup, fireEvent, render, renderHook, screen, within } from "@testing-library/react"
import type { ReactElement } from "react"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"

import { createColumns, type TableViewMode } from "./TorrentTableColumns"

const incognitoState = vi.hoisted(() => ({ on: false }))
vi.mock("@/lib/incognito/mode", () => ({ useIncognitoMode: () => [incognitoState.on, () => {}] }))

function incognitoView(on = false): IncognitoView {
  incognitoState.on = on
  return renderHook(() => useIncognito()).result.current
}

function iconColumnSizes(viewMode: TableViewMode) {
  return createColumns({ incognito: incognitoView(), viewMode }, i18n.getFixedT(null, "torrents"))
    .filter(col => col.id === "status_icon" || col.id === "tracker_icon")
    .map(({ size, minSize, maxSize }) => ({ size, minSize, maxSize }))
}

describe("icon columns", () => {
  it.each([
    ["normal", 40],
    ["dense", 32],
  ] as const)("%s mode sizes both icon columns to icon plus padding", (viewMode, width) => {
    const sizes = iconColumnSizes(viewMode)
    expect(sizes).toEqual([
      { size: width, minSize: width, maxSize: width },
      { size: width, minSize: width, maxSize: width },
    ])
  })
})

describe("reannounce column", () => {
  afterEach(cleanup)

  function reannounceCell(state: string, reannounce: number | undefined): string {
    const column = createColumns({ incognito: incognitoView() }, i18n.getFixedT(null, "torrents"))
      .find(col => "accessorKey" in col && col.accessorKey === "reannounce")!
    const cell = column.cell as (ctx: { row: { original: Torrent } }) => ReactElement
    return render(cell({ row: { original: { state, reannounce } as Torrent } })).container.textContent ?? ""
  }

  it("shows a dash when the row does not carry reannounce", () => {
    expect(reannounceCell("uploading", undefined)).toBe("—")
  })

  it("shows a dash for a stopped torrent", () => {
    expect(reannounceCell("stoppedUP", 0)).toBe("—")
  })

  it("shows now for 0 on an active torrent", () => {
    expect(reannounceCell("uploading", 0)).toBe("now")
  })

  it("shows minutes for an active torrent", () => {
    expect(reannounceCell("stalledUP", 840)).toBe("14m")
  })
})

describe("popularity and private columns", () => {
  afterEach(cleanup)

  function cellText(accessorKey: "popularity" | "private", original: Partial<Torrent>): string {
    const column = createColumns({ incognito: incognitoView() }, i18n.getFixedT(null, "torrents"))
      .find(col => "accessorKey" in col && col.accessorKey === accessorKey)!
    const cell = column.cell as (ctx: { row: { original: Torrent } }) => ReactElement
    return render(cell({ row: { original: original as Torrent } })).container.textContent ?? ""
  }

  it("shows a dash when the row does not carry popularity", () => {
    expect(cellText("popularity", {})).toBe("—")
  })

  it("shows a popularity of 0 as a value", () => {
    expect(cellText("popularity", { popularity: 0 })).toBe("0.00")
  })

  it("shows a dash when the row does not carry private", () => {
    expect(cellText("private", {})).toBe("—")
  })

  it("shows the private value", () => {
    expect(cellText("private", { private: true })).toBe("Yes")
    cleanup()
    expect(cellText("private", { private: false })).toBe("No")
  })
})

describe("name column", () => {
  afterEach(cleanup)

  function nameCell(original: Partial<Torrent>): string {
    const column = createColumns({ incognito: incognitoView() }, i18n.getFixedT(null, "torrents"))
      .find(col => "accessorKey" in col && col.accessorKey === "name")!
    const cell = column.cell as (ctx: { row: { original: Torrent } }) => ReactElement
    return render(cell({ row: { original: { name: "Example.Show.S01E01-GRP", ...original } as Torrent } }), { wrapper: TooltipProvider }).container.textContent ?? ""
  }

  it("shows the badge of a helper torrent", () => {
    expect(nameCell({ qui_helper: "transfer" })).toBe("Transfer helperExample.Show.S01E01-GRP")
    expect(nameCell({ qui_helper: "share" })).toBe("Share helperExample.Show.S01E01-GRP")
  })

  it("shows no badge on a torrent that is no helper", () => {
    expect(nameCell({ tags: "qui-transfer" })).toBe("Example.Show.S01E01-GRP")
  })

  it("shows the clock of a Scheduled delete before the name, and a tap gives the terms, the files, the time left, and the cross-seeds", async () => {
    const scheduled = { seeding_time_seconds: 7 * 86400, ratio: 2, delete_files: true }
    nameCell({ seeding_time: 5 * 86400, scheduled_delete: scheduled })

    const clock = screen.getByRole("img", { name: "Scheduled delete" })
    fireEvent.pointerDown(clock, { pointerType: "touch" })
    fireEvent(clock, new PointerEvent("click", { bubbles: true, pointerType: "mouse" }))

    expect((await screen.findByRole("tooltip")).textContent).toBe([
      "Scheduled delete",
      "Deletes after 7 days of seeding or at ratio 2.0, whichever comes first. The files go too.",
      "2d of seeding left.",
      "qui adds no new cross-seeds for this torrent.",
    ].join(""))
  })

  it("counts the seeding time left from when the row arrived, for a seed whose row did not change since", async () => {
    const arrived = Date.UTC(2026, 11, 10)
    const row = { hash: "aaaa0001", state: "stalledUP", seeding_time: 5 * 86400, scheduled_delete: { seeding_time_seconds: 7 * 86400, delete_files: false } }
    noteSeedingTimes([makeTorrent(row)], arrived)
    vi.spyOn(Date, "now").mockReturnValue(arrived + 86400 * 1000)
    nameCell(row)

    const clock = screen.getByRole("img", { name: "Scheduled delete" })
    fireEvent.pointerDown(clock, { pointerType: "touch" })
    fireEvent(clock, new PointerEvent("click", { bubbles: true, pointerType: "mouse" }))

    expect((await screen.findByRole("tooltip")).textContent).toContain("1d of seeding left.")
  })

  it("shows no clock on a torrent with no Scheduled delete", () => {
    nameCell({})

    expect(screen.queryByRole("img", { name: "Scheduled delete" })).toBeNull()
  })
})

describe("cut-off cell text", () => {
  afterEach(cleanup)
  beforeEach(() => {
    delete (window as Window & { ontouchstart?: unknown }).ontouchstart
  })

  function layout(scrollWidth: number) {
    vi.spyOn(HTMLElement.prototype, "scrollWidth", "get").mockReturnValue(scrollWidth)
    vi.spyOn(HTMLElement.prototype, "clientWidth", "get").mockReturnValue(50)
  }

  function focusCell(accessorKey: "name" | "category" | "tags", text: string, incognito = false) {
    const column = createColumns({ incognito: incognitoView(incognito) }, i18n.getFixedT(null, "torrents"))
      .find(col => "accessorKey" in col && col.accessorKey === accessorKey)!
    const cell = column.cell as (ctx: { row: { original: Torrent } }) => ReactElement
    const original = { hash: "9f8e7d6c5b4a3210", name: "Example.Show.S01E01-GRP", category: "tv-shows", tags: "seed, keep" } as Torrent
    render(cell({ row: { original } }), { wrapper: TooltipProvider })
    fireEvent.pointerEnter(screen.getByText(text))
    fireEvent.focus(screen.getByText(text))
    return screen.queryByRole("tooltip")?.textContent
  }

  it.each([
    ["name", "Example.Show.S01E01-GRP"],
    ["category", "tv-shows"],
    ["tags", "seed, keep"],
  ] as const)("shows the full %s when it is cut off", (accessorKey, text) => {
    layout(200)
    expect(focusCell(accessorKey, text)).toContain(text)
  })

  it.each([
    ["name", "Example.Show.S01E01-GRP"],
    ["category", "tv-shows"],
    ["tags", "seed, keep"],
  ] as const)("shows no tooltip when the %s fits", (accessorKey, text) => {
    layout(50)
    expect(focusCell(accessorKey, text)).toBeUndefined()
  })

  it("measures no cell until the pointer enters it", () => {
    layout(200)
    const column = createColumns({ incognito: incognitoView() }, i18n.getFixedT(null, "torrents"))
      .find(col => "accessorKey" in col && col.accessorKey === "tags")!
    const cell = column.cell as (ctx: { row: { original: Torrent } }) => ReactElement
    render(cell({ row: { original: { hash: "9f8e7d6c5b4a3210", tags: "seed, keep" } as Torrent } }), { wrapper: TooltipProvider })

    expect(document.querySelector("[data-slot=truncated-text]")).toBeNull()
  })

  it("shows the fake tags in the tooltip in incognito mode", () => {
    layout(200)
    const fake = incognitoView(true).tags("seed, keep")
    expect(fake).not.toContain("seed")
    expect(focusCell("tags", fake, true)).toContain(fake)
  })

  it("keeps the CellText tooltip open when the pointer leaves the trigger after opening, and unmounts when closed", () => {
    vi.useFakeTimers()
    try {
      layout(200)
      const column = createColumns({ incognito: incognitoView() }, i18n.getFixedT(null, "torrents"))
        .find(col => "accessorKey" in col && col.accessorKey === "name")!
      const cell = column.cell as (ctx: { row: { original: Torrent } }) => ReactElement
      const { container } = render(
        cell({ row: { original: { hash: "9f8e7d6c5b4a32109f8e7d6c5b4a32109f8e7d6c", name: "Example.Show.S01E01-GRP" } as Torrent } }),
        { wrapper: TooltipProvider }
      )

      const trigger = () => within(container).getByText("Example.Show.S01E01-GRP")
      fireEvent.pointerEnter(trigger())
      fireEvent.pointerMove(trigger())
      act(() => {
        vi.advanceTimersByTime(450)
      })
      expect(screen.queryByRole("tooltip")?.textContent).toContain("Example.Show.S01E01-GRP")

      fireEvent.pointerLeave(trigger())
      expect(screen.queryByRole("tooltip")?.textContent).toContain("Example.Show.S01E01-GRP")

      fireEvent.keyDown(document, { key: "Escape" })
      expect(screen.queryByRole("tooltip")).toBeNull()
      expect(document.querySelector("[data-slot=truncated-text]")).toBeNull()
    } finally {
      vi.useRealTimers()
    }
  })

  it("does not open a CellText tooltip if the pointer leaves before the delay finishes", () => {
    vi.useFakeTimers()
    try {
      layout(200)
      const column = createColumns({ incognito: incognitoView() }, i18n.getFixedT(null, "torrents"))
        .find(col => "accessorKey" in col && col.accessorKey === "name")!
      const cell = column.cell as (ctx: { row: { original: Torrent } }) => ReactElement
      render(
        cell({ row: { original: { hash: "9f8e7d6c5b4a32109f8e7d6c5b4a32109f8e7d6c", name: "Example.Show.S01E01-GRP" } as Torrent } }),
        { wrapper: TooltipProvider }
      )

      fireEvent.pointerEnter(screen.getByText("Example.Show.S01E01-GRP"))
      fireEvent.pointerMove(screen.getByText("Example.Show.S01E01-GRP"))
      fireEvent.pointerLeave(screen.getByText("Example.Show.S01E01-GRP"))
      act(() => {
        vi.advanceTimersByTime(450)
      })
      expect(screen.queryByRole("tooltip")).toBeNull()
      expect(document.querySelector("[data-slot=truncated-text]")).toBeNull()
    } finally {
      vi.useRealTimers()
    }
  })
})

describe("tracker column in incognito mode", () => {
  afterEach(cleanup)

  const lookup = buildTrackerCustomizationLookup([{ id: 1, displayName: "Planted Tracker", domains: ["tracker.planted.invalid"], createdAt: "", updatedAt: "" }])

  function trackerCell(id: "tracker" | "tracker_icon", incognito: IncognitoView) {
    const column = createColumns({ incognito, trackerCustomizationLookup: lookup }, i18n.getFixedT(null, "torrents"))
      .find(col => col.id === id || ("accessorKey" in col && col.accessorKey === id))!
    const cell = column.cell as (ctx: { row: { original: Torrent } }) => ReactElement
    const original = { hash: "9f8e7d6c5b4a3210", tracker: "https://tracker.planted.invalid/announce" } as Torrent
    return render(cell({ row: { original } }), { wrapper: TooltipProvider }).container
  }

  it("shows the fake name that the sidebar shows for a customized tracker", () => {
    const incognito = incognitoView(true)
    const sidebarName = incognito.tracker("Planted Tracker")
    expect(trackerCell("tracker", incognito).textContent).toBe(sidebarName)
  })

  it("labels the tracker icon with the fake host", () => {
    const incognito = incognitoView(true)
    const icon = trackerCell("tracker_icon", incognito).querySelector("[role=img]")
    expect(icon?.getAttribute("aria-label")).toBe(incognito.tracker("tracker.planted.invalid"))
  })

  it("sorts by the fake name it shows", () => {
    const incognito = incognitoView(true)
    const column = createColumns({ incognito, trackerCustomizationLookup: lookup }, i18n.getFixedT(null, "torrents"))
      .find(col => "accessorKey" in col && col.accessorKey === "tracker")!
    const accessor = "accessorFn" in column ? column.accessorFn : undefined
    expect(accessor?.({ tracker: "https://tracker.planted.invalid/announce" } as Torrent, 0)).toBe(incognito.tracker("Planted Tracker"))
  })

  it("shows the customized name with incognito mode off", () => {
    expect(trackerCell("tracker", incognitoView()).textContent).toBe("Planted Tracker")
  })

  it("keeps the tracker tooltip open when the pointer leaves the trigger after opening, and closes on dismiss", () => {
    vi.useFakeTimers()
    try {
      delete (window as Window & { ontouchstart?: unknown }).ontouchstart
      const container = trackerCell("tracker", incognitoView())
      const trigger = () => within(container).getByText("Planted Tracker")

      fireEvent.pointerEnter(trigger())
      fireEvent.pointerMove(trigger())
      act(() => {
        vi.advanceTimersByTime(450)
      })
      expect(screen.queryByRole("tooltip")?.textContent).toContain("tracker.planted.invalid")

      fireEvent.pointerLeave(trigger())
      expect(screen.queryByRole("tooltip")?.textContent).toContain("tracker.planted.invalid")

      fireEvent.keyDown(document, { key: "Escape" })
      expect(screen.queryByRole("tooltip")).toBeNull()
    } finally {
      vi.useRealTimers()
    }
  })

  it("does not open a tracker tooltip if the pointer leaves before the delay finishes", () => {
    vi.useFakeTimers()
    try {
      delete (window as Window & { ontouchstart?: unknown }).ontouchstart
      trackerCell("tracker", incognitoView())

      fireEvent.pointerEnter(screen.getByText("Planted Tracker"))
      fireEvent.pointerMove(screen.getByText("Planted Tracker"))
      fireEvent.pointerLeave(screen.getByText("Planted Tracker"))
      act(() => {
        vi.advanceTimersByTime(450)
      })
      expect(screen.queryByRole("tooltip")).toBeNull()
    } finally {
      vi.useRealTimers()
    }
  })
})
