/*
 * Copyright (c) 2026, s0up and the autobrr contributors.
 * SPDX-License-Identifier: GPL-2.0-or-later
 */

import { CROSS_SEED_RUN_LIST_KEY, CROSS_SEED_RUN_LIVE_KEY, CROSS_SEED_RUNS_KEY } from "@/hooks/useCrossSeedSettings"
import { api } from "@/lib/api"
import type { CrossSeedResultClass, CrossSeedRunFilter, CrossSeedRunList, CrossSeedRunResultsPage } from "@/types"
import { readListFilter } from "@/components/kit/use-list-filter"
import { infiniteQueryOptions, keepPreviousData, queryOptions, skipToken, type InfiniteData, type QueryClient } from "@tanstack/react-query"

import { foldedOf, isFolded, unfoldedCount } from "./run-facts"

export const FIRST_RUNS = 10
export const OLDER_RUNS = 20
export const RESULTS_PAGE = 100

export const RSS_RUN_FILTER_ID = "cross-seed-rss-runs"
export const RSS_RUN_FILTERS = ["added", "failed"] as const satisfies readonly CrossSeedRunFilter[]

export const RSS_RUN_NOW_KEY = ["cross-seed", "run-now"] as const

export function invalidateRssRunList(client: QueryClient) {
  return client.invalidateQueries({ queryKey: CROSS_SEED_RUN_LIST_KEY })
}

export function prefetchRssRunList(client: QueryClient) {
  return client.prefetchInfiniteQuery(rssRunListQuery(readListFilter(RSS_RUN_FILTER_ID, RSS_RUN_FILTERS)))
}

export function rssRunListQuery(filter: CrossSeedRunFilter) {
  return infiniteQueryOptions({
    queryKey: [...CROSS_SEED_RUN_LIST_KEY, filter] as const,
    queryFn: ({ pageParam }) => api.listCrossSeedRuns({ limit: pageParam === 0 ? FIRST_RUNS : OLDER_RUNS, offset: pageParam, filter }),
    initialPageParam: 0,
    getNextPageParam: (lastPage: CrossSeedRunList, pages: CrossSeedRunList[]) => {
      if (!lastPage.hasOlder) return undefined
      return pages.reduce((sum, page) => sum + page.runs.length, 0)
    },
    placeholderData: keepPreviousData,
    refetchOnWindowFocus: true,
  })
}

function withDisplacedRuns(filter: CrossSeedRunFilter, first: CrossSeedRunList, shown: CrossSeedRunList | undefined): CrossSeedRunList {
  const listed = new Set(first.runs.map(run => run.id))
  const displaced = shown?.runs.filter(run => !listed.has(run.id)) ?? []
  if (displaced.length === 0) return first
  const runs = [...first.runs, ...displaced]
  return { ...first, runs, hasOlder: runs.length < first.filterCounts[filter] }
}

export function runningRunHeadQuery(client: QueryClient, filter: CrossSeedRunFilter, runId: number | undefined) {
  return queryOptions({
    queryKey: [...CROSS_SEED_RUN_LIVE_KEY, runId ?? -1, "list", filter] as const,
    queryFn: runId === undefined ? skipToken : async ({ signal }) => {
      const first = await api.listCrossSeedRuns({ limit: FIRST_RUNS, offset: 0, filter })
      if (signal.aborted) return first
      client.setQueryData(rssRunListQuery(filter).queryKey, data => data && { ...data, pages: [withDisplacedRuns(filter, first, data.pages[0]), ...data.pages.slice(1)] })
      return first
    },
    staleTime: 0,
    refetchOnWindowFocus: false,
  })
}

export type ResultView =
  | { kind: "unfolded"; search: string }
  | { kind: "class"; resultClass: CrossSeedResultClass; reason?: string; search: string }

export interface RunResultsRequest {
  runId: number
  live: boolean
  view: ResultView
  unfoldedHint: number
}

interface Cursor {
  offset: number
  limit: number
  upTo?: number
}

function firstLimit({ view, unfoldedHint }: RunResultsRequest): number {
  return view.kind === "unfolded" ? Math.min(RESULTS_PAGE, Math.max(1, unfoldedHint)) : RESULTS_PAGE
}

