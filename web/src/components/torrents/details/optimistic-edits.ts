/*
 * Copyright (c) 2026, s0up and the autobrr contributors.
 * SPDX-License-Identifier: GPL-2.0-or-later
 */

import type { LocalCrossSeedMatch, TorrentFile, TorrentTracker } from "@/types"

export const TRACKER_NOT_CONTACTED = 1

export function withFilePriority(files: TorrentFile[], indices: readonly number[], priority: number): TorrentFile[] {
  const targets = new Set(indices)
  return files.map(file => targets.has(file.index) ? { ...file, priority } : file)
}

export function withRenamedFile(files: TorrentFile[], oldPath: string, newPath: string): TorrentFile[] {
  return files.map(file => file.name === oldPath ? { ...file, name: newPath } : file)
}

export function withRenamedFolder(files: TorrentFile[], oldPath: string, newPath: string): TorrentFile[] {
  const oldPrefix = `${oldPath}/`
  return files.map(file => file.name.startsWith(oldPrefix) ? { ...file, name: `${newPath}/${file.name.slice(oldPrefix.length)}` } : file)
}

export function withEditedTracker(trackers: TorrentTracker[], oldURL: string, newURL: string): TorrentTracker[] {
  return trackers.map(tracker => tracker.url === oldURL ? { ...tracker, url: newURL, status: TRACKER_NOT_CONTACTED, msg: "" } : tracker)
}

export const matchKey = (match: { instanceId: number; hash: string }) => `${match.instanceId}-${match.hash}`

export function withoutMatches(matches: LocalCrossSeedMatch[], deleted: ReadonlySet<string>): LocalCrossSeedMatch[] {
  return matches.filter(match => !deleted.has(matchKey(match)))
}

export function groupHashesByInstance(targets: readonly { instanceId: number; hash: string }[]): Map<number, string[]> {
  const byInstance = new Map<number, string[]>()
  for (const { instanceId, hash } of targets) {
    byInstance.set(instanceId, [...byInstance.get(instanceId) ?? [], hash])
  }
  return byInstance
}
