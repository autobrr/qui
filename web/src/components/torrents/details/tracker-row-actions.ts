/*
 * Copyright (c) 2026, s0up and the autobrr contributors.
 * SPDX-License-Identifier: GPL-2.0-or-later
 */

import { isValidTrackerUrl } from "@/lib/tracker-utils"
import type { TorrentTracker } from "@/types"
import type { TFunction } from "i18next"
import { Edit } from "lucide-react"
import type { RowAction } from "./RowActions"

// i18n-namespace: torrents

export function trackerRowActions(
  tracker: TorrentTracker,
  onEditTracker: ((tracker: TorrentTracker) => void) | undefined,
  supportsTrackerEditing: boolean,
  t: TFunction<"torrents">
): RowAction[] {
  if (!onEditTracker || !isValidTrackerUrl(tracker.url)) return []
  return [{
    id: "edit",
    label: t("trackerContextMenu.editTrackerUrl"),
    icon: Edit,
    disabled: !supportsTrackerEditing,
    hint: supportsTrackerEditing ? undefined : t("trackerContextMenu.editUnsupported"),
    onSelect: () => onEditTracker(tracker),
  }]
}
