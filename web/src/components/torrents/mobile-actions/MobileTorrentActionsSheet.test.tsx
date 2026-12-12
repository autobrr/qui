/*
 * Copyright (c) 2026, s0up and the autobrr contributors.
 * SPDX-License-Identifier: GPL-2.0-or-later
 */

import { api } from "@/lib/api"
import { _resetClientSettingsForTests, markClientSettingsUnavailable, readClientSetting } from "@/lib/client-settings"
import type { BulkActionCanRun, BulkActionId } from "@/lib/bulk-actions"
import type { ActionTarget } from "@/lib/torrent-selection"
import { makeTorrent } from "@/test/mockTorrent"
import { stubPhone } from "@/test/stubPhone"
import { act, fireEvent, render, waitFor, within } from "@testing-library/react"
import { useState, type ComponentProps } from "react"
import { beforeEach, describe, expect, it, vi } from "vitest"
import { useTorrentEntryCommands } from "../useTorrentEntryCommands"
import { MobileTorrentActionsSheet } from "./MobileTorrentActionsSheet"
import { MOBILE_PINNED_ACTIONS_KEY, PINNED_MOBILE_ACTIONS_SETTING } from "./mobile-actions-state"

const ALPHA_HASH = "abcdef0123456789abcdef0123456789abcdef01"
const toastInfo = vi.hoisted(() => vi.fn())
const toastSuccess = vi.hoisted(() => vi.fn())
const copyText = vi.hoisted(() => vi.fn(async () => {}))

vi.mock("sonner", () => ({
  toast: {
    info: toastInfo,
    success: toastSuccess,
    error: vi.fn(),
    loading: vi.fn(),
  },
}))

vi.mock("@/lib/utils", async (importOriginal) => ({
  ...await importOriginal<typeof import("@/lib/utils")>(),
  copyTextToClipboard: copyText,
}))

vi.mock("react-i18next", () => ({
  useTranslation: () => ({
    t: (key: string, options?: Record<string, unknown>) =>
      options ? `${key} ${JSON.stringify(options)}` : key,
  }),
}))

type SheetProps = ComponentProps<typeof MobileTorrentActionsSheet>

function canRunWith(notOffered: readonly BulkActionId[] = []): BulkActionCanRun {
  return (id, target) => {
    if (notOffered.includes(id)) return { canRun: false, reason: "not-offered" }
    if (id === "torrent.rename" && target.count !== 1) return { canRun: false, reason: "single-only" }
    return { canRun: true }
  }
}

function renderSheet({
  canFilterCrossSeeds = true, canCrossSeedSearch = true, canManualCrossSeed = true, ...overrides
}: Partial<SheetProps> & { canFilterCrossSeeds?: boolean; canCrossSeedSearch?: boolean; canManualCrossSeed?: boolean } = {}) {
  const torrent = makeTorrent({ hash: ALPHA_HASH, name: "Alpha", auto_tmm: true, force_start: false, seq_dl: false, progress: 1 })
  const sheetShownAtPick: boolean[] = []
  const onOpenChange = vi.fn()
  const onPickBulkAction = vi.fn(() => {
    sheetShownAtPick.push(document.querySelector("[role=dialog]") !== null)
  })
  const onFilterChange = vi.fn()
  const onCrossSeedSearch = vi.fn()
  const onManualCrossSeed = vi.fn()
  const selectedTorrents = overrides.selectedTorrents ?? [torrent]
  const effectiveSelectionCount = overrides.effectiveSelectionCount ?? selectedTorrents.length
  const actionTarget: ActionTarget = overrides.actionTarget ?? {
    kind: "ticks",
    hashes: selectedTorrents.map(t => t.hash),
    count: effectiveSelectionCount,
    previewTorrents: selectedTorrents,
  }

  const props: Omit<SheetProps, "entries"> = {
    open: true,
    onOpenChange,
    actionTarget,
    canRunBulkAction: canRunWith(),
    isAllSelected: false,
    effectiveSelectionCount,
    selectedTorrents,
    stateUnknownForSelection: false,
    onPickBulkAction,
    ...overrides,
  }

  let setOpen: (open: boolean) => void = () => {}
  function Harness() {
    const commandsFor = useTorrentEntryCommands({
      instanceId: 1, actionTarget,
      listFacts: { isSwitching: false, isCrossInstance: false, sortField: "name", sortOrder: "asc" },
      onFilterChange: canFilterCrossSeeds ? onFilterChange : undefined,
      canCrossSeedSearch,
      onCrossSeedSearch,
      onManualCrossSeed: canManualCrossSeed ? onManualCrossSeed : undefined,
    })
    const [open, setShown] = useState(true)
    setOpen = setShown
    return (
      <MobileTorrentActionsSheet
        {...props}
        entries={commandsFor()}
        open={open}
        onOpenChange={(next) => {
          onOpenChange(next)
          setShown(next)
        }}
      />
    )
  }

  const view = render(<Harness />)
  return {
    ...view,
    props,
    onCrossSeedSearch,
    onManualCrossSeed,
    onFilterChange,
    sheetShownAtPick,
    dialog: () => within(view.getByRole("dialog")),
    reopen: () => act(() => setOpen(true)),
    picked: async (pick: Parameters<SheetProps["onPickBulkAction"]>[0]) => {
      await waitFor(() => expect(onPickBulkAction).toHaveBeenLastCalledWith(pick))
    },
  }
}

