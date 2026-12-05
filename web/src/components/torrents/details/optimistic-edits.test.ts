/*
 * Copyright (c) 2026, s0up and the autobrr contributors.
 * SPDX-License-Identifier: GPL-2.0-or-later
 */

import type { LocalCrossSeedMatch, TorrentFile, TorrentTracker } from "@/types"
import { describe, expect, it } from "vitest"
import { groupHashesByInstance, matchKey, TRACKER_NOT_CONTACTED, withEditedTracker, withFilePriority, withoutMatches, withRenamedFile, withRenamedFolder } from "./optimistic-edits"

const file = (index: number, name: string, priority = 1) => ({ index, name, priority, size: 1, progress: 0, availability: 1, piece_range: [0, 0] }) satisfies TorrentFile

describe("optimistic edits of the details panel", () => {
  it("sets the priority of the given files only", () => {
    const files = [file(0, "a.mkv"), file(1, "b.mkv"), file(2, "c.nfo")]
    expect(withFilePriority(files, [0, 2], 0).map(f => f.priority)).toEqual([0, 1, 0])
  })

  it("renames one file and leaves a file with the same prefix alone", () => {
    const files = [file(0, "Show/a.mkv"), file(1, "Show/a.mkv.part")]
    expect(withRenamedFile(files, "Show/a.mkv", "Show/b.mkv").map(f => f.name)).toEqual(["Show/b.mkv", "Show/a.mkv.part"])
  })

  it("renames a folder prefix and leaves a sibling folder with a longer name alone", () => {
    const files = [file(0, "Show/S01/a.mkv"), file(1, "Show/S01 Extras/b.mkv"), file(2, "Show/S01/Sub/c.srt")]
    expect(withRenamedFolder(files, "Show/S01", "Show/Season 1").map(f => f.name)).toEqual([
      "Show/Season 1/a.mkv",
      "Show/S01 Extras/b.mkv",
      "Show/Season 1/Sub/c.srt",
    ])
  })

  it("puts the new tracker URL in place and marks it not contacted", () => {
    const tracker = { url: "https://old.invalid/announce", status: 4, msg: "unregistered", num_peers: 1, num_seeds: 1, num_leeches: 1, num_downloaded: 1 } satisfies TorrentTracker
    const other = { ...tracker, url: "https://other.invalid/announce", status: 2, msg: "" }
    expect(withEditedTracker([tracker, other], tracker.url, "https://new.invalid/announce")).toEqual([
      { ...tracker, url: "https://new.invalid/announce", status: TRACKER_NOT_CONTACTED, msg: "" },
      other,
    ])
  })

  it("drops the deleted matches by instance and hash", () => {
    const match = (instanceId: number, hash: string) => ({ instanceId, hash }) as LocalCrossSeedMatch
    const matches = [match(1, "a"), match(2, "a"), match(1, "b")]
    expect(withoutMatches(matches, new Set([matchKey(match(2, "a"))]))).toEqual([match(1, "a"), match(1, "b")])
  })

  it("groups the hashes of the targets by instance", () => {
    expect(Array.from(groupHashesByInstance([{ instanceId: 1, hash: "a" }, { instanceId: 2, hash: "b" }, { instanceId: 1, hash: "c" }]))).toEqual([
      [1, ["a", "c"]],
      [2, ["b"]],
    ])
  })
})
