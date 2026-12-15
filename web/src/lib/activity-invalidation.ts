/*
 * Copyright (c) 2025-2026, s0up and the autobrr contributors.
 * SPDX-License-Identifier: GPL-2.0-or-later
 */

import type { InfiniteData, Query, QueryClient, QueryKey } from "@tanstack/react-query"
import type { ActivityEvent, ActivityEventKind, CrossSeedRunResultsPage } from "@/types"

const RSS_RUN_LIST: QueryKey = ["cross-seed", "runs", "list"]
const RSS_RUN_LIVE: QueryKey = ["cross-seed", "runs", "live"]
const RSS_RUN_RESULTS: QueryKey = ["cross-seed", "runs", "results"]
const LIBRARY_RUN_LIST: QueryKey = ["cross-seed", "search-runs", "list"]
const LIBRARY_RUN_LIVE: QueryKey = ["cross-seed", "search-runs", "live"]
const LIBRARY_RUN_RESULTS: QueryKey = ["cross-seed", "search-runs", "results"]

const RUN_HISTORY: Record<string, { list: QueryKey; live: QueryKey; results: QueryKey }> = {
  rss: { list: RSS_RUN_LIST, live: RSS_RUN_LIVE, results: RSS_RUN_RESULTS },
  library: { list: LIBRARY_RUN_LIST, live: LIBRARY_RUN_LIVE, results: LIBRARY_RUN_RESULTS },
}

function runHistoryKeys(resourceId: string | undefined): QueryKey[] {
  const [kind, id, change] = resourceId?.split(":") ?? []
  const runId = Number(id)
  const keys = kind && Object.hasOwn(RUN_HISTORY, kind) ? RUN_HISTORY[kind] : undefined
  if (keys && id && Number.isSafeInteger(runId)) {
    if (change === "recheck") return [keys.list, [...keys.results, runId]]
    return [[...keys.live, runId]]
  }
  return [RSS_RUN_LIST, RSS_RUN_LIVE, LIBRARY_RUN_LIST, LIBRARY_RUN_LIVE]
}

const ACTIVITY_REFRESH: Record<ActivityEventKind, (event: ActivityEvent) => QueryKey[]> = {
  "backup.run": ({ instanceId: id }) => [id ? ["instance-backups", id] : ["instance-backups"], ["nav-status"]],
  "dirscan.run": ({ resourceId }) => resourceId ? [["dir-scan", "directory", Number(resourceId)]] : [["dir-scan"]],
  "orphanscan.run": ({ instanceId: id }) => id ? [["orphan-scan", id]] : [["orphan-scan"]],
  "discscan.run": ({ instanceId: id }) => id ? [["disc-scans", id]] : [["disc-scans"]],
  "crossseed.status": () => [["cross-seed", "status"], RSS_RUN_LIST, RSS_RUN_LIVE],
  "crossseed.search": ({ instanceId: id }) => [["cross-seed", "search-status"], id ? [...LIBRARY_RUN_LIST, id] : LIBRARY_RUN_LIST, LIBRARY_RUN_LIVE],
  "runhistory.results": ({ resourceId }) => runHistoryKeys(resourceId),
  "reannounce.activity": ({ instanceId: id }) => id ? [["instance-reannounce-activity", id]] : [["instance-reannounce-activity"]],
  "automation.activity": ({ instanceId: id }) => [
    id ? ["automation-activity", id] : ["automation-activity"],
    id ? ["workflow-suggestions", id] : ["workflow-suggestions"],
    ["nav-status"],
  ],
  "indexer.activity": () => [["indexer-activity"]],
  "search.history": () => [["searchHistory"]],
  "tracker.icons": () => [["tracker-icons"]],
  "theme.settings": () => [["theme-settings"]],
  "theme.custom": () => [["custom-themes"]],
  "client.settings": () => [["client-settings"]],
}

export function activityQueryKeys(event: ActivityEvent): QueryKey[] {
  return Object.hasOwn(ACTIVITY_REFRESH, event.kind) ? ACTIVITY_REFRESH[event.kind](event) : []
}

type RunPages = InfiniteData<CrossSeedRunResultsPage, { upTo?: number }>
const pendingRechecks = new WeakSet<Promise<unknown>>()

function invalidateActivityKey(client: QueryClient, queryKey: QueryKey) {
  if (queryKey[2] !== "results") {
    void client.invalidateQueries({ queryKey })
    return
  }
  for (const query of client.getQueryCache().findAll({ queryKey, type: "active" })) {
    const request = query.promise
    if (query.state.fetchStatus === "idle" || !request || pendingRechecks.has(request)) continue
    pendingRechecks.add(request)
    void request.then(() => refreshRecheckingRows(client, query.queryKey), () => {})
  }
  refreshRecheckingRows(client, queryKey)
}

function refreshRecheckingRows(client: QueryClient, queryKey: QueryKey) {
  const filter = {
    queryKey,
    fetchStatus: "idle" as const,
    predicate: (query: Query) => client.getQueryData<RunPages>(query.queryKey)
      ?.pages.some(page => page.results.some(row => row.recheck === "checking")) ?? false,
  }
  client.setQueriesData<RunPages>({ ...filter, type: "active" }, data => {
    const upTo = data?.pages[0]?.upTo
    if (!data || !upTo || data.pageParams[0]?.upTo === upTo) return undefined
    return { ...data, pageParams: [{ ...data.pageParams[0], upTo }, ...data.pageParams.slice(1)] }
  })
  void client.invalidateQueries(filter)
}

export function invalidateForActivity(queryClient: QueryClient, event: ActivityEvent): void {
  for (const queryKey of activityQueryKeys(event)) {
    invalidateActivityKey(queryClient, queryKey)
  }
}

export const ACTIVITY_FEATURE_PREFIXES: QueryKey[] = [
  ["instance-backups"],
  ["dir-scan"],
  ["orphan-scan"],
  ["disc-scans"],
  ["cross-seed", "status"],
  RSS_RUN_LIST,
  RSS_RUN_LIVE,
  RSS_RUN_RESULTS,
  ["cross-seed", "search-status"],
  LIBRARY_RUN_LIST,
  LIBRARY_RUN_LIVE,
  LIBRARY_RUN_RESULTS,
  ["instance-reannounce-activity"],
  ["automation-activity"],
  ["workflow-suggestions"],
  ["indexer-activity"],
  ["searchHistory"],
  ["tracker-icons"],
  ["theme-settings"],
  ["custom-themes"],
  ["client-settings"],
  ["nav-status"],
]

export function invalidateAllActivity(queryClient: QueryClient): void {
  for (const queryKey of ACTIVITY_FEATURE_PREFIXES) {
    invalidateActivityKey(queryClient, queryKey)
  }
}
