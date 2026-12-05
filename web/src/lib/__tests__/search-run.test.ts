/*
 * Copyright (c) 2026, s0up and the autobrr contributors.
 * SPDX-License-Identifier: GPL-2.0-or-later
 */

import { describe, expect, it } from "vitest"

import { markAdded, newlyAdded } from "@/lib/search-results"
import { mergeRetry, newRun, runIndexerIds, runRequest } from "@/lib/search-run"
import type { TorznabSearchResponse, TorznabSearchResult } from "@/types"

function result(indexerId: number, guid: string): TorznabSearchResult {
  return {
    indexer: `Indexer ${indexerId}`, indexerId, title: "Sample.Film.2023.1080p.WEB-RIG", downloadUrl: `http://127.0.0.1/dl/${guid}.torrent`, size: 1, seeders: 1, leechers: 0,
    categoryId: 2000, categoryName: "Movies", publishDate: "2026-11-16T09:00:00Z", downloadVolumeFactor: 1, uploadVolumeFactor: 1, guid,
  }
}

const search = { query: "Sample Film", type: "movies" as const, indexerIds: [1, 2, 3], params: {} }

describe("search runs", () => {
  it("gives each run its own id, and asks only the missing indexers past the cache on a retry", () => {
    const base: TorznabSearchResponse = { results: [], total: 0 }
    const first = newRun(search)
    const retry = newRun(search, { indexerIds: [3], base })

    expect(retry.id).toBeGreaterThan(first.id)
    expect(runIndexerIds(first)).toEqual([1, 2, 3])
    expect(runIndexerIds(retry)).toEqual([3])
    expect(runRequest(retry)).toEqual({ ...search, indexerIds: [3], bypassCache: true })
    expect(runRequest(first)).toBe(search)
  })

  it("keeps the results of the indexers that answered and replaces those of the indexers asked again", () => {
    const base: TorznabSearchResponse = { results: [result(1, "a"), result(3, "old")], total: 2, partial: true, jobId: 7, cache: { hit: true, scope: "general", source: "cache", cachedAt: "", expiresAt: "" } }
    const next: TorznabSearchResponse = { results: [result(3, "new")], total: 1, partial: false, jobId: 9 }

    const merged = mergeRetry(base, next, [3])

    expect(merged.results.map(each => each.guid)).toEqual(["a", "new"])
    expect(merged).toMatchObject({ total: 2, partial: false, jobId: 9, cache: base.cache })
  })

  it("keeps the answer incomplete while an indexer that was not asked again is still missing", () => {
    const base: TorznabSearchResponse = { results: [result(1, "a")], total: 1, partial: true, missingIndexerIds: [2, 3], jobId: 7 }
    const next: TorznabSearchResponse = { results: [result(3, "new")], total: 1, jobId: 9 }

    expect(mergeRetry(base, next, [3])).toMatchObject({ partial: true, missingIndexerIds: [2] })
    expect(mergeRetry({ ...base, missingIndexerIds: [3] }, next, [3])).toMatchObject({ partial: false, missingIndexerIds: [] })
    expect(mergeRetry(base, { ...next, partial: true, missingIndexerIds: [3] }, [3])).toMatchObject({ partial: true, missingIndexerIds: [2, 3] })
  })

  it("keeps the missing indexers of the search while the retry still streams, since a batch is not the whole answer", () => {
    const base: TorznabSearchResponse = { results: [result(1, "a")], total: 1, partial: true, missingIndexerIds: [3], jobId: 7 }
    const batch: TorznabSearchResponse = { results: [result(3, "new")], total: 1 }

    expect(mergeRetry(base, batch, [3], true)).toMatchObject({ total: 2, partial: true, missingIndexerIds: [3], jobId: 7 })
  })
})

describe("added results", () => {
  it("names each instance a result went to, and reports only the results that changed", () => {
    const keyByUrl = new Map([["u1", "k1"], ["u2", "k2"]])
    const once = markAdded(new Map(), ["u1", "u2", "unknown"], keyByUrl, "Stub 1")
    const twice = markAdded(once, ["u1"], keyByUrl, "Stub 2")

    expect(Object.fromEntries(twice)).toEqual({ k1: ["Stub 1", "Stub 2"], k2: ["Stub 1"] })
    expect(newlyAdded(once, twice)).toEqual(new Set(["k1"]))
    expect(markAdded(twice, ["u1"], keyByUrl, "Stub 1").get("k1")).toBe(twice.get("k1"))
  })
})
