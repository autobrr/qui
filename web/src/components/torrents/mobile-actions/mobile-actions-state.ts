/*
 * Copyright (c) 2026, s0up and the autobrr contributors.
 * SPDX-License-Identifier: GPL-2.0-or-later
 */

import type { TorrentActionCommandId } from "@/lib/shortcuts/commands"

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
  | "copyInfohashV2"
  | "copyQbittorrentId"
  | "copyFullPath"
  | "copyMagnetLink"

export interface MobileSwitchCommands {
  readonly on: TorrentActionCommandId
  readonly off: TorrentActionCommandId
}

export const MOBILE_ACTION_COMMANDS: {
  readonly [Id in MobileActionId]: Id extends MobileFlagActionId ? MobileSwitchCommands : TorrentActionCommandId
} = {
  recheck: "torrent.recheck",
  reannounce: "torrent.reannounce",
  forceStart: { on: "torrent.force-start-on", off: "torrent.force-start-off" },
  sequentialDownload: { on: "torrent.sequential-download-on", off: "torrent.sequential-download-off" },
  autoTmm: { on: "torrent.auto-tmm-on", off: "torrent.auto-tmm-off" },
  topPriority: "torrent.top-priority",
  increasePriority: "torrent.increase-priority",
  decreasePriority: "torrent.decrease-priority",
  bottomPriority: "torrent.bottom-priority",
  filterCrossSeeds: "torrent.filter-cross-seeds",
  searchCrossSeeds: "torrent.search-cross-seeds",
  manualCrossSeed: "torrent.manual-cross-seed",
  setShareLimit: "torrent.set-share-limits",
  setSpeedLimits: "torrent.set-speed-limits",
  setLocation: "torrent.set-location",
  transfer: "torrent.transfer",
  share: "torrent.share",
  export: "torrent.export",
  renameTorrent: "torrent.rename",
  setComment: "torrent.set-comment",
  copyName: "torrent.copy-name",
  copyHash: "torrent.copy-hash",
  copyInfohashV2: "torrent.copy-infohash-v2",
  copyQbittorrentId: "torrent.copy-qbittorrent-id",
  copyFullPath: "torrent.copy-full-path",
  copyMagnetLink: "torrent.copy-magnet-link",
}

export function mobileActionCommand(
  id: MobileActionId,
  flagStates: Readonly<Record<MobileFlagActionId, { readonly allEnabled: boolean }>>
): TorrentActionCommandId {
  if (!isMobileFlagActionId(id)) return MOBILE_ACTION_COMMANDS[id]
  const { on, off } = MOBILE_ACTION_COMMANDS[id]
  return flagStates[id].allEnabled ? off : on
}

const MOBILE_ACTION_ID_SET = new Set<string>(Object.keys(MOBILE_ACTION_COMMANDS))

export const DEFAULT_PINNED_MOBILE_ACTIONS: readonly MobileActionId[] = ["recheck", "reannounce"]

export const MOBILE_ACTION_GROUPS: readonly { id: MobileActionGroupId; items: readonly MobileActionId[] }[] = [
  { id: "control", items: ["recheck", "reannounce", "forceStart", "sequentialDownload", "autoTmm"] },
  { id: "queue", items: ["topPriority", "increasePriority", "decreasePriority", "bottomPriority"] },
  { id: "crossseed", items: ["filterCrossSeeds", "searchCrossSeeds", "manualCrossSeed"] },
  { id: "limits", items: ["setShareLimit", "setSpeedLimits", "setLocation"] },
  { id: "transfer", items: ["transfer", "share", "export"] },
  { id: "edit", items: ["renameTorrent", "setComment", "copyName", "copyHash", "copyInfohashV2", "copyQbittorrentId", "copyFullPath", "copyMagnetLink"] },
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
