/*
 * Copyright (c) 2026, s0up and the autobrr contributors.
 * SPDX-License-Identifier: GPL-2.0-or-later
 */

import { api } from "@/lib/api"
import { _resetClientSettingsForTests, markClientSettingsUnavailable } from "@/lib/client-settings"
import type { BulkActionCanRun, BulkActionId } from "@/lib/bulk-actions"
import type { ActionTarget } from "@/lib/torrent-selection"
import { HYBRID_ID, HYBRID_V1, HYBRID_V2, hybridTorrent, legacyTorrent } from "@/test/identifierTorrents"
import { makeTorrent } from "@/test/mockTorrent"
import { act, fireEvent, render, waitFor, within } from "@testing-library/react"
import { useState, type ComponentProps } from "react"
import { beforeEach, describe, expect, it, vi } from "vitest"
import { useTorrentEntryCommands } from "../useTorrentEntryCommands"
import { MobileTorrentActionsSheet } from "./MobileTorrentActionsSheet"
import { MOBILE_PINNED_ACTIONS_KEY } from "./mobile-actions-state"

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

describe("MobileTorrentActionsSheet runs each entry through its Command", () => {
  it("hands over a tap that could run, also when the answer changes while the sheet closes", async () => {
    let blocked = false
    const { dialog, picked, sheetShownAtPick } = renderSheet({
      canRunBulkAction: (id, target) => blocked ? { canRun: false, reason: "pending" } : canRunWith()(id, target),
    })

    fireEvent.click(dialog().getByRole("button", { name: "managementBar.reannounce" }))
    blocked = true
    await picked("torrent.reannounce")
    expect(sheetShownAtPick).toEqual([false])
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
  ] as const)("in the %s group, %s closes the sheet before picking %s", async (group, label, pick) => {
    const { dialog, picked, sheetShownAtPick } = renderSheet()
    const sheet = dialog()

    fireEvent.click(sheet.getByRole("button", { name: new RegExp(`(groups\\.|managementBar\\.)${group}`) }))
    fireEvent.click(sheet.getByRole("button", { name: label }))
    await picked(pick)
    expect(sheetShownAtPick).toEqual([false])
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

  it("copies each identifier from the sheet, and v1 from a stored Copy Hash pin", () => {
    localStorage.setItem(MOBILE_PINNED_ACTIONS_KEY, JSON.stringify(["copyHash"]))
    const { dialog, reopen } = renderSheet({ selectedTorrents: [hybridTorrent] })
    copyText.mockClear()

    fireEvent.click(dialog().getByRole("button", { name: "contextMenu.copyHash" }))
    expect(copyText).toHaveBeenLastCalledWith(HYBRID_V1)

    for (const [label, value] of [["contextMenu.copyInfohashV2", HYBRID_V2], ["contextMenu.copyQbittorrentId", HYBRID_ID]]) {
      reopen()
      fireEvent.click(dialog().getByRole("button", { name: /mobileCards\.actionsSheet\.groups\.edit/ }))
      fireEvent.click(dialog().getByRole("button", { name: label }))
      expect(copyText).toHaveBeenLastCalledWith(value)
    }
  })

  it("disables an identifier that no selected torrent has, also when it is pinned", () => {
    localStorage.setItem(MOBILE_PINNED_ACTIONS_KEY, JSON.stringify(["copyInfohashV2", "copyQbittorrentId"]))
    const { dialog } = renderSheet({ selectedTorrents: [legacyTorrent] })
    const disabled = (name: string) => dialog().getByRole<HTMLButtonElement>("button", { name }).disabled

    expect(disabled("contextMenu.copyInfohashV2")).toBe(true)
    expect(disabled("contextMenu.copyQbittorrentId")).toBe(false)
    fireEvent.click(dialog().getByRole("button", { name: /mobileCards\.actionsSheet\.groups\.edit/ }))
    expect(disabled("contextMenu.copyInfohashV2")).toBe(true)
    expect(disabled("contextMenu.copyHash")).toBe(false)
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
