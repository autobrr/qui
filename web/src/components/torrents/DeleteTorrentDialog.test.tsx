/*
 * Copyright (c) 2026, s0up and the autobrr contributors.
 * SPDX-License-Identifier: GPL-2.0-or-later
 */

import { act, cleanup, fireEvent, render, renderHook, screen } from "@testing-library/react"
import type { ComponentProps } from "react"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import { TooltipProvider } from "@/components/ui/tooltip"
import type { CrossSeedWarningResult } from "@/hooks/useCrossSeedWarning"
import { _resetClientSettingsForTests, applyServerSettings, seedAndMarkReady } from "@/lib/client-settings"
import { useIncognito } from "@/lib/incognito"
import { makeTorrent } from "@/test/mockTorrent"
import { stubPhone } from "@/test/stubPhone"
import { DeleteTorrentDialog } from "./DeleteTorrentDialog"
import "@/i18n"

const incognito = vi.hoisted(() => ({ on: false }))
vi.mock("@/lib/incognito/mode", () => ({ useIncognitoMode: () => [incognito.on, () => {}] }))

afterEach(() => {
  cleanup()
  incognito.on = false
})

const torrents = ["Alpha", "Bravo", "Charlie", "Delta"].map(name => makeTorrent({ hash: `hash-${name}`, name }))

function renderDialog(props: Partial<ComponentProps<typeof DeleteTorrentDialog>>) {
  return render(
    <DeleteTorrentDialog
      open
      onOpenChange={vi.fn()}
      count={1}
      totalSize={0}
      formattedSize=""
      deleteFiles={false}
      onDeleteFilesChange={vi.fn()}
      isDeleteFilesLocked={false}
      onToggleDeleteFilesLock={vi.fn()}
      deleteCrossSeeds={false}
      showBlockCrossSeeds={false}
      blockCrossSeeds={false}
      onDeleteCrossSeedsChange={vi.fn()}
      onBlockCrossSeedsChange={vi.fn()}
      onConfirm={vi.fn()}
      {...props}
    />,
    { wrapper: TooltipProvider }
  )
}

