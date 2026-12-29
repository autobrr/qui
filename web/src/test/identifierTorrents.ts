/*
 * Copyright (c) 2026, s0up and the autobrr contributors.
 * SPDX-License-Identifier: GPL-2.0-or-later
 */

import { makeTorrent } from "@/test/mockTorrent"

export const LEGACY_ID = "1".repeat(40)
export const PLAIN_V1 = "2".repeat(40)
export const HYBRID_V1 = "3".repeat(40)
export const HYBRID_ID = "abcdef0123456789abcdef0123456789abcdef01"
export const HYBRID_V2 = `${HYBRID_ID}abcdef0123456789abcdef01`
export const PURE_V2_ID = "fedcba9876543210fedcba9876543210fedcba98"
export const PURE_V2 = `${PURE_V2_ID}fedcba9876543210fedcba98`

export const legacyTorrent = makeTorrent({ name: "Legacy", hash: LEGACY_ID })
export const v1Torrent = makeTorrent({ name: "Plain", hash: PLAIN_V1, infohash_v1: PLAIN_V1 })
export const hybridTorrent = makeTorrent({
  name: "Hybrid", hash: HYBRID_ID, infohash_v1: HYBRID_V1, infohash_v2: HYBRID_V2.toUpperCase(),
})
export const v2Torrent = makeTorrent({ name: "Pure", hash: PURE_V2_ID, infohash_v2: PURE_V2 })

export const IDENTIFIER_MATRIX = [
  { format: "legacy", torrent: legacyTorrent, v1: LEGACY_ID, v2: "", id: LEGACY_ID },
  { format: "v1 only", torrent: v1Torrent, v1: PLAIN_V1, v2: "", id: PLAIN_V1 },
  { format: "hybrid", torrent: hybridTorrent, v1: HYBRID_V1, v2: HYBRID_V2, id: HYBRID_ID },
  { format: "v2 only", torrent: v2Torrent, v1: "", v2: PURE_V2, id: PURE_V2_ID },
] as const
