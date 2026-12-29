/*
 * Copyright (c) 2026, s0up and the autobrr contributors.
 * SPDX-License-Identifier: GPL-2.0-or-later
 */

import { describe, expect, it } from "vitest"
import {
  DEFAULT_PINNED_MOBILE_ACTIONS,
  INITIAL_MOBILE_ACTIONS_SHEET_STATE,
  MAX_PINNED_MOBILE_ACTIONS,
  mobileActionsSheetReducer,
  parsePinnedMobileActions,
  togglePinnedMobileAction
} from "./mobile-actions-state"

describe("parsePinnedMobileActions", () => {
  it("parses valid action ids and preserves order", () => {
    expect(parsePinnedMobileActions(JSON.stringify(["transfer", "recheck"]))).toEqual([
      "transfer",
      "recheck",
    ])
  })

  it.each([
    ["recheck", "reannounce", "forceStart"],
    ["sequentialDownload", "autoTmm", "topPriority"],
    ["increasePriority", "decreasePriority", "bottomPriority"],
    ["filterCrossSeeds", "searchCrossSeeds", "manualCrossSeed"],
    ["setShareLimit", "setSpeedLimits", "setLocation"],
    ["transfer", "share", "export"],
    ["renameTorrent", "setComment", "copyName"],
    ["copyHash", "copyFullPath", "copyMagnetLink"],
    ["copyInfohashV2", "copyQbittorrentId", "copyHash"],
  ])("reads the stored pins %s, %s, %s back unchanged", (...pins) => {
    expect(parsePinnedMobileActions(JSON.stringify(pins))).toEqual(pins)
  })

  it("keeps an explicit empty array so unpinning everything sticks", () => {
    expect(parsePinnedMobileActions("[]")).toEqual([])
  })

  it("deduplicates, drops unknown ids, and caps at max pins", () => {
    expect(
      parsePinnedMobileActions(
        JSON.stringify(["recheck", "bogus", "recheck", "transfer", "setLocation", "export"])
      )
    ).toEqual(["recheck", "transfer", "setLocation"])
  })

  it("throws on non-array JSON so client settings fall back to defaults", () => {
    expect(() => parsePinnedMobileActions("{}")).toThrow()
    expect(() => parsePinnedMobileActions("\"recheck\"")).toThrow()
    expect(() => parsePinnedMobileActions("not-json")).toThrow()
  })
})

describe("togglePinnedMobileAction", () => {
  it("pins up to the cap and refuses a fourth pin", () => {
    const first = togglePinnedMobileAction(DEFAULT_PINNED_MOBILE_ACTIONS, "transfer")
    expect(first).toEqual({
      next: ["recheck", "reannounce", "transfer"],
      changed: "pinned",
    })
    expect(first.next.length).toBe(MAX_PINNED_MOBILE_ACTIONS)

    const full = togglePinnedMobileAction(first.next, "setLocation")
    expect(full).toEqual({
      next: first.next,
      changed: "full",
    })
  })

  it("unpins an already pinned action", () => {
    expect(togglePinnedMobileAction(["recheck", "reannounce"], "recheck")).toEqual({
      next: ["reannounce"],
      changed: "unpinned",
    })
  })
})

describe("mobileActionsSheetReducer", () => {
  it("opens a group and returns to root on back or reset", () => {
    const inGroup = mobileActionsSheetReducer(INITIAL_MOBILE_ACTIONS_SHEET_STATE, {
      type: "openGroup",
      group: "crossseed",
    })
    expect(inGroup).toEqual({ view: "group", group: "crossseed" })

    expect(mobileActionsSheetReducer(inGroup, { type: "back" })).toEqual(
      INITIAL_MOBILE_ACTIONS_SHEET_STATE
    )
    expect(mobileActionsSheetReducer(inGroup, { type: "reset" })).toEqual(
      INITIAL_MOBILE_ACTIONS_SHEET_STATE
    )
  })

  it("keeps root-only edit and mixed-flag states exclusive and ignores them in a group", () => {
    const mixedOpen = mobileActionsSheetReducer(INITIAL_MOBILE_ACTIONS_SHEET_STATE, {
      type: "toggleMixedPin",
      flag: "autoTmm",
    })
    expect(mixedOpen).toEqual({ view: "root", editingPins: false, activeMixedPin: "autoTmm" })

    const mixedClosed = mobileActionsSheetReducer(mixedOpen, {
      type: "toggleMixedPin",
      flag: "autoTmm",
    })
    expect(mixedClosed).toEqual({ view: "root", editingPins: false, activeMixedPin: null })

    const editing = mobileActionsSheetReducer(mixedOpen, { type: "toggleEditPins" })
    expect(editing).toEqual({ view: "root", editingPins: true, activeMixedPin: null })

    const stopped = mobileActionsSheetReducer(editing, { type: "stopEditingPins" })
    expect(stopped).toEqual({ view: "root", editingPins: false, activeMixedPin: null })

    const inGroup = mobileActionsSheetReducer(editing, { type: "openGroup", group: "queue" })
    expect(mobileActionsSheetReducer(inGroup, { type: "toggleEditPins" })).toEqual(inGroup)
    expect(mobileActionsSheetReducer(inGroup, { type: "toggleMixedPin", flag: "forceStart" })).toEqual(inGroup)
  })
})