describe("DeleteTorrentDialog", () => {
  it("keeps the delete-files choice of a saved schedule while the dialog is open, even when the schedule goes away", () => {
    const saved = makeTorrent({ hash: "hash-saved", scheduled_delete: { seeding_time_seconds: 7 * 86400, ratio: 2, delete_files: false } })
    const onScheduleDelete = vi.fn()
    const props = { count: 1, deleteFiles: true, onScheduleDelete }
    const { rerender } = renderDialog({ ...props, previewTorrents: [saved] })
    expect(document.getElementById("deleteFiles")!.getAttribute("aria-checked")).toBe("false")

    rerender(
      <DeleteTorrentDialog
        open
        onOpenChange={vi.fn()}
        totalSize={0}
        formattedSize=""
        onDeleteFilesChange={vi.fn()}
        isDeleteFilesLocked={false}
        onToggleDeleteFilesLock={vi.fn()}
        deleteCrossSeeds={false}
        showBlockCrossSeeds={false}
        blockCrossSeeds={false}
        onDeleteCrossSeedsChange={vi.fn()}
        onBlockCrossSeedsChange={vi.fn()}
        onConfirm={vi.fn()}
        {...props}
        previewTorrents={[{ ...saved, scheduled_delete: undefined }]}
      />
    )

    expect(document.getElementById("deleteFiles")!.getAttribute("aria-checked")).toBe("false")
    fireEvent.click(screen.getByRole("button", { name: "Schedule delete" }))
    expect(onScheduleDelete).toHaveBeenCalledWith(expect.anything(), false, false)
  })

  it("keeps the short dialog for a small delete", () => {
    renderDialog({ count: 2, previewTorrents: torrents.slice(0, 2) })

    expect(screen.getByRole("heading").textContent).toBe("Delete 2 torrent(s)?")
    expect(screen.queryByText("Alpha")).toBeNull()
    expect(screen.getByRole("button", { name: "Delete 2 torrents" })).not.toBeNull()
  })

  it("keeps a slot for the unregistered warning while it loads", () => {
    renderDialog({ count: 1, previewTorrents: torrents.slice(0, 1), isUnregisteredWarningLoading: true })

    expect(document.querySelector("[data-slot=skeleton]")).not.toBeNull()
    expect(screen.getByRole("button", { name: "Delete 1 torrent" }).hasAttribute("disabled")).toBe(false)
  })

  it("names three torrents and the rest of the count in a large delete", () => {
    renderDialog({ count: 12, previewTorrents: torrents })

    expect(screen.getByText("Charlie")).not.toBeNull()
    expect(screen.queryByText("Delta")).toBeNull()
    expect(screen.getByText("and 9 more")).not.toBeNull()
    expect(screen.queryByText(/Select all is on/)).toBeNull()
    expect(screen.getByRole("button", { name: "Delete 12 torrents" })).not.toBeNull()
  })

  it("says that select all reaches torrents that are not loaded", () => {
    renderDialog({ count: 7500, isAllSelected: true, previewTorrents: torrents })

    expect(screen.getByRole("heading").textContent).toBe("Delete 7500 torrents that match the filter?")
    expect(screen.getByText(/Select all is on\. .* 7496 of them are not loaded in the table\./)).not.toBeNull()
    expect(screen.getByText("and 7497 more")).not.toBeNull()
    expect(screen.getByRole("button", { name: "Delete 7500 torrents" })).not.toBeNull()
  })

  it("shows the select all scope also below the large delete limit", () => {
    renderDialog({ count: 2, isAllSelected: true, previewTorrents: torrents.slice(0, 2) })

    expect(screen.getByText(/^Select all is on\.[^.]*\.$/)).not.toBeNull()
    expect(screen.getByRole("button", { name: "Delete 2 torrents" })).not.toBeNull()
  })

  it("masks the names in incognito mode", () => {
    incognito.on = true
    renderDialog({ count: 12, previewTorrents: torrents })

    const fake = renderHook(() => useIncognito()).result.current.torrentName(torrents[0])
    expect(screen.queryByText("Alpha")).toBeNull()
    expect(screen.getByText(fake)).not.toBeNull()
  })

  it("keeps cross-seeds out of the select all filter count", () => {
    renderDialog({
      count: 10,
      isAllSelected: true,
      previewTorrents: torrents,
      deleteCrossSeeds: true,
      crossSeedWarning: {
        affectedTorrents: torrents.slice(0, 2).map(torrent => ({ ...torrent, matchType: "content_path" })),
        uncheckedInstances: [],
        searchState: "complete",
        hasWarning: true,
      } as unknown as CrossSeedWarningResult,
    })

    expect(screen.getByRole("heading").textContent).toBe("Delete 10 torrents that match the filter?")
    expect(screen.getByRole("button", { name: "Delete 12 torrents" })).not.toBeNull()
  })

  it("names each instance that the cross-seed check did not read", () => {
    const uncheckedInstances = [
      { instanceId: 3, instanceName: "Basement", reason: "offline" },
      { instanceId: 4, instanceName: "Spare", reason: "disabled" },
    ] as const
    for (const hasWarning of [false, true]) {
      renderDialog({
        deleteFiles: true,
        crossSeedWarning: {
          affectedTorrents: hasWarning ? [{ ...torrents[0], instanceId: 2, instanceName: "Second", matchType: "content_path" }] : [],
          uncheckedInstances,
          searchState: "complete",
          hasWarning,
        } as unknown as CrossSeedWarningResult,
      })

      expect(screen.getByText("Could not check Basement: qui cannot reach it.")).not.toBeNull()
      expect(screen.getByText("Did not check Spare: it is turned off in qui.")).not.toBeNull()
      cleanup()
    }
  })

  it.each(["upright", "tablet", "desktop"] as const)("moves focus to Cancel when it opens on a %s screen", (screenKind) => {
    stubPhone(screenKind)
    const trigger = document.createElement("button")
    document.body.append(trigger)
    trigger.focus()

    renderDialog({})

    expect(document.activeElement).toBe(screen.getByRole("button", { name: "Cancel" }))
    trigger.remove()
  })

  it.each([
    ["upright", true],
    ["tablet", false],
    ["desktop", false],
  ] as const)("on a %s screen, opens as a question that a tap outside closes: %s", async (screenKind, closes) => {
    stubPhone(screenKind)
    const onOpenChange = vi.fn()
    renderDialog({ onOpenChange })
    expect(screen.getByRole("alertdialog")).not.toBeNull()
    await act(async () => {
      await new Promise(resolve => setTimeout(resolve, 0))
    })

    fireEvent.pointerDown(document.body)
    fireEvent.click(document.body)

    expect(onOpenChange.mock.calls.some(([open]) => open === false)).toBe(closes)
  })

  it("deletes and closes on the confirm button", () => {
    const onConfirm = vi.fn()
    const onOpenChange = vi.fn()
    renderDialog({ onConfirm, onOpenChange })

    fireEvent.click(screen.getByRole("button", { name: "Delete 1 torrent" }))

    expect(onConfirm).toHaveBeenCalledTimes(1)
    expect(onOpenChange).toHaveBeenCalledWith(false)
  })

  it("names the instance of a match on another instance, and the files on the confirm button", () => {
    renderDialog({
      deleteFiles: true,
      crossSeedWarning: {
        affectedTorrents: [{ ...torrents[0], instanceId: 2, instanceName: "Second", matchType: "content_path" }],
        uncheckedInstances: [],
        searchState: "complete",
        hasWarning: true,
      } as unknown as CrossSeedWarningResult,
    })

    fireEvent.click(screen.getByText("Show affected torrents"))
    expect(screen.getByText("Second")).not.toBeNull()
    expect(screen.getByRole("button", { name: "Delete 1 torrent and files" })).not.toBeNull()
  })
  it("warns about torrents that qui first saw as unregistered less than 2 days ago, and keeps Delete enabled", () => {
    renderDialog({
      count: 340,
      isAllSelected: true,
      previewTorrents: torrents,
      unregisteredWarning: {
        count: 312,
        since: new Date(Date.now() - 3 * 60 * 60 * 1000).toISOString(),
        trackers: [
          { host: "tracker.example.invalid", count: 300 },
          { host: "other.example.invalid", count: 9 },
          { host: "third.example.invalid", count: 1 },
          { host: "fourth.example.invalid", count: 1 },
          { host: "fifth.example.invalid", count: 1 },
        ],
      },
    })

    expect(screen.getByText("Recently unregistered")).not.toBeNull()
    expect(screen.getByText("312 of 340 torrents were first seen unregistered within the last 2 days (oldest: 3 hours ago).")).not.toBeNull()
    expect(screen.queryByText(/^Earliest:/)).toBeNull()
    expect(screen.getByText("tracker.example.invalid: 300 torrents")).not.toBeNull()
    expect(screen.getByText("other.example.invalid: 9 torrents")).not.toBeNull()
    expect(screen.getByText("third.example.invalid: 1 torrent")).not.toBeNull()
    expect(screen.queryByText(/fourth\.example\.invalid/)).toBeNull()
    expect(screen.getByText("and 2 more trackers")).not.toBeNull()
    expect(screen.getByRole("button", { name: "Delete 340 torrents" }).hasAttribute("disabled")).toBe(false)
  })

  it("names the exact time without an oldest label for a single torrent", () => {
    renderDialog({
      count: 1,
      unregisteredWarning: {
        count: 1,
        since: new Date(Date.now() - 24 * 60 * 60 * 1000).toISOString(),
        trackers: [{ host: "tracker.example.invalid", count: 1 }],
      },
    })

    expect(screen.getByText("First seen unregistered 1 day ago.")).not.toBeNull()
    expect(screen.queryByText(/oldest/i)).toBeNull()
    expect(screen.getByRole("button", { name: "Delete 1 torrent" }).hasAttribute("disabled")).toBe(false)
  })

  it("names the exact time when one of several selected torrents is recent", () => {
    renderDialog({
      count: 3,
      previewTorrents: torrents,
      unregisteredWarning: {
        count: 1,
        since: new Date(Date.now() - 3 * 60 * 60 * 1000).toISOString(),
        trackers: [{ host: "tracker.example.invalid", count: 1 }],
      },
    })

    expect(screen.getByText("1 of 3 torrents was first seen unregistered 3 hours ago.")).not.toBeNull()
    expect(screen.queryByText(/oldest/i)).toBeNull()
  })

  it("says all when every torrent of a multi-torrent selection is recent", () => {
    renderDialog({
      count: 2,
      previewTorrents: torrents.slice(0, 2),
      unregisteredWarning: {
        count: 2,
        since: new Date(Date.now() - 3 * 60 * 60 * 1000).toISOString(),
        trackers: [{ host: "tracker.example.invalid", count: 2 }],
      },
    })

    expect(screen.getByText("All 2 torrents were first seen unregistered within the last 2 days (oldest: 3 hours ago).")).not.toBeNull()
  })

  it("shows no warning without an answer", () => {
    renderDialog({ count: 2, previewTorrents: torrents.slice(0, 2) })

    expect(screen.queryByText("Recently unregistered")).toBeNull()
  })
})

