/*
 * Copyright (c) 2026, s0up and the autobrr contributors.
 * SPDX-License-Identifier: GPL-2.0-or-later
 */


import type { KeyPress } from "@/lib/shortcuts/press"

export type PrototypeGroupId = "navigation" | "instances" | "torrent-actions" | "fixed-keys"
export type EditableGroupId = Exclude<PrototypeGroupId, "fixed-keys">
export type CommandPlace = "everywhere" | "torrent-list"
export type SubGroupId = "state" | "queue" | "organize" | "limits" | "cross-seed" | "copy"

export interface PrototypeCommand {
  readonly id: string
  readonly name: string
  readonly group: EditableGroupId
  readonly subGroup?: SubGroupId
  readonly place: CommandPlace
  readonly defaults: readonly string[]
  readonly slotLabel?: string
  readonly vacant?: boolean
  readonly aliases?: string
}

export interface PrototypeShortcutEntry {
  readonly shortcut: string
  readonly press: KeyPress
  readonly isDefault: boolean
  readonly overriddenBy: string | null
}

export interface PrototypeCommandRow {
  readonly command: PrototypeCommand
  readonly shortcuts: readonly PrototypeShortcutEntry[]
  readonly changed: boolean
}

export interface GroupDescriptor {
  readonly id: PrototypeGroupId
  readonly label: string
  readonly description: string
}

export const PROTOTYPE_GROUPS: readonly GroupDescriptor[] = [
  { id: "navigation", label: "Navigation", description: "Open a page from anywhere." },
  { id: "instances", label: "Instances", description: "Open an instance, in sidebar order." },
  { id: "torrent-actions", label: "Torrent actions", description: "Run on the ticked torrents of a torrent list." },
  { id: "fixed-keys", label: "Fixed keys", description: "Built in. These keys cannot change." },
]

export const TORRENT_SUBGROUPS: readonly { readonly id: SubGroupId; readonly label: string }[] = [
  { id: "state", label: "State" },
  { id: "queue", label: "Queue" },
  { id: "organize", label: "Organize" },
  { id: "limits", label: "Limits and modes" },
  { id: "cross-seed", label: "Cross-Seed" },
  { id: "copy", label: "Copy and share" },
]

export const SUBGROUP_LABEL_BY_ID: Readonly<Record<SubGroupId, string>> = Object.fromEntries(
  TORRENT_SUBGROUPS.map((entry) => [entry.id, entry.label])
) as Record<SubGroupId, string>

