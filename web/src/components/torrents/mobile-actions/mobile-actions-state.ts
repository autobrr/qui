/*
 * Copyright (c) 2026, s0up and the autobrr contributors.
 * SPDX-License-Identifier: GPL-2.0-or-later
 */

export const MOBILE_PINNED_ACTIONS_KEY = "qui-mobile-pinned-actions"
export const MAX_PINNED_MOBILE_ACTIONS = 3

export type MobileActionGroupId = "control" | "queue" | "crossseed" | "limits" | "transfer" | "edit"

export type MobileFlagActionId = "forceStart" | "sequentialDownload" | "autoTmm"

export type MobileActionId =
  | "recheck"
  | "reannounce"
  | MobileFlagActionId
  | "topPriority"
  | "increasePriority"
  | "decreasePriority"
  | "bottomPriority"
  | "filterCrossSeeds"
  | "searchCrossSeeds"
  | "manualCrossSeed"
  | "setShareLimit"
  | "setSpeedLimits"
  | "setLocation"
  | "transfer"
  | "share"
  | "export"
  | "renameTorrent"
  | "setComment"
  | "copyName"
  | "copyHash"
  | "copyFullPath"
  | "copyMagnetLink"

const ALL_MOBILE_ACTION_IDS: readonly MobileActionId[] = [
  "recheck",
  "reannounce",
  "forceStart",
  "sequentialDownload",
  "autoTmm",
  "topPriority",
  "increasePriority",
  "decreasePriority",
  "bottomPriority",
  "filterCrossSeeds",
  "searchCrossSeeds",
  "manualCrossSeed",
  "setShareLimit",
  "setSpeedLimits",
  "setLocation",
  "transfer",
  "share",
  "export",
  "renameTorrent",
  "setComment",
  "copyName",
  "copyHash",
  "copyFullPath",
  "copyMagnetLink",
]

const MOBILE_ACTION_ID_SET = new Set<string>(ALL_MOBILE_ACTION_IDS)

export const DEFAULT_PINNED_MOBILE_ACTIONS: readonly MobileActionId[] = ["recheck", "reannounce"]

export const MOBILE_ACTION_GROUPS: readonly { id: MobileActionGroupId; items: readonly MobileActionId[] }[] = [
  { id: "control", items: ["recheck", "reannounce", "forceStart", "sequentialDownload", "autoTmm"] },
  { id: "queue", items: ["topPriority", "increasePriority", "decreasePriority", "bottomPriority"] },
  { id: "crossseed", items: ["filterCrossSeeds", "searchCrossSeeds", "manualCrossSeed"] },
  { id: "limits", items: ["setShareLimit", "setSpeedLimits", "setLocation"] },
  { id: "transfer", items: ["transfer", "share", "export"] },
  { id: "edit", items: ["renameTorrent", "setComment", "copyName", "copyHash", "copyFullPath", "copyMagnetLink"] },
]

export function isMobileActionId(value: unknown): value is MobileActionId {
  return typeof value === "string" && MOBILE_ACTION_ID_SET.has(value)
}

export function isMobileFlagActionId(id: MobileActionId): id is MobileFlagActionId {
  return id === "forceStart" || id === "sequentialDownload" || id === "autoTmm"
}

export function parsePinnedMobileActions(raw: string): readonly MobileActionId[] {
  const parsed: unknown = JSON.parse(raw)
  if (!Array.isArray(parsed)) {
    throw new Error("Pinned mobile actions must be an array")
  }

  const next: MobileActionId[] = []
  for (const item of parsed) {
    if (!isMobileActionId(item) || next.includes(item)) continue
    next.push(item)
    if (next.length >= MAX_PINNED_MOBILE_ACTIONS) break
  }
  return next
}

export const PINNED_MOBILE_ACTIONS_SETTING = {
  defaultValue: DEFAULT_PINNED_MOBILE_ACTIONS,
  parse: parsePinnedMobileActions,
}

export function togglePinnedMobileAction(
  current: readonly MobileActionId[],
  id: MobileActionId
): { next: readonly MobileActionId[]; changed: "pinned" | "unpinned" | "full" } {
  if (current.includes(id)) {
    return {
      next: current.filter((item) => item !== id),
      changed: "unpinned",
    }
  }
  if (current.length >= MAX_PINNED_MOBILE_ACTIONS) {
    return { next: current, changed: "full" }
  }
  return {
    next: [...current, id],
    changed: "pinned",
  }
}

export type MobileActionsSheetState =
  | { view: "root"; editingPins: boolean; activeMixedPin: MobileFlagActionId | null }
  | { view: "group"; group: MobileActionGroupId }

export type MobileActionsSheetEvent =
  | { type: "reset" }
  | { type: "openGroup"; group: MobileActionGroupId }
  | { type: "back" }
  | { type: "toggleEditPins" }
  | { type: "stopEditingPins" }
  | { type: "toggleMixedPin"; flag: MobileFlagActionId }
  | { type: "clearMixedPin" }

export const INITIAL_MOBILE_ACTIONS_SHEET_STATE: MobileActionsSheetState = {
  view: "root",
  editingPins: false,
  activeMixedPin: null,
}

export function mobileActionsSheetReducer(
  state: MobileActionsSheetState,
  event: MobileActionsSheetEvent
): MobileActionsSheetState {
  switch (event.type) {
    case "reset":
    case "back":
      return INITIAL_MOBILE_ACTIONS_SHEET_STATE
    case "openGroup":
      return { view: "group", group: event.group }
    case "toggleEditPins":
      if (state.view !== "root") return state
      return { view: "root", editingPins: !state.editingPins, activeMixedPin: null }
    case "stopEditingPins":
      if (state.view !== "root" || !state.editingPins) return state
      return { view: "root", editingPins: false, activeMixedPin: null }
    case "toggleMixedPin":
      if (state.view !== "root") return state
      return {
        view: "root",
        editingPins: false,
        activeMixedPin: state.activeMixedPin === event.flag ? null : event.flag,
      }
    case "clearMixedPin":
      if (state.view !== "root" || state.activeMixedPin === null) return state
      return { view: "root", editingPins: state.editingPins, activeMixedPin: null }
  }
}