describe("DeleteTorrentDialog with Delete later", () => {
  beforeEach(() => {
    localStorage.clear()
    _resetClientSettingsForTests()
    seedAndMarkReady({})
  })

  const deleteLater = () => screen.getByRole("checkbox", { name: "Delete later" })
  const field = (name: string) => screen.getByLabelText(name) as HTMLInputElement

  it("shows no Delete later line while the Experimental feature is off", () => {
    renderDialog({})

    expect(screen.queryByRole("checkbox", { name: "Delete later" })).toBeNull()
    expect(screen.queryByText("qui adds no new cross-seeds for this torrent.")).toBeNull()
  })

  it("starts unticked and deletes as before", () => {
    const onConfirm = vi.fn()
    const onScheduleDelete = vi.fn()
    renderDialog({ count: 2, previewTorrents: torrents.slice(0, 2), onConfirm, onScheduleDelete })

    expect(deleteLater().getAttribute("aria-checked")).toBe("false")
    expect(screen.queryByLabelText("After seeding")).toBeNull()
    expect(screen.getByRole("heading").textContent).toBe("Delete 2 torrent(s)?")
    fireEvent.click(screen.getByRole("button", { name: "Delete 2 torrents" }))

    expect(onConfirm).toHaveBeenCalledTimes(1)
    expect(onScheduleDelete).not.toHaveBeenCalled()
  })

  it("asks for the terms when ticked, and schedules with the seeding time in seconds", () => {
    const onConfirm = vi.fn()
    const onScheduleDelete = vi.fn()
    renderDialog({ count: 2, previewTorrents: torrents.slice(0, 2), onConfirm, onScheduleDelete })

    fireEvent.click(deleteLater())

    expect(screen.getByRole("heading").textContent).toBe("Delete 2 torrent(s) later?")
    expect(screen.getByText(/You can cancel the schedule until then\./)).not.toBeNull()
    expect(screen.getByText("qui adds no new cross-seeds for this torrent.")).not.toBeNull()
    expect(field("After seeding").value).toBe("7")
    expect(field("or at ratio").value).toBe("1.0")
    expect(screen.queryByRole("button", { name: "Delete 2 torrents" })).toBeNull()

    fireEvent.change(field("After seeding"), { target: { value: "0.5" } })
    fireEvent.change(field("or at ratio"), { target: { value: "" } })
    fireEvent.click(screen.getByRole("button", { name: "Schedule delete" }))

    expect(onScheduleDelete).toHaveBeenCalledWith({ seedingTimeSeconds: 43200, ratio: undefined }, false, false)
    expect(onConfirm).not.toHaveBeenCalled()
  })

  it.each([
    ["both fields empty", "", "", true],
    ["a seeding time of zero", "0", "", true],
    ["a seeding time too large to send", "1e308", "2", true],
    ["a ratio alone", "", "2", false],
  ])("with %s, the button is disabled: %s", (_, days, ratio, disabled) => {
    renderDialog({ onScheduleDelete: vi.fn() })
    fireEvent.click(deleteLater())

    fireEvent.change(field("After seeding"), { target: { value: days } })
    fireEvent.change(field("or at ratio"), { target: { value: ratio } })

    expect(screen.getByRole("button", { name: "Schedule delete" }).hasAttribute("disabled")).toBe(disabled)
  })

  const infinite = makeTorrent({ hash: "abcdef0123456789abcdef0123456789abcdef31", name: "Seed Only Release", ratio: -1 })
  const seeded = makeTorrent({ hash: "abcdef0123456789abcdef0123456789abcdef32", name: "Shared Release", ratio: 0.4 })
  const crossSeeds = (torrent: typeof infinite) => ({
    affectedTorrents: [{ ...torrent, matchType: "content_path" }],
    uncheckedInstances: [],
    searchState: "complete",
    hasWarning: true,
  }) as unknown as CrossSeedWarningResult
  const infiniteRatioLine = "A ratio alone never deletes a torrent with an infinite ratio. Add a seeding time."

  it.each([
    ["a ratio alone on a torrent with an infinite ratio", { count: 2, previewTorrents: [seeded, infinite] }, "", true],
    ["a ratio alone on torrents that each have a ratio", { count: 2, previewTorrents: [seeded, seeded] }, "", false],
    ["a seeding time and a ratio on a torrent with an infinite ratio", { count: 1, previewTorrents: [infinite] }, "7", false],
    ["a ratio alone on Select all with torrents that are not loaded", { count: 10, isAllSelected: true, previewTorrents: [seeded] }, "", true],
    ["a ratio alone with a ticked cross-seed that has an infinite ratio", { count: 1, previewTorrents: [seeded], deleteCrossSeeds: true, crossSeedWarning: crossSeeds(infinite) }, "", true],
    ["a ratio alone with an unticked cross-seed that has an infinite ratio", { count: 1, previewTorrents: [seeded], crossSeedWarning: crossSeeds(infinite) }, "", false],
  ])("with %s, shows the infinite ratio line: %s", (_, props, days, shown) => {
    renderDialog({ ...props, onScheduleDelete: vi.fn() })
    fireEvent.click(deleteLater())

    fireEvent.change(field("After seeding"), { target: { value: days } })
    fireEvent.change(field("or at ratio"), { target: { value: "2" } })

    expect(screen.queryByText(infiniteRatioLine) !== null).toBe(shown)
    expect(screen.getByRole("button", { name: "Schedule delete" }).hasAttribute("disabled")).toBe(false)
  })

  it("brings back the last values used, and never opens ticked", () => {
    renderDialog({ onScheduleDelete: vi.fn() })
    fireEvent.click(deleteLater())
    fireEvent.change(field("After seeding"), { target: { value: "3" } })
    fireEvent.change(field("or at ratio"), { target: { value: "" } })
    fireEvent.click(screen.getByRole("button", { name: "Schedule delete" }))
    cleanup()

    renderDialog({ onScheduleDelete: vi.fn() })

    expect(deleteLater().getAttribute("aria-checked")).toBe("false")
    fireEvent.click(deleteLater())
    expect(field("After seeding").value).toBe("3")
    expect(field("or at ratio").value).toBe("")
  })

  it("takes no input until the server has sent the saved values", () => {
    _resetClientSettingsForTests()
    renderDialog({ onScheduleDelete: vi.fn() })

    expect(deleteLater().hasAttribute("disabled")).toBe(true)

    const server = { "qui-delete-later-terms": JSON.stringify({ days: "30", ratio: "" }) }
    act(() => {
      applyServerSettings(server)
      seedAndMarkReady(server)
    })
    fireEvent.click(deleteLater())

    expect(field("After seeding").value).toBe("30")
    expect(field("or at ratio").value).toBe("")
  })

  const sched = { seeding_time_seconds: 14 * 86400, ratio: 2.5, delete_files: false }
  const sA = makeTorrent({ hash: "abcdef0123456789abcdef0123456789abcdef41", name: "Sched A", scheduled_delete: sched })
  const sB = makeTorrent({ hash: "abcdef0123456789abcdef0123456789abcdef42", name: "Sched B", scheduled_delete: { ...sched } })
  const sC = makeTorrent({ hash: "abcdef0123456789abcdef0123456789abcdef43", name: "Sched C", scheduled_delete: { seeding_time_seconds: 3 * 86400, delete_files: true } })
  const cancelBtn = () => screen.getByRole("button", { name: "Cancel scheduled delete" })

  it("hides Cancel scheduled delete while the Experimental feature is off", () => {
    renderDialog({ count: 1, previewTorrents: [sA] })
    expect(screen.queryByRole("button", { name: "Cancel scheduled delete" })).toBeNull()
  })

  it("opens ticked with saved values, Update schedule, replaced notice, and Cancel for one shared schedule", () => {
    const onCancel = vi.fn()
    const onOpenChange = vi.fn()
    renderDialog({ count: 2, previewTorrents: [sA, sB], onScheduleDelete: vi.fn(), onCancelScheduledDelete: onCancel, onOpenChange })

    expect(deleteLater().getAttribute("aria-checked")).toBe("true")
    expect([field("After seeding").value, field("or at ratio").value]).toEqual(["14", "2.5"])
    expect(screen.getByRole("button", { name: "Update schedule" })).not.toBeNull()
    expect(screen.queryByText(/already have a schedule/)).toBeNull()

    fireEvent.change(field("After seeding"), { target: { value: "21" } })
    expect(screen.getByText("2 torrents already have a schedule. Their schedules will be replaced.")).not.toBeNull()

    fireEvent.click(deleteLater())
    expect(screen.getByRole("button", { name: "Delete 2 torrents" })).not.toBeNull()
    fireEvent.click(cancelBtn())
    expect(onCancel).toHaveBeenCalledTimes(1)
    expect(onOpenChange).toHaveBeenCalledWith(false)
  })

  it.each([
    ["differing schedules", { count: 2, previewTorrents: [sA, sC] }, "Update schedule", "2 torrents already have a schedule. Their schedules will be replaced."],
    ["a mixed selection", { count: 2, previewTorrents: [sA, seeded] }, "Schedule delete", "1 torrent already has a schedule. Its schedule will be replaced."],
    ["Select all", { count: 10, isAllSelected: true, previewTorrents: [sA, seeded] }, "Schedule delete", "Any existing schedules in this selection will be replaced."],
  ])("opens unticked for %s and shows %s with the replaced notice", (_, props, button, notice) => {
    renderDialog({ ...props, onScheduleDelete: vi.fn(), onCancelScheduledDelete: vi.fn() })
    expect(deleteLater().getAttribute("aria-checked")).toBe("false")
    expect(cancelBtn()).not.toBeNull()
    fireEvent.click(deleteLater())
    expect(screen.getByRole("button", { name: button })).not.toBeNull()
    expect(screen.getByText(notice)).not.toBeNull()
  })
})