beforeEach(() => {
  localStorage.clear()
  _resetClientSettingsForTests()
  markClientSettingsUnavailable()
  toastInfo.mockClear()
})

describe("MobileTorrentActionsSheet", () => {
  it("shows 6 groups, default thumb-zone pins, and Delete on the root view", async () => {
    const { dialog, picked, reopen } = renderSheet()
    const sheet = dialog()

    expect(sheet.getByRole("button", { name: /mobileCards\.actionsSheet\.groups\.control/ })).toBeTruthy()
    expect(sheet.getByRole("button", { name: /managementBar\.queuePriority/ })).toBeTruthy()
    expect(sheet.getByRole("button", { name: /common:nav\.crossSeed/ })).toBeTruthy()
    expect(sheet.getByRole("button", { name: /mobileCards\.actionsSheet\.groups\.limits/ })).toBeTruthy()
    expect(sheet.getByRole("button", { name: /mobileCards\.actionsSheet\.groups\.transfer/ })).toBeTruthy()
    expect(sheet.getByRole("button", { name: /mobileCards\.actionsSheet\.groups\.edit/ })).toBeTruthy()

    expect(sheet.queryByRole("button", { name: "managementBar.topPriority" })).toBeNull()

    fireEvent.click(sheet.getByRole("button", { name: "managementBar.forceRecheck" }))
    await picked("torrent.recheck")

    reopen()
    fireEvent.click(dialog().getByRole("button", { name: "managementBar.delete" }))
    await picked("torrent.delete")
  })

  it.each(["upright", "tablet"] as const)("on a %s screen, closes before it hands a pick to the next panel", async (screenKind) => {
    stubPhone(screenKind)
    const { dialog, props, picked, sheetShownAtPick } = renderSheet()

    fireEvent.click(dialog().getByRole("button", { name: "managementBar.delete" }))

    expect(props.onOpenChange).toHaveBeenCalledWith(false)
    await picked("torrent.delete")
    expect(sheetShownAtPick).toEqual([false])
  })

  it("hands a pick over only once, and a plain close picks nothing", async () => {
    const { dialog, props, picked, reopen } = renderSheet()

    fireEvent.click(dialog().getByRole("button", { name: "managementBar.reannounce" }))
    await picked("torrent.reannounce")

    reopen()
    fireEvent.click(dialog().getByRole("button", { name: "actions.close" }))
    await waitFor(() => expect(document.querySelector("[role=dialog]")).toBeNull())
    await act(async () => {
      await new Promise(resolve => setTimeout(resolve, 0))
    })
    expect(props.onPickBulkAction).toHaveBeenCalledTimes(1)
  })

  it("hands over a tap that could run, also when the answer changes while the sheet closes", async () => {
    let blocked = false
    const { dialog, picked } = renderSheet({
      canRunBulkAction: (id, target) => blocked ? { canRun: false, reason: "pending" } : canRunWith()(id, target),
    })

    fireEvent.click(dialog().getByRole("button", { name: "managementBar.reannounce" }))
    blocked = true
    await picked("torrent.reannounce")
  })

  it("keeps Rename, Comment, and the Copy actions in the closed Edit & copy group", async () => {
    const { dialog, picked } = renderSheet()
    const sheet = dialog()
    expect(sheet.queryByRole("button", { name: "renameSubmenu.renameTorrent" })).toBeNull()
    expect(sheet.queryByRole("button", { name: "contextMenu.copyName" })).toBeNull()

    fireEvent.click(sheet.getByRole("button", { name: /mobileCards\.actionsSheet\.groups\.edit/ }))
    expect(sheet.getByRole("button", { name: "contextMenu.setComment" })).toBeTruthy()
    expect(sheet.getByRole("button", { name: "contextMenu.copyHash" })).toBeTruthy()
    expect(sheet.getByRole("button", { name: "contextMenu.copyFullPath" })).toBeTruthy()
    expect(sheet.getByRole("button", { name: "contextMenu.copyMagnetLink" })).toBeTruthy()

    fireEvent.click(sheet.getByRole("button", { name: "renameSubmenu.renameTorrent" }))
    await picked("torrent.rename")
  })

  it("copies the names of the picked torrents and closes the sheet", async () => {
    const { dialog, props } = renderSheet()
    const sheet = dialog()

    fireEvent.click(sheet.getByRole("button", { name: /mobileCards\.actionsSheet\.groups\.edit/ }))
    fireEvent.click(sheet.getByRole("button", { name: "contextMenu.copyName" }))

    expect(props.onOpenChange).toHaveBeenCalledWith(false)
    expect(copyText).toHaveBeenCalledWith("Alpha")
    await vi.waitFor(() => expect(toastSuccess).toHaveBeenCalledTimes(1))
  })

  it.each([
    ["control", "managementBar.forceRecheck", "torrent.recheck"],
    ["control", "managementBar.reannounce", "torrent.reannounce"],
    ["control", "contextMenu.forceStartmobileCards.actionsSheet.flags.off", "torrent.force-start-on"],
    ["control", "mobileCards.actionsSheet.flags.sequentialDownloadmobileCards.actionsSheet.flags.off", "torrent.sequential-download-on"],
    ["control", "mobileCards.actionsSheet.flags.autoTmmmobileCards.actionsSheet.flags.on", "torrent.auto-tmm-off"],
    ["queuePriority", "managementBar.topPriority", "torrent.top-priority"],
    ["queuePriority", "managementBar.increasePriority", "torrent.increase-priority"],
    ["queuePriority", "managementBar.decreasePriority", "torrent.decrease-priority"],
    ["queuePriority", "managementBar.bottomPriority", "torrent.bottom-priority"],
    ["limits", "contextMenu.setShareLimits", "torrent.set-share-limits"],
    ["limits", "contextMenu.setSpeedLimits", "torrent.set-speed-limits"],
    ["limits", "managementBar.setLocation", "torrent.set-location"],
    ["transfer", "contextMenu.transferToInstance", "torrent.transfer"],
    ["transfer", "contextMenu.shareWithSomeone", "torrent.share"],
    ["transfer", "contextMenu.exportTorrent", "torrent.export"],
    ["edit", "contextMenu.setComment", "torrent.set-comment"],
  ] as const)("in the %s group, %s picks %s", async (group, label, pick) => {
    const { dialog, picked } = renderSheet()
    const sheet = dialog()

    fireEvent.click(sheet.getByRole("button", { name: new RegExp(`(groups\\.|managementBar\\.)${group}`) }))
    fireEvent.click(sheet.getByRole("button", { name: label }))
    await picked(pick)
  })

  it("runs the Cross-Seed tools on the ticked torrent and picks nothing", async () => {
    const matchHash = "abcdef0123456789abcdef0123456789abcdef02"
    const lookup = vi.spyOn(api, "getLocalCrossSeedMatches").mockResolvedValue([{
      instanceId: 1, instanceName: "Main", hash: matchHash, name: "Alpha.Copy", size: 1, progress: 1,
      savePath: "/downloads", contentPath: "/downloads/Alpha.Copy", category: "", tags: "", state: "uploading",
      tracker: "tracker.example.invalid", matchType: "content_path",
    }])
    const { dialog, props, reopen, onCrossSeedSearch, onManualCrossSeed, onFilterChange } = renderSheet()
    const openCrossSeed = () => fireEvent.click(dialog().getByRole("button", { name: /common:nav\.crossSeed/ }))

    openCrossSeed()
    fireEvent.click(dialog().getByRole("button", { name: "contextMenu.searchCrossSeeds" }))
    await waitFor(() => expect(onCrossSeedSearch).toHaveBeenCalledWith(expect.objectContaining({ hash: ALPHA_HASH })))

    reopen()
    openCrossSeed()
    fireEvent.click(dialog().getByRole("button", { name: "contextMenu.manualCrossSeed" }))
    await waitFor(() => expect(onManualCrossSeed).toHaveBeenCalledWith(expect.objectContaining({ hash: ALPHA_HASH })))

    reopen()
    openCrossSeed()
    fireEvent.click(dialog().getByRole("button", { name: "contextMenu.filterCrossSeeds" }))
    await waitFor(() => expect(onFilterChange).toHaveBeenCalledWith(expect.objectContaining({
      expr: `Hash == "${matchHash}" || Hash == "${ALPHA_HASH}"`,
    })))
    expect(lookup).toHaveBeenCalledWith(1, ALPHA_HASH)

    expect(props.onPickBulkAction).not.toHaveBeenCalled()
    lookup.mockRestore()
  })

  it("copies the hash in the tap itself, while the sheet still closes", () => {
    const { dialog, props } = renderSheet()
    const sheet = dialog()
    copyText.mockClear()

    fireEvent.click(sheet.getByRole("button", { name: /mobileCards\.actionsSheet\.groups\.edit/ }))
    fireEvent.click(sheet.getByRole("button", { name: "contextMenu.copyHash" }))

    expect(copyText).toHaveBeenCalledWith(ALPHA_HASH)
    expect(props.onOpenChange).toHaveBeenCalledWith(false)
    expect(props.onPickBulkAction).not.toHaveBeenCalled()
  })

  it("offers Rename for one torrent only and says why", () => {
    const first = makeTorrent({ hash: "hash-1", name: "Alpha", progress: 1 })
    const second = makeTorrent({ hash: "hash-2", name: "Beta", progress: 1 })
    const { dialog, props } = renderSheet({ effectiveSelectionCount: 2, selectedTorrents: [first, second] })
    const sheet = dialog()

    fireEvent.click(sheet.getByRole("button", { name: /mobileCards\.actionsSheet\.groups\.edit/ }))
    const rename = sheet.getByRole("button", { name: /^renameSubmenu\.renameTorrent/ })
    expect(rename.hasAttribute("disabled")).toBe(true)
    expect(rename.textContent).toContain("mobileCards.actionsSheet.summaries.singleTorrentOnly")
    fireEvent.click(rename)
    expect(props.onPickBulkAction).not.toHaveBeenCalled()
  })

  it("hides Rename and Comment when the instance cannot do them", () => {
    const { dialog } = renderSheet({ canRunBulkAction: canRunWith(["torrent.rename", "torrent.set-comment"]) })
    const sheet = dialog()

    fireEvent.click(sheet.getByRole("button", { name: /mobileCards\.actionsSheet\.groups\.edit/ }))
    expect(sheet.queryByRole("button", { name: "renameSubmenu.renameTorrent" })).toBeNull()
    expect(sheet.queryByRole("button", { name: "contextMenu.setComment" })).toBeNull()
    expect(sheet.getByRole("button", { name: "contextMenu.copyName" })).toBeTruthy()
  })

  it.each([
    ["upright", "drawer"],
    ["tablet", "dialog"],
  ] as const)("on a %s screen, opens as a %s with a close button", (screenKind, shape) => {
    stubPhone(screenKind)
    const { dialog } = renderSheet()

    expect(document.querySelector("[data-vaul-drawer]") !== null).toBe(shape === "drawer")
    expect(document.querySelector("[data-slot=\"dialog-content\"]") !== null).toBe(shape === "dialog")
    expect(dialog().getByRole("button", { name: "actions.close" })).toBeTruthy()
  })

  it("swipes closed and shows a close button, and Back in a group returns to the group list", () => {
    stubPhone("upright")
    const { dialog } = renderSheet()
    const sheet = dialog()
    expect(document.querySelector("[data-vaul-drawer]")).not.toBeNull()
    expect(sheet.getByRole("button", { name: "actions.close" })).toBeTruthy()

    fireEvent.click(sheet.getByRole("button", { name: /mobileCards\.actionsSheet\.groups\.limits/ }))
    const back = sheet.getByRole("button", { name: "mobileCards.actionsSheet.back" })
    expect(sheet.queryByRole("button", { name: "managementBar.delete" })).toBeNull()

    fireEvent.click(back)
    expect(sheet.queryByRole("button", { name: "mobileCards.actionsSheet.back" })).toBeNull()
    expect(sheet.getByRole("button", { name: /mobileCards\.actionsSheet\.groups\.limits/ })).toBeTruthy()
    expect(sheet.getByRole("button", { name: "managementBar.delete" })).toBeTruthy()
  })

  it("drills into a group, pins up to 3 actions, and enforces the cap", () => {
    const { dialog } = renderSheet()
    const sheet = dialog()

    fireEvent.click(sheet.getByRole("button", { name: /mobileCards\.actionsSheet\.groups\.transfer/ }))
    expect(sheet.getByRole("button", { name: "contextMenu.transferToInstance" })).toBeTruthy()

    fireEvent.click(sheet.getByRole("button", { name: /mobileCards\.actionsSheet\.pinned\.pinAction.*contextMenu\.transferToInstance/ }))
    expect(readClientSetting(MOBILE_PINNED_ACTIONS_KEY, PINNED_MOBILE_ACTIONS_SETTING)).toEqual([
      "recheck",
      "reannounce",
      "transfer",
    ])

    fireEvent.click(sheet.getByRole("button", { name: /mobileCards\.actionsSheet\.pinned\.pinAction.*contextMenu\.shareWithSomeone/ }))
    expect(toastInfo).toHaveBeenCalledTimes(1)
    expect(readClientSetting(MOBILE_PINNED_ACTIONS_KEY, PINNED_MOBILE_ACTIONS_SETTING)).toEqual([
      "recheck",
      "reannounce",
      "transfer",
    ])

    fireEvent.click(sheet.getByRole("button", { name: "mobileCards.actionsSheet.back" }))
    expect(sheet.getByRole("button", { name: "contextMenu.transferToInstance" })).toBeTruthy()
  })

  it("removes pins via Edit mode and collapses the pinned tray at zero pins", () => {
    const { dialog } = renderSheet()
    const sheet = dialog()

    fireEvent.click(sheet.getByRole("button", { name: "mobileCards.actionsSheet.pinned.edit" }))
    fireEvent.click(sheet.getByRole("button", { name: /mobileCards\.actionsSheet\.pinned\.unpinAction.*managementBar\.forceRecheck/ }))
    fireEvent.click(sheet.getByRole("button", { name: /mobileCards\.actionsSheet\.pinned\.unpinAction.*managementBar\.reannounce/ }))

    expect(readClientSetting(MOBILE_PINNED_ACTIONS_KEY, PINNED_MOBILE_ACTIONS_SETTING)).toEqual([])
    expect(sheet.queryByText(/mobileCards\.actionsSheet\.pinned\.title/)).toBeNull()
  })

  it("handles mixed flags both inside Control & Flags and from a pinned tile", async () => {
    localStorage.setItem(MOBILE_PINNED_ACTIONS_KEY, JSON.stringify(["autoTmm"]))
    const first = makeTorrent({ hash: "h1", auto_tmm: true, force_start: true, seq_dl: false })
    const second = makeTorrent({ hash: "h2", auto_tmm: false, force_start: false, seq_dl: false })

    const { dialog, picked, reopen } = renderSheet({
      effectiveSelectionCount: 2,
      selectedTorrents: [first, second],
    })
    let sheet = dialog()

    expect(sheet.getByText(/mobileCards\.actionsSheet\.summaries\.flagsMixed.*"count":2/)).toBeTruthy()

    fireEvent.click(sheet.getByRole("button", { name: "mobileCards.actionsSheet.flags.autoTmm" }))
    expect(sheet.getByText(/mobileCards\.actionsSheet\.flags\.flagMixedPrompt/)).toBeTruthy()

    fireEvent.click(sheet.getByRole("button", { name: /mobileCards\.actionsSheet\.flags\.flagMixedPrompt.*mobileCards\.actionsSheet\.flags\.disableAll/ }))
    await picked("torrent.auto-tmm-off")

    reopen()
    sheet = dialog()
    fireEvent.click(sheet.getByRole("button", { name: /mobileCards\.actionsSheet\.groups\.control/ }))
    const forceStartGroup = sheet.getByRole("group", { name: "contextMenu.forceStart" })
    const autoTmmGroup = sheet.getByRole("group", { name: "mobileCards.actionsSheet.flags.autoTmm" })
    expect(forceStartGroup).toBeTruthy()
    expect(autoTmmGroup).toBeTruthy()

    const forceStartOn = sheet.getByRole("button", { name: "contextMenu.forceStart mobileCards.actionsSheet.flags.on" })
    const forceStartOff = sheet.getByRole("button", { name: "contextMenu.forceStart mobileCards.actionsSheet.flags.off" })
    const autoTmmOn = sheet.getByRole("button", { name: "mobileCards.actionsSheet.flags.autoTmm mobileCards.actionsSheet.flags.on" })
    const autoTmmOff = sheet.getByRole("button", { name: "mobileCards.actionsSheet.flags.autoTmm mobileCards.actionsSheet.flags.off" })
    expect(forceStartOff).toBeTruthy()
    expect(autoTmmOn).toBeTruthy()
    expect(autoTmmOff).toBeTruthy()

    fireEvent.click(forceStartOn)
    await picked("torrent.force-start-on")

    reopen()
    sheet = dialog()
    fireEvent.click(sheet.getByRole("button", { name: /mobileCards\.actionsSheet\.groups\.control/ }))
    fireEvent.click(sheet.getByRole("button", { name: "mobileCards.actionsSheet.flags.autoTmm mobileCards.actionsSheet.flags.off" }))
    await picked("torrent.auto-tmm-off")
  })

  it("keeps unavailable pins reachable in Edit mode so users can replace them", () => {
    localStorage.setItem(MOBILE_PINNED_ACTIONS_KEY, JSON.stringify(["transfer", "share", "filterCrossSeeds"]))

    const { dialog } = renderSheet({
      canRunBulkAction: canRunWith(["torrent.transfer", "torrent.share"]),
      canFilterCrossSeeds: false,
    })
    const sheet = dialog()

    expect(sheet.getByText(/mobileCards\.actionsSheet\.pinned\.title.*"count":3.*"max":3/)).toBeTruthy()
    expect(sheet.queryByRole("button", { name: "contextMenu.transferToInstance" })).toBeNull()

    fireEvent.click(sheet.getByRole("button", { name: "mobileCards.actionsSheet.pinned.edit" }))
    fireEvent.click(sheet.getByRole("button", { name: /mobileCards\.actionsSheet\.pinned\.unpinAction.*contextMenu\.transferToInstance/ }))
    expect(readClientSetting(MOBILE_PINNED_ACTIONS_KEY, PINNED_MOBILE_ACTIONS_SETTING)).toEqual([
      "share",
      "filterCrossSeeds",
    ])

    fireEvent.click(sheet.getByRole("button", { name: "mobileCards.actionsSheet.pinned.done" }))
    fireEvent.click(sheet.getByRole("button", { name: /mobileCards\.actionsSheet\.groups\.control/ }))
    fireEvent.click(sheet.getByRole("button", { name: /mobileCards\.actionsSheet\.pinned\.pinAction.*managementBar\.forceRecheck/ }))
    expect(toastInfo).not.toHaveBeenCalled()
    expect(readClientSetting(MOBILE_PINNED_ACTIONS_KEY, PINNED_MOBILE_ACTIONS_SETTING)).toEqual([
      "share",
      "filterCrossSeeds",
      "recheck",
    ])

    fireEvent.click(sheet.getByRole("button", { name: "mobileCards.actionsSheet.back" }))
    expect(sheet.getByText(/mobileCards\.actionsSheet\.pinned\.title.*"count":3.*"max":3/)).toBeTruthy()
    expect(sheet.getByRole("button", { name: "managementBar.forceRecheck" })).toBeTruthy()
    expect(sheet.queryByRole("button", { name: "contextMenu.shareWithSomeone" })).toBeNull()

    fireEvent.click(sheet.getByRole("button", { name: "mobileCards.actionsSheet.pinned.edit" }))
    expect(sheet.getByRole("button", { name: /mobileCards\.actionsSheet\.pinned\.unpinAction.*contextMenu\.shareWithSomeone/ })).toBeTruthy()
    expect(sheet.getByRole("button", { name: /mobileCards\.actionsSheet\.pinned\.unpinAction.*contextMenu\.filterCrossSeeds/ })).toBeTruthy()
    expect(sheet.getByRole("button", { name: /mobileCards\.actionsSheet\.pinned\.unpinAction.*managementBar\.forceRecheck/ })).toBeTruthy()
  })

  it("omits groups with zero offered actions and disables pin controls until client settings settle", () => {
    _resetClientSettingsForTests()

    const { dialog } = renderSheet({
      canRunBulkAction: canRunWith(["torrent.transfer", "torrent.share", "torrent.export"]),
      canFilterCrossSeeds: false,
      canCrossSeedSearch: false,
      canManualCrossSeed: false,
    })
    const sheet = dialog()

    expect(sheet.queryByRole("button", { name: /mobileCards\.actionsSheet\.groups\.transfer/ })).toBeNull()
    expect(sheet.queryByRole("button", { name: /common:nav\.crossSeed/ })).toBeNull()

    const editBtn = sheet.getByRole("button", { name: "mobileCards.actionsSheet.pinned.edit" })
    expect(editBtn.hasAttribute("disabled")).toBe(true)
  })

  it("loads stored MobileActionId pins and dispatches their BulkActionIds", async () => {
    localStorage.setItem(MOBILE_PINNED_ACTIONS_KEY, JSON.stringify(["recheck", "forceStart", "setLocation"]))

    const { dialog, picked, reopen } = renderSheet()
    const sheet = dialog()

    expect(sheet.getByRole("button", { name: "managementBar.forceRecheck" })).toBeTruthy()
    expect(sheet.getByRole("button", { name: "contextMenu.forceStart" })).toBeTruthy()
    expect(sheet.getByRole("button", { name: "managementBar.setLocation" })).toBeTruthy()

    fireEvent.click(sheet.getByRole("button", { name: "contextMenu.forceStart" }))
    await picked("torrent.force-start-on")

    reopen()
    fireEvent.click(dialog().getByRole("button", { name: "managementBar.setLocation" }))
    await picked("torrent.set-location")
  })
})