function viewKey(view: ResultView) {
  return view.kind === "unfolded" ? ["unfolded", view.search] as const : [view.resultClass, view.reason ?? "", view.search] as const
}

export function shownResults(view: ResultView, pages: readonly CrossSeedRunResultsPage[]) {
  const loaded = pages.flatMap(page => page.results)
  if (view.kind === "class") return loaded
  const end = loaded.findIndex(isFolded)
  return end === -1 ? loaded : loaded.slice(0, end)
}

function hasMore(view: ResultView, pages: readonly CrossSeedRunResultsPage[], lastPage: CrossSeedRunResultsPage, limit: number): boolean {
  const loaded = pages.reduce((sum, page) => sum + page.results.length, 0)
  if (lastPage.results.length < limit || loaded >= lastPage.total) return false
  if (view.kind === "class") return true
  if (lastPage.results.some(isFolded)) return false
  return loaded < unfoldedCount(pages[0].classCounts, pages[0].reasonCounts)
}

function sameFilter(a: readonly unknown[], b: readonly unknown[]): boolean {
  return a.length === b.length && a.slice(0, -1).every((part, index) => part === b[index])
}

function resultsKey({ runId, live, view }: Pick<RunResultsRequest, "runId" | "live" | "view">) {
  return [...CROSS_SEED_RUNS_KEY, runId, "results", live ? "live" : "done", ...viewKey(view)] as const
}

export function runResultsQuery(request: RunResultsRequest) {
  const { runId, view } = request
  const first: Cursor = { offset: 0, limit: firstLimit(request) }
  const queryKey = resultsKey(request)
  return infiniteQueryOptions({
    queryKey,
    queryFn: ({ pageParam }) => api.listCrossSeedRunResults(runId, {
      limit: pageParam.limit,
      offset: pageParam.offset,
      upTo: pageParam.upTo,
      class: view.kind === "class" ? view.resultClass : undefined,
      reason: view.kind === "class" ? view.reason : undefined,
      q: view.search || undefined,
    }),
    initialPageParam: first,
    getNextPageParam: (lastPage, pages, lastParam): Cursor | undefined => {
      if (!hasMore(view, pages, lastPage, lastParam.limit)) return undefined
      return { offset: pages.reduce((sum, page) => sum + page.results.length, 0), limit: RESULTS_PAGE, upTo: pages[0].upTo }
    },
    placeholderData: (previous, previousQuery) => previousQuery && sameFilter(previousQuery.queryKey, queryKey) ? previous : undefined,
    refetchOnReconnect: false,
  })
}

export function newResultsQuery(runId: number, view: ResultView, shown: CrossSeedRunResultsPage | undefined) {
  return queryOptions({
    queryKey: [...CROSS_SEED_RUN_LIVE_KEY, runId, ...viewKey(view), shown?.upTo ?? -1] as const,
    queryFn: shown ? () => api.listCrossSeedRunResults(runId, {
      limit: 1,
      upTo: shown.upTo || undefined,
      class: view.kind === "class" ? view.resultClass : undefined,
      reason: view.kind === "class" ? view.reason : undefined,
      q: view.search || undefined,
    }) : skipToken,
    initialData: shown,
    staleTime: 0,
    refetchOnWindowFocus: true,
  })
}

export function newResultCount(view: ResultView, shownUpTo: number, latest: CrossSeedRunResultsPage): number {
  if (shownUpTo === 0) {
    return view.kind === "unfolded" ? unfoldedCount(latest.classCounts, latest.reasonCounts) : latest.total
  }
  return view.kind === "unfolded" ? latest.newResults - foldedOf(latest.newReasonCounts) : latest.newResults
}

export function showNewResults(client: QueryClient, request: Pick<RunResultsRequest, "runId" | "live" | "view">) {
  const queryKey = resultsKey(request)
  client.setQueryData<InfiniteData<CrossSeedRunResultsPage, Cursor>>(queryKey, data => data && {
    pages: data.pages.slice(0, 1),
    pageParams: [{ offset: 0, limit: RESULTS_PAGE }],
  })
  return client.refetchQueries({ queryKey, exact: true })
}
