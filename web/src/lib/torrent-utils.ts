/*
 * Copyright (c) 2025-2026, s0up and the autobrr contributors.
 * SPDX-License-Identifier: GPL-2.0-or-later
 */

import type { Torrent, TorrentResponse } from "@/types"

type HashSource = {
  hash?: string | null
  infohash_v1?: string | null
  infohash_v2?: string | null
}

const TORRENT_IDENTIFIERS = ["infohash_v1", "infohash_v2", "qbittorrent_id"] as const

export type TorrentIdentifier = (typeof TORRENT_IDENTIFIERS)[number]

const HASH_PATTERN = /^(?:[0-9a-f]{40}|[0-9a-f]{64})$/

function firstHash(sources: (HashSource | null | undefined)[], key: keyof HashSource): string {
  for (const source of sources) {
    const hash = source?.[key]?.trim().toLowerCase()
    if (hash && HASH_PATTERN.test(hash)) return hash
  }
  return ""
}

export function resolveTorrentIdentifiers(...sources: (HashSource | null | undefined)[]): Record<TorrentIdentifier, string> {
  const id = firstHash(sources, "hash")
  const v1 = firstHash(sources, "infohash_v1")
  const v2 = firstHash(sources, "infohash_v2")
  return {
    infohash_v1: v1 || (!v2 && id.length === 40 ? id : ""),
    infohash_v2: v2,
    qbittorrent_id: id,
  }
}

export function availableTorrentIdentifiers(torrents: Torrent[]): ReadonlySet<TorrentIdentifier> {
  const available = new Set<TorrentIdentifier>()
  for (const torrent of torrents) {
    const identifiers = resolveTorrentIdentifiers(torrent)
    for (const identifier of TORRENT_IDENTIFIERS) {
      if (identifiers[identifier]) available.add(identifier)
    }
    if (available.size === TORRENT_IDENTIFIERS.length) break
  }
  return available
}

export function getTorrentFullPaths(torrents: Torrent[]): string[] {
  return torrents
    .map(t => t.content_path.trim())
    .filter(Boolean)
}

export function parseTorrentTags(tags?: string | null): string[] {
  if (!tags) return []
  return tags.split(",").map(tag => tag.trim()).filter(Boolean)
}

export function torrentHasTag(torrent: Torrent, tag: string): boolean {
  const normalized = tag.trim()
  if (!normalized) return false
  return parseTorrentTags(torrent.tags).includes(normalized)
}

export function anyTorrentHasTag(torrents: Torrent[], tag: string): boolean {
  if (torrents.length === 0) return false
  return torrents.some(torrent => torrentHasTag(torrent, tag))
}

export function getTorrentHashesWithTag(torrents: Torrent[], tag: string): string[] {
  if (torrents.length === 0) return []
  return torrents.filter(torrent => torrentHasTag(torrent, tag)).map(torrent => torrent.hash)
}

export function getCommonCategory(torrents: Torrent[]): string {
  if (torrents.length === 0) return ""
  if (torrents.length === 1) return torrents[0].category || ""

  const firstCategory = torrents[0].category || ""

  for (let i = 1; i < torrents.length; i++) {
    if ((torrents[i].category || "") !== firstCategory) {
      return ""
    }
  }

  return firstCategory
}

export function getCommonSavePath(torrents: Torrent[]): string {
  if (torrents.length === 0) return ""
  if (torrents.length === 1) return torrents[0].save_path || ""

  const firstPath = torrents[0].save_path || ""

  for (let i = 1; i < torrents.length; i++) {
    if ((torrents[i].save_path || "") !== firstPath) {
      return ""
    }
  }

  return firstPath
}

export function getTotalSize(torrents: Torrent[]): number {
  if (torrents.length === 0) return 0

  return torrents.reduce((total, torrent) => total + (torrent.size || 0), 0)
}

const STOPPED_STATE = /^(paused|stopped)(DL|UP)$/
const FAULT_STATE = /^(error|missingFiles)$/

export function selectionRunState(torrents: Torrent[], unknown: boolean): "stopped" | "running" | "mixed" {
  if (unknown || torrents.length === 0 || torrents.some(torrent => FAULT_STATE.test(torrent.state))) return "mixed"
  const stopped = torrents.filter(torrent => STOPPED_STATE.test(torrent.state)).length
  if (stopped === torrents.length) return "stopped"
  return stopped === 0 ? "running" : "mixed"
}

export function getToggleSelectionState(values: boolean[], stateUnknown: boolean): { allEnabled: boolean; mixed: boolean } {
  return {
    allEnabled: values.length > 0 && values.every(Boolean),
    mixed: stateUnknown || values.some(value => value !== values[0]),
  }
}

export function resolveStreamRow(previous: Torrent | null, data: Pick<TorrentResponse, "torrents" | "total">): Torrent | null {
  const next = data.torrents?.[0]
  if (next) {
    return next
  }
  return data.total === 0 ? null : previous
}
