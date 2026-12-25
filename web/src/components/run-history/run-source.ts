/*
 * Copyright (c) 2026, s0up and the autobrr contributors.
 * SPDX-License-Identifier: GPL-2.0-or-later
 */

import {
  CROSS_SEED_RUN_LIST_KEY,
  CROSS_SEED_RUN_LIVE_KEY,
  CROSS_SEED_RUNS_KEY,
  LIBRARY_RUN_LIST_KEY,
  LIBRARY_RUN_LIVE_KEY,
  LIBRARY_RUNS_KEY
} from "@/hooks/useCrossSeedSettings"
import { api } from "@/lib/api"
import type { CrossSeedRunFilter, CrossSeedRunResultsPage, RunList, RunListParams, RunResultsParams } from "@/types"

import { libraryRunFacts, rssRunFacts, type RunFacts } from "./run-facts"

export type RunKind = "rss" | "library"

export interface RunSource {
  kind: RunKind
  filterId: string
  runsKey: readonly unknown[]
  listKey: readonly unknown[]
  liveKey: readonly unknown[]
  scope: readonly unknown[]
  resultsScope: readonly unknown[]
  listRuns: (params: RunListParams) => Promise<RunList<RunFacts>>
  listResults: (runId: number, params: RunResultsParams) => Promise<CrossSeedRunResultsPage>
}

export const RUN_FILTERS = ["added", "failed"] as const satisfies readonly CrossSeedRunFilter[]

function factsOf<Run>(list: RunList<Run>, facts: (run: Run) => RunFacts): RunList<RunFacts> {
  return {
    ...list,
    runs: list.runs.map(facts),
    summary: { ...list.summary, lastRun: list.summary.lastRun ? facts(list.summary.lastRun) : null },
  }
}

export const rssRunSource: RunSource = {
  kind: "rss",
  filterId: "cross-seed-rss-runs",
  runsKey: CROSS_SEED_RUNS_KEY,
  listKey: CROSS_SEED_RUN_LIST_KEY,
  liveKey: CROSS_SEED_RUN_LIVE_KEY,
  scope: [],
  resultsScope: [],
  listRuns: async params => factsOf(await api.listCrossSeedRuns(params), rssRunFacts),
  listResults: (runId, params) => api.listCrossSeedRunResults(runId, params),
}

export function libraryRunSource(instanceId: number, ownResults: boolean): RunSource {
  return {
    kind: "library",
    filterId: "cross-seed-library-runs",
    runsKey: LIBRARY_RUNS_KEY,
    listKey: [...LIBRARY_RUN_LIST_KEY, instanceId],
    liveKey: LIBRARY_RUN_LIVE_KEY,
    scope: [instanceId],
    resultsScope: ownResults ? [instanceId] : [],
    listRuns: async params => factsOf(await api.listCrossSeedSearchRuns(instanceId, params), libraryRunFacts),
    listResults: (runId, params) => api.listCrossSeedSearchRunResults(runId, ownResults ? { ...params, instanceId } : params),
  }
}
