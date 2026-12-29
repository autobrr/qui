/*
 * Copyright (c) 2026, s0up and the autobrr contributors.
 * SPDX-License-Identifier: GPL-2.0-or-later
 */

import { useLayoutRoute } from "@/contexts/LayoutRouteContext"
import { useTorrentSelectionSummary } from "@/contexts/TorrentSelectionContext"
import { useEffectiveShortcuts } from "@/hooks/useEffectiveShortcuts"
import { isMac } from "@/lib/keyboard"
import { TORRENT_ACTION_COMMANDS, type TorrentActionCommandId } from "@/lib/shortcuts/commands"
import { getCommandHandler, getCommandHandlersVersion, subscribeCommandHandlers } from "@/lib/shortcuts/listener"
import { commandKeyHint } from "@/lib/shortcuts/label"
import type { ActionTarget } from "@/lib/torrent-selection"
import { getToggleSelectionState, selectionRunState } from "@/lib/torrent-utils"
import {
  ArrowDown,
  ArrowRightLeft,
  ArrowUp,
  Blocks,
  CheckCircle,
  ChevronsDown,
  ChevronsUp,
  Download,
  FastForward,
  FileUp,
  Fingerprint,
  Folder,
  FolderOpen,
  Gauge,
  GitBranch,
  Hash,
  Info,
  Magnet,
  MessageSquare,
  Pause,
  Pencil,
  Play,
  Radio,
  Route,
  Search,
  Settings2,
  Share2,
  Sparkles,
  Sprout,
  Tag,
  TimerOff,
  Trash2,
  Type,
  type LucideIcon
} from "lucide-react"
import { useSyncExternalStore } from "react"
import { useTranslation } from "react-i18next"
import type { CommandRow } from "./palette"

const ICONS: { readonly [Id in TorrentActionCommandId]: LucideIcon } = {
  "torrent.resume": Play,
  "torrent.pause": Pause,
  "torrent.force-start-on": FastForward,
  "torrent.force-start-off": FastForward,
  "torrent.recheck": CheckCircle,
  "torrent.reannounce": Radio,
  "torrent.cancel-scheduled-delete": TimerOff,
  "torrent.delete": Trash2,
  "torrent.top-priority": ChevronsUp,
  "torrent.increase-priority": ArrowUp,
  "torrent.decrease-priority": ArrowDown,
  "torrent.bottom-priority": ChevronsDown,
  "torrent.set-tags": Tag,
  "torrent.set-category": Folder,
  "torrent.set-location": FolderOpen,
  "torrent.rename": Pencil,
  "torrent.set-comment": MessageSquare,
  "torrent.set-share-limits": Sprout,
  "torrent.set-speed-limits": Gauge,
  "torrent.sequential-download-on": Blocks,
  "torrent.sequential-download-off": Blocks,
  "torrent.auto-tmm-on": Sparkles,
  "torrent.auto-tmm-off": Settings2,
  "torrent.search-cross-seeds": Search,
  "torrent.manual-cross-seed": FileUp,
  "torrent.filter-cross-seeds": GitBranch,
  "torrent.view-details": Info,
  "torrent.copy-name": Type,
  "torrent.copy-hash": Hash,
  "torrent.copy-infohash-v2": Hash,
  "torrent.copy-qbittorrent-id": Fingerprint,
  "torrent.copy-full-path": Route,
  "torrent.copy-magnet-link": Magnet,
  "torrent.export": Download,
  "torrent.transfer": ArrowRightLeft,
  "torrent.share": Share2,
}

function hiddenSwitchDirections(target: ActionTarget): ReadonlySet<TorrentActionCommandId> {
  const torrents = target.previewTorrents
  const unknown = torrents.length < target.count
  const hidden = new Set<TorrentActionCommandId>()
  const runState = selectionRunState(torrents, unknown)
  if (runState === "running") hidden.add("torrent.resume")
  if (runState === "stopped") hidden.add("torrent.pause")
  const switches = [
    ["torrent.force-start-on", "torrent.force-start-off", torrents.map(torrent => torrent.force_start)],
    ["torrent.sequential-download-on", "torrent.sequential-download-off", torrents.map(torrent => torrent.seq_dl)],
    ["torrent.auto-tmm-on", "torrent.auto-tmm-off", torrents.map(torrent => torrent.auto_tmm)],
  ] as const
  for (const [on, off, values] of switches) {
    const { allEnabled, mixed } = getToggleSelectionState(values, unknown)
    if (!mixed) hidden.add(allEnabled ? on : off)
  }
  return hidden
}

export function useTorrentActions(): CommandRow[] {
  const { t } = useTranslation(["common", "torrents"])
  const { state: layoutRoute } = useLayoutRoute()
  const summary = useTorrentSelectionSummary()
  const shortcuts = useEffectiveShortcuts()
  useSyncExternalStore(subscribeCommandHandlers, getCommandHandlersVersion)
  const note = t("common:commandPalette.torrentCount", { count: summary?.actionTarget.count ?? 0 })
  const platform = isMac ? "mac" : "other"
  if (!layoutRoute.showInstanceControls || !summary) return []
  const hidden = hiddenSwitchDirections(summary.actionTarget)
  return TORRENT_ACTION_COMMANDS.filter(command => !hidden.has(command.id) && getCommandHandler(command.id)?.canRun()).map(command => ({
    id: `command.${command.id}`,
    commandId: command.id,
    label: t(command.labelKey),
    icon: ICONS[command.id],
    note,
    keyHint: commandKeyHint(shortcuts, command.id, platform, t),
  }))
}
