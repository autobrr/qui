/*
 * Copyright (c) 2026, s0up and the autobrr contributors.
 * SPDX-License-Identifier: GPL-2.0-or-later
 */

// i18n-namespace: common

import { NAV_ITEM_DEFINITIONS, type NavItemId } from "@/config/navigation"
import type { BulkActionId } from "@/lib/bulk-actions"
import { findFixedKey } from "./fixed-keys"
import type { KeyPress } from "./press"
import { parseShortcut, shortcutsClash } from "./shortcut"

export type CommandGroup = "navigation" | "instances" | "torrent-actions"

export type CommandPlace = "everywhere" | "torrent-list"

export type CommandOwner = "app-shell" | "bulk-actions" | "torrent-list"

export const TORRENT_ACTION_SUBGROUPS = [
  "state",
  "queue",
  "organize",
  "limitsAndModes",
  "crossSeed",
  "copyAndShare",
] as const

export type TorrentActionSubgroup = (typeof TORRENT_ACTION_SUBGROUPS)[number]

export interface CommandDefinition<
  Id extends string = CommandId,
  Owner extends string = CommandOwner
> {
  readonly id: Id
  readonly labelKey: string
  readonly group: CommandGroup
  readonly place: CommandPlace
  readonly owner: Owner
  readonly defaults: readonly string[]
  readonly subgroup?: TorrentActionSubgroup
}

export type NavCommandId = `nav.${NavItemId}`

export const NAV_COMMANDS: readonly CommandDefinition<NavCommandId, "app-shell">[] =
  NAV_ITEM_DEFINITIONS.map((item) => ({
    id: `nav.${item.id}`,
    labelKey: item.labelKey,
    group: "navigation",
    place: "everywhere",
    owner: "app-shell",
    defaults: [],
  }))

export const INSTANCE_COMMANDS = [
  { id: "instance.1", labelKey: "shortcuts.commands.openInstance1", group: "instances", place: "everywhere", owner: "app-shell", defaults: [] },
  { id: "instance.2", labelKey: "shortcuts.commands.openInstance2", group: "instances", place: "everywhere", owner: "app-shell", defaults: [] },
  { id: "instance.3", labelKey: "shortcuts.commands.openInstance3", group: "instances", place: "everywhere", owner: "app-shell", defaults: [] },
  { id: "instance.4", labelKey: "shortcuts.commands.openInstance4", group: "instances", place: "everywhere", owner: "app-shell", defaults: [] },
  { id: "instance.5", labelKey: "shortcuts.commands.openInstance5", group: "instances", place: "everywhere", owner: "app-shell", defaults: [] },
  { id: "instance.6", labelKey: "shortcuts.commands.openInstance6", group: "instances", place: "everywhere", owner: "app-shell", defaults: [] },
  { id: "instance.7", labelKey: "shortcuts.commands.openInstance7", group: "instances", place: "everywhere", owner: "app-shell", defaults: [] },
  { id: "instance.8", labelKey: "shortcuts.commands.openInstance8", group: "instances", place: "everywhere", owner: "app-shell", defaults: [] },
  { id: "instance.9", labelKey: "shortcuts.commands.openInstance9", group: "instances", place: "everywhere", owner: "app-shell", defaults: [] },
  { id: "instance.unified", labelKey: "shortcuts.commands.openUnified", group: "instances", place: "everywhere", owner: "app-shell", defaults: [] },
] as const satisfies readonly CommandDefinition<string, "app-shell">[]

export type InstanceCommandId = (typeof INSTANCE_COMMANDS)[number]["id"]

export type TorrentEntryId =
  | "torrent.search-cross-seeds"
  | "torrent.manual-cross-seed"
  | "torrent.filter-cross-seeds"
  | "torrent.view-details"
  | "torrent.copy-name"
  | "torrent.copy-hash"
  | "torrent.copy-infohash-v2"
  | "torrent.copy-qbittorrent-id"
  | "torrent.copy-full-path"
  | "torrent.copy-magnet-link"

