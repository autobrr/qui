/*
 * Copyright (c) 2026, s0up and the autobrr contributors.
 * SPDX-License-Identifier: GPL-2.0-or-later
 */

import { prefetchTorrentDetailTab } from "@/hooks/useTorrentDetailTab"
import { prefetchUnregisteredDeleteWarning } from "@/hooks/useUnregisteredDeleteWarning"
import { queryClient } from "@/lib/query-client"
import { getTorrentTargetInstanceId } from "@/lib/torrent-action-targets"
import type { ActionTarget } from "@/lib/torrent-selection"
import type { Torrent } from "@/types"

export function prefetchTorrentContextMenu(
  instanceId: number,
  readOnly: boolean,
  torrent: Torrent,
  isSelected: boolean,
  actionTarget: ActionTarget
): void {
  if (readOnly) return
  const isAllSelected = actionTarget.kind === "selectAll"
  const useSelection = isSelected || isAllSelected
  const torrents = useSelection ? actionTarget.previewTorrents : [torrent]
  const count = useSelection ? actionTarget.count : 1
  prefetchUnregisteredDeleteWarning(queryClient, instanceId, torrents, isAllSelected ? actionTarget.selectAll : undefined)
  if (count === 1 && torrents.length === 1) {
    prefetchTorrentDetailTab(queryClient, getTorrentTargetInstanceId(torrents[0], instanceId), torrents[0].hash, "general")
  }
}
