/*
 * Copyright (c) 2025-2026, s0up and the autobrr contributors.
 * SPDX-License-Identifier: GPL-2.0-or-later
 */

import { CompactRow } from "@/components/torrents/table/CompactRow"
import { TooltipProvider } from "@/components/ui/tooltip"
import { useIncognito } from "@/lib/incognito"
import type { TrackerCustomizationLookup } from "@/lib/tracker-customizations"
import { makeTorrent } from "@/test/mockTorrent"
import { cleanup, fireEvent, render, renderHook, screen } from "@testing-library/react"
import type { Torrent } from "@/types"
import userEvent from "@testing-library/user-event"
import { afterEach, describe, expect, it, vi } from "vitest"
import "@/i18n"

vi.mock("react-i18next", async (importOriginal) => ({
  ...await importOriginal<typeof import("react-i18next")>(),
  useTranslation: () => ({
    t: (key: string, options?: Record<string, unknown>) => key === "scheduledDelete.seedingLeft" && options ? `${key} ${JSON.stringify(options)}` : key,
  }),
}))

const incognitoState = vi.hoisted(() => ({ on: false }))
vi.mock("@/lib/incognito/mode", () => ({ useIncognitoMode: () => [incognitoState.on, () => {}] }))

function incognitoView(on: boolean) {
  incognitoState.on = on
  return renderHook(() => useIncognito()).result.current
}

afterEach(cleanup)

const emptyLookup: TrackerCustomizationLookup = new Map()

function renderCompactRow(overrides: {
  torrent?: Torrent
  displayTorrent?: Torrent
  incognitoMode?: boolean
  showCheckbox?: boolean
  onClick?: (e: React.MouseEvent) => void
  onCheckboxChange?: (torrent: Torrent, rowId: string, checked: boolean) => void
} = {}) {
  const torrent = overrides.torrent ?? makeTorrent({ name: "My Torrent", hash: "hash-1" })
  return render(
    <CompactRow
      torrent={torrent}
      displayTorrent={overrides.displayTorrent}
      rowId="row-0"
      rowIndex={0}
      isSelected={false}
      isRowSelected={false}
      showCheckbox={overrides.showCheckbox ?? true}
      onClick={overrides.onClick ?? vi.fn()}
      onContextMenu={vi.fn()}
      onPointerDown={vi.fn()}
      onCheckboxPointerDown={vi.fn()}
      onCheckboxChange={overrides.onCheckboxChange ?? vi.fn()}
      incognito={incognitoView(overrides.incognitoMode ?? false)}
      speedUnit="bytes"
      supportsTrackerHealth={false}
      trackerIcons={undefined}
      trackerCustomizationLookup={emptyLookup}
      style={{}}
    />,
    { wrapper: TooltipProvider }
  )
}