export const PROTOTYPE_COMMANDS: readonly PrototypeCommand[] = [
  { id: "nav.dashboard", name: "Open Dashboard", group: "navigation", place: "everywhere", defaults: [] },
  { id: "nav.statistics", name: "Open Statistics", group: "navigation", place: "everywhere", defaults: [] },
  { id: "nav.search", name: "Open Search", group: "navigation", place: "everywhere", defaults: [] },
  { id: "nav.cross-seed", name: "Open Cross-Seed", group: "navigation", place: "everywhere", defaults: [] },
  { id: "nav.automations", name: "Open Automations", group: "navigation", place: "everywhere", defaults: [] },
  { id: "nav.transfers", name: "Open Transfers", group: "navigation", place: "everywhere", defaults: [] },
  { id: "nav.backups", name: "Open Backups", group: "navigation", place: "everywhere", defaults: [] },
  { id: "nav.rss", name: "Open RSS", group: "navigation", place: "everywhere", defaults: [] },
  { id: "nav.settings", name: "Open Settings", group: "navigation", place: "everywhere", defaults: [] },
  { id: "nav.logs", name: "Open Logs", group: "navigation", place: "everywhere", defaults: [] },

  { id: "instance.1", name: "Open instance 1", group: "instances", place: "everywhere", defaults: [] },
  { id: "instance.2", name: "Open instance 2", group: "instances", place: "everywhere", defaults: [] },
  { id: "instance.3", name: "Open instance 3", group: "instances", place: "everywhere", defaults: [] },
  { id: "instance.4", name: "Open instance 4", group: "instances", place: "everywhere", defaults: [] },
  { id: "instance.5", name: "Open instance 5", group: "instances", place: "everywhere", defaults: [] },
  { id: "instance.6", name: "Open instance 6", group: "instances", place: "everywhere", defaults: [] },
  { id: "instance.7", name: "Open instance 7", group: "instances", place: "everywhere", defaults: [] },
  { id: "instance.8", name: "Open instance 8", group: "instances", place: "everywhere", defaults: [] },
  { id: "instance.9", name: "Open instance 9", group: "instances", place: "everywhere", defaults: [] },
  { id: "instance.unified", name: "Open Unified", group: "instances", place: "everywhere", defaults: [] },

  { id: "torrent.resume", name: "Resume", group: "torrent-actions", subGroup: "state", place: "torrent-list", defaults: [] },
  { id: "torrent.pause", name: "Pause", group: "torrent-actions", subGroup: "state", place: "torrent-list", defaults: [] },
  { id: "torrent.force-start-on", name: "Force Start", group: "torrent-actions", subGroup: "state", place: "torrent-list", defaults: [] },
  { id: "torrent.force-start-off", name: "Disable Force Start", group: "torrent-actions", subGroup: "state", place: "torrent-list", defaults: [] },
  { id: "torrent.recheck", name: "Force Recheck", group: "torrent-actions", subGroup: "state", place: "torrent-list", defaults: [] },
  { id: "torrent.reannounce", name: "Reannounce", group: "torrent-actions", subGroup: "state", place: "torrent-list", defaults: [] },
  { id: "torrent.delete", name: "Delete", group: "torrent-actions", subGroup: "state", place: "torrent-list", defaults: ["delete", "backspace"] },
  { id: "torrent.top-priority", name: "Top Priority", group: "torrent-actions", subGroup: "queue", place: "torrent-list", defaults: [] },
  { id: "torrent.increase-priority", name: "Increase Priority", group: "torrent-actions", subGroup: "queue", place: "torrent-list", defaults: [] },
  { id: "torrent.decrease-priority", name: "Decrease Priority", group: "torrent-actions", subGroup: "queue", place: "torrent-list", defaults: [] },
  { id: "torrent.bottom-priority", name: "Bottom Priority", group: "torrent-actions", subGroup: "queue", place: "torrent-list", defaults: [] },
  { id: "torrent.set-tags", name: "Set Tags", group: "torrent-actions", subGroup: "organize", place: "torrent-list", defaults: [] },
  { id: "torrent.set-category", name: "Set Category", group: "torrent-actions", subGroup: "organize", place: "torrent-list", defaults: [] },
  { id: "torrent.set-location", name: "Set Location", group: "torrent-actions", subGroup: "organize", place: "torrent-list", defaults: [] },
  { id: "torrent.rename", name: "Rename", group: "torrent-actions", subGroup: "organize", place: "torrent-list", defaults: ["f2"] },
  { id: "torrent.set-comment", name: "Set Comment", group: "torrent-actions", subGroup: "organize", place: "torrent-list", defaults: [] },
  { id: "torrent.set-share-limits", name: "Set Share Limits", group: "torrent-actions", subGroup: "limits", place: "torrent-list", defaults: [] },
  { id: "torrent.set-speed-limits", name: "Set Speed Limits", group: "torrent-actions", subGroup: "limits", place: "torrent-list", defaults: [] },
  { id: "torrent.sequential-download-on", name: "Enable Sequential Download", group: "torrent-actions", subGroup: "limits", place: "torrent-list", defaults: [] },
  { id: "torrent.sequential-download-off", name: "Disable Sequential Download", group: "torrent-actions", subGroup: "limits", place: "torrent-list", defaults: [] },
  { id: "torrent.auto-tmm-on", name: "Enable TMM", group: "torrent-actions", subGroup: "limits", place: "torrent-list", defaults: [] },
  { id: "torrent.auto-tmm-off", name: "Disable TMM", group: "torrent-actions", subGroup: "limits", place: "torrent-list", defaults: [] },
  { id: "torrent.search-cross-seeds", name: "Search Cross-Seeds", group: "torrent-actions", subGroup: "cross-seed", place: "torrent-list", defaults: [] },
  { id: "torrent.manual-cross-seed", name: "Add Cross-Seed Manually", group: "torrent-actions", subGroup: "cross-seed", place: "torrent-list", defaults: [] },
  { id: "torrent.filter-cross-seeds", name: "Filter Cross-Seeds", group: "torrent-actions", subGroup: "cross-seed", place: "torrent-list", defaults: [] },
  { id: "torrent.view-details", name: "View Details", group: "torrent-actions", subGroup: "copy", place: "torrent-list", defaults: [] },
  { id: "torrent.copy-name", name: "Copy Name", group: "torrent-actions", subGroup: "copy", place: "torrent-list", defaults: [] },
  { id: "torrent.copy-hash", name: "Copy Hash", group: "torrent-actions", subGroup: "copy", place: "torrent-list", defaults: [] },
  { id: "torrent.copy-full-path", name: "Copy Full Path", group: "torrent-actions", subGroup: "copy", place: "torrent-list", defaults: [] },
  { id: "torrent.copy-magnet-link", name: "Copy Magnet Link", group: "torrent-actions", subGroup: "copy", place: "torrent-list", defaults: [] },
  { id: "torrent.export", name: "Export Torrent", group: "torrent-actions", subGroup: "copy", place: "torrent-list", defaults: [] },
  { id: "torrent.transfer", name: "Transfer to instance", group: "torrent-actions", subGroup: "copy", place: "torrent-list", defaults: [] },
  { id: "torrent.share", name: "Share with someone", group: "torrent-actions", subGroup: "copy", place: "torrent-list", defaults: [] },
]

export const GROUP_LABEL_BY_ID: Readonly<Record<PrototypeGroupId, string>> = {
  navigation: "Navigation",
  instances: "Instances",
  "torrent-actions": "Torrent actions",
  "fixed-keys": "Fixed keys",
}

export const INITIAL_SAMPLE_OVERRIDES: Readonly<Record<string, readonly string[]>> = {
  "nav.dashboard": ["g"],
  "nav.statistics": ["mod+e"],
  "instance.1": ["g"],
  "instance.5": ["mod+5"],
  "torrent.pause": ["p"],
  "torrent.resume": ["r"],
  "torrent.copy-magnet-link": ["mod+shift+m"],
}
