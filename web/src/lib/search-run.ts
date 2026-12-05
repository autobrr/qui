/*
 * Copyright (c) 2026, s0up and the autobrr contributors.
 * SPDX-License-Identifier: GPL-2.0-or-later
 */

import { buildSearchRequest, type SubmittedSearch } from "@/lib/search-results"
import type { TorznabSearchResponse } from "@/types"

export interface SearchRun {
  id: number
  search: SubmittedSearch
  retry?: { indexerIds: number[]; base: TorznabSearchResponse }
}

export interface SearchRunResult {
  run: SearchRun
  response: TorznabSearchResponse
}

export const SEARCH_RESULTS_KEY = ["torznab", "search", "results"] as const

export function searchResultsKey(run: SearchRun | null) {
  return [...SEARCH_RESULTS_KEY, run?.id ?? 0, run?.search ?? null] as const
}

let lastRunId = 0

export function newRun(search: SubmittedSearch, retry?: SearchRun["retry"]): SearchRun {
  lastRunId = Math.max(lastRunId + 1, Date.now())
  return retry ? { id: lastRunId, search, retry } : { id: lastRunId, search }
}

export function retryRun(shown: SearchRunResult, indexerIds: number[]): SearchRun {
  const search = { ...shown.run.search, bypassCache: false }
  const request = buildSearchRequest(search)
  const paged = request.limit !== undefined || request.offset !== undefined
  return paged ? newRun(search) : newRun(search, { indexerIds, base: shown.response })
}

export function runIndexerIds(run: SearchRun): number[] {
  return run.retry?.indexerIds ?? run.search.indexerIds
}

export function runRequest(run: SearchRun): SubmittedSearch {
  return run.retry ? { ...run.search, indexerIds: run.retry.indexerIds, bypassCache: true } : run.search
}

export function mergeRetry(base: TorznabSearchResponse, next: TorznabSearchResponse, indexerIds: readonly number[], streaming = false): TorznabSearchResponse {
  const asked = new Set(indexerIds)
  const results = [...base.results.filter(result => !asked.has(result.indexerId)), ...next.results]
  if (streaming) return { ...base, results, total: results.length }
  const merged = { ...base, results, total: results.length, partial: next.partial, jobId: next.jobId }
  if (!base.missingIndexerIds) return merged
  const missingIndexerIds = [...base.missingIndexerIds.filter(id => !asked.has(id)), ...(next.missingIndexerIds ?? [])]
  return { ...merged, partial: missingIndexerIds.length > 0, missingIndexerIds }
}
