/*
 * Copyright (c) 2026, s0up and the autobrr contributors.
 * SPDX-License-Identifier: GPL-2.0-or-later
 */

import { _resetClientSettingsForTests, markClientSettingsUnavailable, readClientSetting } from "@/lib/client-settings"
import { makeTorrent } from "@/test/mockTorrent"
import { fireEvent, render, within } from "@testing-library/react"
import type { ComponentProps } from "react"
import { beforeEach, describe, expect, it, vi } from "vitest"
import { MobileTorrentActionsSheet } from "./MobileTorrentActionsSheet"
import { MOBILE_PINNED_ACTIONS_KEY, PINNED_MOBILE_ACTIONS_SETTING } from "./mobile-actions-state"

const toastInfo = vi.hoisted(() => vi.fn())

vi.mock("sonner", () => ({
  toast: {
    info: toastInfo,
  },
}))

vi.mock("react-i18next", () => ({
  useTranslation: () => ({
    t: (key: string, options?: Record<string, unknown>) =>
      options ? `${key} ${JSON.stringify(options)}` : key,
  }),
}))

function renderSheet(overrides: Partial<ComponentProps<typeof MobileTorrentActionsSheet>> = {}) {
  const torrent = makeTorrent({ hash: "hash-1", name: "Alpha", auto_tmm: true, force_start: false, seq_dl: false, progress: 1 })
  const onOpenChange = vi.fn()
  const onPickBulkAction = vi.fn()
  const onFilterCrossSeeds = vi.fn()
  const onCrossSeedSearch = vi.fn()
  const onManualCrossSeed = vi.fn()

  const props: ComponentProps<typeof MobileTorrentActionsSheet> = {
    open: true,
    onOpenChange,
    isAllSelected: false,
    effectiveSelectionCount: 1,
    selectedTorrents: [torrent],
    singleSelectedTorrent: torrent,
    stateUnknownForSelection: false,
    offer: { transfer: true, share: true },
    canFilterCrossSeeds: true,
    isFilteringCrossSeeds: false,
    onFilterCrossSeeds,
    canCrossSeedSearch: true,
    isCrossSeedSearching: false,
    onCrossSeedSearch,
    onManualCrossSeed,
    supportsTorrentExport: true,
    isExporting: false,
    onPickBulkAction,
    ...overrides,
  }

  const view = render(<MobileTorrentActionsSheet {...props} />)
  return {
    ...view,
    props,
    dialog: () => within(view.getByRole("dialog")),
  }
}

beforeEach(() => {
  localStorage.clear()
  _resetClientSettingsForTests()
  markClientSettingsUnavailable()
  toastInfo.mockClear()
})

describe("MobileTorrentActionsSheet", () => {
  it("shows 5 groups, default thumb-zone pins, and Delete on the root view", () => {
    const { dialog, props } = renderSheet()
    const sheet = dialog()

    expect(sheet.getByRole("button", { name: /mobileCards\.actionsSheet\.groups\.control/ })).toBeTruthy()
    expect(sheet.getByRole("button", { name: /managementBar\.queuePriority/ })).toBeTruthy()
    expect(sheet.getByRole("button", { name: /common:nav\.crossSeed/ })).toBeTruthy()
    expect(sheet.getByRole("button", { name: /mobileCards\.actionsSheet\.groups\.limits/ })).toBeTruthy()
    expect(sheet.getByRole("button", { name: /mobileCards\.actionsSheet\.groups\.transfer/ })).toBeTruthy()

    expect(sheet.queryByRole("button", { name: "managementBar.topPriority" })).toBeNull()

    fireEvent.click(sheet.getByRole("button", { name: "managementBar.forceRecheck" }))
    expect(props.onPickBulkAction).toHaveBeenCalledWith({ action: "recheck" })

    fireEvent.click(sheet.getByRole("button", { name: "managementBar.delete" }))
    expect(props.onPickBulkAction).toHaveBeenCalledWith({ action: "delete" })
  })

  it("shows no close button, puts Back before the group title, and returns to the group list on Back", () => {
    const { dialog, getByRole } = renderSheet()
    const sheet = dialog()
    expect(sheet.queryByRole("button", { name: /close/i })).toBeNull()

    fireEvent.click(sheet.getByRole("button", { name: /mobileCards\.actionsSheet\.groups\.limits/ }))
    const back = sheet.getByRole("button", { name: "mobileCards.actionsSheet.back" })
    const title = getByRole("heading", { name: "mobileCards.actionsSheet.groups.limits" })
    expect(back.compareDocumentPosition(title) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy()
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

  it("handles mixed flags both inside Control & Flags and from a pinned tile", () => {
    localStorage.setItem(MOBILE_PINNED_ACTIONS_KEY, JSON.stringify(["autoTmm"]))
    const first = makeTorrent({ hash: "h1", auto_tmm: true, force_start: true, seq_dl: false })
    const second = makeTorrent({ hash: "h2", auto_tmm: false, force_start: false, seq_dl: false })

    const { dialog, props } = renderSheet({
      effectiveSelectionCount: 2,
      selectedTorrents: [first, second],
      singleSelectedTorrent: first,
    })
    const sheet = dialog()

    expect(sheet.getByText(/mobileCards\.actionsSheet\.summaries\.flagsMixed.*"count":2/)).toBeTruthy()

    fireEvent.click(sheet.getByRole("button", { name: "mobileCards.actionsSheet.flags.autoTmm" }))
    expect(sheet.getByText(/mobileCards\.actionsSheet\.flags\.flagMixedPrompt/)).toBeTruthy()

    fireEvent.click(sheet.getByRole("button", { name: /mobileCards\.actionsSheet\.flags\.flagMixedPrompt.*mobileCards\.actionsSheet\.flags\.disableAll/ }))
    expect(props.onPickBulkAction).toHaveBeenCalledWith({ action: "toggleAutoTMM", enable: false })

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
    expect(props.onPickBulkAction).toHaveBeenCalledWith({ action: "forceStart", enable: true })

    fireEvent.click(sheet.getByRole("button", { name: /mobileCards\.actionsSheet\.groups\.control/ }))
    fireEvent.click(sheet.getByRole("button", { name: "mobileCards.actionsSheet.flags.autoTmm mobileCards.actionsSheet.flags.off" }))
    expect(props.onPickBulkAction).toHaveBeenLastCalledWith({ action: "toggleAutoTMM", enable: false })
  })

  it("keeps unavailable pins reachable in Edit mode so users can replace them", () => {
    localStorage.setItem(MOBILE_PINNED_ACTIONS_KEY, JSON.stringify(["transfer", "share", "filterCrossSeeds"]))

    const { dialog } = renderSheet({
      offer: { transfer: false, share: false },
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
      offer: { transfer: false, share: false },
      supportsTorrentExport: false,
      canFilterCrossSeeds: false,
      canCrossSeedSearch: false,
      onCrossSeedSearch: undefined,
      onManualCrossSeed: undefined,
    })
    const sheet = dialog()

    expect(sheet.queryByRole("button", { name: /mobileCards\.actionsSheet\.groups\.transfer/ })).toBeNull()
    expect(sheet.queryByRole("button", { name: /common:nav\.crossSeed/ })).toBeNull()

    const editBtn = sheet.getByRole("button", { name: "mobileCards.actionsSheet.pinned.edit" })
    expect(editBtn.hasAttribute("disabled")).toBe(true)
  })
})