export type TorrentActionCommandId = BulkActionId | TorrentEntryId

interface TorrentActionCommand<Id extends TorrentActionCommandId>
  extends CommandDefinition<Id, Id extends BulkActionId ? "bulk-actions" : "torrent-list"> {
  readonly subgroup: TorrentActionSubgroup
}

function torrentAction<Id extends BulkActionId>(
  id: Id,
  labelKey: string,
  subgroup: TorrentActionSubgroup,
  defaults: readonly string[] = []
) {
  return { id, labelKey, group: "torrent-actions", place: "torrent-list", owner: "bulk-actions", defaults, subgroup } as const
}

function torrentEntry<Id extends TorrentEntryId>(id: Id, { labelKey, subgroup }: { labelKey: string; subgroup: TorrentActionSubgroup }) {
  return { id, labelKey, group: "torrent-actions", place: "torrent-list", owner: "torrent-list", defaults: [], subgroup } as const
}

const TORRENT_ACTION_COMMAND_BY_ID: { readonly [Id in TorrentActionCommandId]: TorrentActionCommand<Id> } = {
  "torrent.resume": torrentAction("torrent.resume", "shortcuts.commands.resume", "state"),
  "torrent.pause": torrentAction("torrent.pause", "shortcuts.commands.pause", "state"),
  "torrent.force-start-on": torrentAction("torrent.force-start-on", "shortcuts.commands.forceStartOn", "state"),
  "torrent.force-start-off": torrentAction("torrent.force-start-off", "shortcuts.commands.forceStartOff", "state"),
  "torrent.recheck": torrentAction("torrent.recheck", "shortcuts.commands.recheck", "state"),
  "torrent.reannounce": torrentAction("torrent.reannounce", "shortcuts.commands.reannounce", "state"),
  "torrent.cancel-scheduled-delete": torrentAction("torrent.cancel-scheduled-delete", "shortcuts.commands.cancelScheduledDelete", "state"),
  "torrent.delete": torrentAction("torrent.delete", "shortcuts.commands.delete", "state", ["delete", "backspace"]),
  "torrent.top-priority": torrentAction("torrent.top-priority", "shortcuts.commands.topPriority", "queue"),
  "torrent.increase-priority": torrentAction("torrent.increase-priority", "shortcuts.commands.increasePriority", "queue"),
  "torrent.decrease-priority": torrentAction("torrent.decrease-priority", "shortcuts.commands.decreasePriority", "queue"),
  "torrent.bottom-priority": torrentAction("torrent.bottom-priority", "shortcuts.commands.bottomPriority", "queue"),
  "torrent.set-tags": torrentAction("torrent.set-tags", "shortcuts.commands.setTags", "organize"),
  "torrent.set-category": torrentAction("torrent.set-category", "shortcuts.commands.setCategory", "organize"),
  "torrent.set-location": torrentAction("torrent.set-location", "shortcuts.commands.setLocation", "organize"),
  "torrent.rename": torrentAction("torrent.rename", "shortcuts.commands.rename", "organize", ["f2"]),
  "torrent.set-comment": torrentAction("torrent.set-comment", "shortcuts.commands.setComment", "organize"),
  "torrent.set-share-limits": torrentAction("torrent.set-share-limits", "shortcuts.commands.setShareLimits", "limitsAndModes"),
  "torrent.set-speed-limits": torrentAction("torrent.set-speed-limits", "shortcuts.commands.setSpeedLimits", "limitsAndModes"),
  "torrent.sequential-download-on": torrentAction("torrent.sequential-download-on", "shortcuts.commands.sequentialDownloadOn", "limitsAndModes"),
  "torrent.sequential-download-off": torrentAction("torrent.sequential-download-off", "shortcuts.commands.sequentialDownloadOff", "limitsAndModes"),
  "torrent.auto-tmm-on": torrentAction("torrent.auto-tmm-on", "shortcuts.commands.autoTmmOn", "limitsAndModes"),
  "torrent.auto-tmm-off": torrentAction("torrent.auto-tmm-off", "shortcuts.commands.autoTmmOff", "limitsAndModes"),
  "torrent.search-cross-seeds": torrentEntry("torrent.search-cross-seeds", { labelKey: "torrents:contextMenu.searchCrossSeeds", subgroup: "crossSeed" }),
  "torrent.manual-cross-seed": torrentEntry("torrent.manual-cross-seed", { labelKey: "torrents:contextMenu.manualCrossSeed", subgroup: "crossSeed" }),
  "torrent.filter-cross-seeds": torrentEntry("torrent.filter-cross-seeds", { labelKey: "torrents:contextMenu.filterCrossSeeds", subgroup: "crossSeed" }),
  "torrent.view-details": torrentEntry("torrent.view-details", { labelKey: "torrents:contextMenu.viewDetails", subgroup: "copyAndShare" }),
  "torrent.copy-name": torrentEntry("torrent.copy-name", { labelKey: "torrents:contextMenu.copyName", subgroup: "copyAndShare" }),
  "torrent.copy-hash": torrentEntry("torrent.copy-hash", { labelKey: "torrents:contextMenu.copyHash", subgroup: "copyAndShare" }),
  "torrent.copy-infohash-v2": torrentEntry("torrent.copy-infohash-v2", { labelKey: "torrents:contextMenu.copyInfohashV2", subgroup: "copyAndShare" }),
  "torrent.copy-qbittorrent-id": torrentEntry("torrent.copy-qbittorrent-id", { labelKey: "torrents:contextMenu.copyQbittorrentId", subgroup: "copyAndShare" }),
  "torrent.copy-full-path": torrentEntry("torrent.copy-full-path", { labelKey: "torrents:contextMenu.copyFullPath", subgroup: "copyAndShare" }),
  "torrent.copy-magnet-link": torrentEntry("torrent.copy-magnet-link", { labelKey: "torrents:contextMenu.copyMagnetLink", subgroup: "copyAndShare" }),
  "torrent.export": torrentAction("torrent.export", "shortcuts.commands.export", "copyAndShare"),
  "torrent.transfer": torrentAction("torrent.transfer", "shortcuts.commands.transfer", "copyAndShare"),
  "torrent.share": torrentAction("torrent.share", "shortcuts.commands.share", "copyAndShare"),
}

