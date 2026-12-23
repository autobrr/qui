/*
 * Copyright (c) 2026, s0up and the autobrr contributors.
 * SPDX-License-Identifier: GPL-2.0-or-later
 */

import { isValidTrackerUrl } from "@/lib/tracker-utils"
import type { TorrentTracker } from "@/types"
import type { TFunction } from "i18next"
import { Edit, Trash2 } from "lucide-react"
import type { RowAction } from "./RowActions"

// i18n-namespace: torrents

export const PSEUDO_TRACKER = /^\*\* \[(DHT|PeX|LSD)\] \*\*$/

export interface TrackerAction {
  kind: "edit" | "remove"
  tracker: TorrentTracker
}

export function trackerRowActions(
  tracker: TorrentTracker,
  onAction: ((action: TrackerAction) => void) | undefined,
  supportsTrackerEditing: boolean,
  t: TFunction<"torrents">
): RowAction[] {
  if (!onAction || /[\r\n]/.test(tracker.url) || !isValidTrackerUrl(tracker.url)) return []
  const hint = supportsTrackerEditing ? undefined : t("trackerContextMenu.editUnsupported")
  return [{
    id: "edit",
    label: t("trackerContextMenu.editTrackerUrl"),
    icon: Edit,
    disabled: !supportsTrackerEditing,
    hint,
    onSelect: () => onAction({ kind: "edit", tracker }),
  }, {
    id: "remove",
    label: t("trackerContextMenu.remove"),
    icon: Trash2,
    destructive: true,
    disabled: !supportsTrackerEditing,
    hint,
    onSelect: () => onAction({ kind: "remove", tracker }),
  }]
}
