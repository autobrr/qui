/*
 * Copyright (c) 2025-2026, s0up and the autobrr contributors.
 * SPDX-License-Identifier: GPL-2.0-or-later
 */

import { isDemo } from "@/lib/demo"
import { getTorrentTargetInstanceId } from "@/lib/torrent-action-targets"
import type { Torrent } from "@/types"

const maxShareTorrents = 100

export function transferShareOffer(
  torrents: Torrent[],
  count: number,
  instanceIds: number[] | undefined,
  selectAll: boolean
): { transfer: boolean; share: boolean } {
  const instanceId = instanceIds?.length === 1 ? instanceIds[0] : undefined
  const offered = !isDemo && count > 0 && instanceId !== undefined &&
    torrents.every((torrent) => !torrent.qui_helper && getTorrentTargetInstanceId(torrent, instanceId) === instanceId)
  const named = offered && torrents.length === count
  return { transfer: named || (offered && selectAll), share: named && count <= maxShareTorrents }
}