export const TORRENT_ACTION_COMMANDS = Object.values(TORRENT_ACTION_COMMAND_BY_ID)

export type CommandId = NavCommandId | InstanceCommandId | TorrentActionCommandId

export const COMMANDS: readonly CommandDefinition[] = [
  ...NAV_COMMANDS,
  ...INSTANCE_COMMANDS,
  ...TORRENT_ACTION_COMMANDS,
]

export type OwnerCommandId<O extends CommandOwner> = Extract<
  | (typeof NAV_COMMANDS)[number]
  | (typeof INSTANCE_COMMANDS)[number]
  | (typeof TORRENT_ACTION_COMMANDS)[number],
  { readonly owner: O }
>["id"]

export function validateDefaultShortcuts(
  commands: readonly CommandDefinition<string, string>[] = COMMANDS
): string[] {
  const errors: string[] = []
  const seen: { commandId: string; raw: string; press: KeyPress }[] = []

  for (const command of commands) {
    for (const raw of command.defaults) {
      const press = parseShortcut(raw)
      if (!press) {
        errors.push(`${command.id}: invalid default shortcut "${raw}"`)
        continue
      }

      const fixed = findFixedKey(press)
      if (fixed) {
        errors.push(`${command.id}: default shortcut "${raw}" is a fixed key (${fixed.id})`)
        continue
      }

      const clash = seen.find((entry) => shortcutsClash(entry.press, press))
      if (clash) {
        errors.push(
          `${command.id}: default shortcut "${raw}" clashes with ${clash.commandId} ("${clash.raw}")`
        )
        continue
      }

      seen.push({ commandId: command.id, raw, press })
    }
  }

  return errors
}