describe("CompactRow", () => {
  it("shows the clock of a Scheduled delete only on a scheduled torrent", () => {
    renderCompactRow({ torrent: makeTorrent({ name: "Kept", hash: "hash-1" }) })
    expect(screen.queryByRole("img", { name: "scheduledDelete.mark" })).toBeNull()
    cleanup()

    renderCompactRow({ torrent: makeTorrent({ name: "Scheduled", hash: "abcdef0123456789abcdef0123456789abcdef0d", scheduled_delete: { ratio: 1, delete_files: false } }) })
    expect(screen.getByRole("img", { name: "scheduledDelete.mark" })).not.toBeNull()
  })

  it("counts the seeding time left from the scheduled torrent, not from the sorted value a closed group shows", async () => {
    const scheduled = makeTorrent({ name: "Group", hash: "abcdef0123456789abcdef0123456789abcdef0e", state: "stalledUP", seeding_time: 5 * 86400, scheduled_delete: { seeding_time_seconds: 7 * 86400, delete_files: false } })
    renderCompactRow({ torrent: scheduled, displayTorrent: { ...scheduled, seeding_time: 86400 } })

    const clock = screen.getByRole("img", { name: "scheduledDelete.mark" })
    fireEvent.pointerDown(clock, { pointerType: "touch" })
    fireEvent(clock, new PointerEvent("click", { bubbles: true, pointerType: "mouse" }))

    expect((await screen.findByRole("tooltip")).textContent).toContain("scheduledDelete.seedingLeft {\"left\":\"2d\"}")
  })

  it("lets a keyboard user reach the clock with Tab", async () => {
    renderCompactRow({ showCheckbox: false, torrent: makeTorrent({ name: "Scheduled", hash: "abcdef0123456789abcdef0123456789abcdef0f", scheduled_delete: { ratio: 1, delete_files: false } }) })

    await userEvent.tab()

    expect(document.activeElement).toBe(screen.getByRole("button", { name: "scheduledDelete.mark" }))
  })

  it("does not fire the row click when clicking or activating the clock with Enter or Space", async () => {
    const onClick = vi.fn()
    renderCompactRow({
      showCheckbox: false,
      onClick,
      torrent: makeTorrent({ name: "Scheduled", hash: "abcdef0123456789abcdef0123456789abcdef10", scheduled_delete: { ratio: 1, delete_files: false } }),
    })

    const clock = screen.getByRole("button", { name: "scheduledDelete.mark" })
    await userEvent.click(clock)
    clock.focus()
    await userEvent.keyboard("{Enter}")
    await userEvent.keyboard(" ")

    expect(onClick).not.toHaveBeenCalled()
  })

  it("renders the torrent name when not in incognito mode", () => {
    const { container } = renderCompactRow({
      torrent: makeTorrent({ name: "Ubuntu 24.04 ISO", hash: "hash-1" }),
    })
    expect(container.textContent).toContain("Ubuntu 24.04 ISO")
  })

  it("masks the name with a Linux ISO alias in incognito mode", () => {
    const torrent = makeTorrent({ name: "Ubuntu 24.04 ISO", hash: "hash-xyz" })
    const { container } = renderCompactRow({ torrent, incognitoMode: true })
    expect(container.textContent).not.toContain("Ubuntu 24.04 ISO")
    expect(container.textContent).toContain(incognitoView(true).torrentName(torrent))
  })

  it("renders the progress percentage", () => {
    const { container } = renderCompactRow({
      torrent: makeTorrent({ name: "t", hash: "h", progress: 0.5 }),
    })
    expect(container.textContent).toContain("50%")
  })

  it("renders an infinite ratio as the infinity glyph", () => {
    const { container } = renderCompactRow({
      torrent: makeTorrent({ name: "t", hash: "h", ratio: -1 }),
    })
    expect(container.textContent).toContain("∞")
  })

  it("shows a download-speed indicator when downloading", () => {
    const { container } = renderCompactRow({
      torrent: makeTorrent({ name: "t", hash: "h", dlspeed: 1024 }),
    })
    expect(container.textContent).toContain("↓")
  })

  it("omits speed indicators when idle", () => {
    const { container } = renderCompactRow({
      torrent: makeTorrent({ name: "t", hash: "h", dlspeed: 0, upspeed: 0 }),
    })
    expect(container.textContent).not.toContain("↓")
    expect(container.textContent).not.toContain("↑")
  })

  it("renders a checkbox and forwards toggles to onCheckboxChange", () => {
    const onCheckboxChange = vi.fn()
    const torrent = makeTorrent({ name: "t", hash: "hash-1" })
    const { container } = renderCompactRow({ torrent, onCheckboxChange })
    const checkbox = container.querySelector("[role=\"checkbox\"]")
    expect(checkbox).not.toBeNull()
    fireEvent.click(checkbox!)
    expect(onCheckboxChange).toHaveBeenCalledWith(torrent, "row-0", true)
  })

  it("hides the checkbox when showCheckbox is false", () => {
    const { container } = renderCompactRow({ showCheckbox: false })
    expect(container.querySelector("[role=\"checkbox\"]")).toBeNull()
  })
})
