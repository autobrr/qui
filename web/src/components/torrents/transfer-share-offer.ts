/*
 * Copyright (c) 2025-2026, s0up and the autobrr contributors.
 * SPDX-License-Identifier: GPL-2.0-or-later
 */

import { isDemo } from "@/lib/demo"
import type { Torrent } from "@/types"

const maxShareTorrents = 100

export function transferShareOffer(
  torrents: Torrent[],
  count: number,
  instanceIds: number[] | undefined,
  selectAll: boolean
): { transfer: boolean; share: boolean } {
  const named = !isDemo && count > 0 && torrents.length === count && instanceIds?.length === 1 && !torrents.some((torrent) => torrent.qui_helper)
  return { transfer: named && (!selectAll || count === 1), share: named && count <= maxShareTorrents }
}
