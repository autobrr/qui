/*
 * Copyright (c) 2026, s0up and the autobrr contributors.
 * SPDX-License-Identifier: GPL-2.0-or-later
 */

import { describe, expect, it } from "vitest"

import type { CrossSeedSearchSource, LibraryRunListItem } from "@/types"

import { libraryRunFacts, runErrorBesideOutages } from "../run-facts"

const cause = "failed to decrypt password; instance will be unavailable until password is re-entered via web UI"
const shared = "torznab failed, only RED/OPS searched: Rig A: timeout; Rig B: status 503"

function lost(instanceId: number, instanceName: string, more?: Partial<CrossSeedSearchSource>): CrossSeedSearchSource {
  return {
    instanceId, instanceName, state: "unavailable", totalTorrents: 0, processed: 0, torrentsWithCrossSeeds: 0, crossSeedsAdded: 0,
    torrentsFailed: 0, torrentsSkipped: 0, waitingTorrents: 0, reasonCounts: {},
    unavailableInstanceId: instanceId, unavailableInstanceName: instanceName, unavailableCause: cause, ...more,
  }
}

function errorOf(errorMessage: string, sources: CrossSeedSearchSource[]): string {
  const counts = { added: 0, exists: 0, skipped: 0, stranded: 0, failed: 0 }
  const run: LibraryRunListItem = {
    id: 9, kind: "scheduled", status: "partial", errorMessage, startedAt: "2026-12-05T00:00:00Z", createdAt: "2026-12-05T00:00:00Z",
    totalTorrents: 0, processed: 0, torrentsWithCrossSeeds: 0, crossSeedsAdded: 0, torrentsFailed: 0, torrentsSkipped: 0,
    filters: { categories: [], tags: [] }, indexerIds: [], intervalSeconds: 60, cooldownMinutes: 720,
    resultsKept: true, counts, reasonCounts: {}, sources,
  }
  return runErrorBesideOutages(libraryRunFacts(run))
}

describe("runErrorBesideOutages", () => {
  it.each<[string, string, CrossSeedSearchSource[]]>([
    ["an instance that was not searched", `Movies was not searched: ${cause}. Its torrents wait for the next run`, [lost(1, "Movies")]],
    ["an interrupted instance with nothing left", `Movies was interrupted: ${cause}`, [lost(1, "Movies", { state: "interrupted" })]],
    ["an interrupted instance with one torrent left", `Movies was interrupted: ${cause}. 1 of its 3 torrents waits for the next run`, [lost(1, "Movies", { state: "interrupted" })]],
    ["an interrupted instance with more torrents left", `Movies was interrupted: ${cause}. 2 of its 3 torrents wait for the next run`, [lost(1, "Movies", { state: "interrupted" })]],
    [
      "an instance that lost its Cross-seed instance",
      `Movies was interrupted because Seeds; spare is unavailable: ${cause}. 2 of its 3 torrents wait for the next run`,
      [lost(1, "Movies", { state: "interrupted", unavailableInstanceId: 3, unavailableInstanceName: "Seeds; spare" })],
    ],
    [
      "instances whose names contain each other",
      `Movies was not searched: ${cause}. Its torrents wait for the next run; Movies 4K was not searched: ${cause}. Its torrents wait for the next run; TV; Movies was not searched: ${cause}. Its torrents wait for the next run`,
      [lost(1, "Movies"), lost(2, "Movies 4K"), lost(3, "TV; Movies")],
    ],
    [
      "two instances with one name, where one cause starts with the other",
      "Movies was interrupted: refused; Movies was interrupted: refused; try later",
      [lost(1, "Movies", { state: "interrupted", unavailableCause: "refused" }), lost(2, "Movies", { state: "interrupted", unavailableCause: "refused; try later" })],
    ],
  ])("removes the whole outage of %s, and keeps the problems of the whole run around it", (_, outage, sources) => {
    expect(errorOf(outage, sources)).toBe("")
    expect(errorOf(`${outage}; ${shared}`, sources)).toBe(shared)
    expect(errorOf(`context deadline exceeded; ${outage}; ${shared}`, sources)).toBe(`context deadline exceeded; ${shared}`)
  })

  it("keeps a problem of the whole run that names a lost instance and its cause", () => {
    const problem = `failed to save the last results of Movies; Movies 4K: ${cause}`
    expect(errorOf(`${problem}; Movies was not searched: ${cause}. Its torrents wait for the next run`, [lost(1, "Movies")])).toBe(problem)
  })
})
