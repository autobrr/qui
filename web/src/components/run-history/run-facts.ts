/*
 * Copyright (c) 2026, s0up and the autobrr contributors.
 * SPDX-License-Identifier: GPL-2.0-or-later
 */

import type { CrossSeedGazelleSiteSummary, CrossSeedResultClass, CrossSeedResultClassCounts, CrossSeedResultReasonCounts, CrossSeedRun, CrossSeedRunCounts, CrossSeedRunListItem, CrossSeedRunResult, CrossSeedSearchFilters, CrossSeedSearchRun, CrossSeedSearchSource, LibraryRunListItem } from "@/types"

export type RunTrigger = "scheduled" | "manual"

export interface LibraryRunDetails {
  filters: CrossSeedSearchFilters
  gazelleSummary: CrossSeedGazelleSiteSummary[]
  searchLimit?: number
  waitingTorrents: number
  instanceId?: number
  sources: CrossSeedSearchSource[]
  source?: CrossSeedSearchSource
  outages: CrossSeedSearchSource[]
}

export interface RunFacts extends CrossSeedRunCounts {
  id: number
  startedAt: string
  trigger: RunTrigger
  dryRun: boolean
  status: CrossSeedRun["status"] | CrossSeedSearchRun["status"]
  checked: number
  total?: number
  error?: string
  resultsKept: boolean
  resultsInstanceId?: number
  library?: LibraryRunDetails
}

export function rssRunFacts(run: CrossSeedRunListItem): RunFacts {
  return {
    id: run.id,
    startedAt: run.startedAt,
    trigger: run.mode === "auto" ? "scheduled" : "manual",
    dryRun: run.dryRun,
    status: run.status,
    counts: run.counts,
    reasonCounts: run.reasonCounts,
    recheckCounts: run.recheckCounts,
    checked: run.totalFeedItems,
    error: run.errorMessage || undefined,
    resultsKept: run.resultsKept,
  }
}

export function libraryRunFacts(run: LibraryRunListItem, instanceId?: number): RunFacts {
  const source = run.sources?.find(candidate => candidate.instanceId === instanceId)
  return {
    id: run.id,
    startedAt: run.startedAt,
    trigger: run.kind,
    dryRun: false,
    status: run.status,
    counts: run.counts,
    reasonCounts: run.reasonCounts,
    recheckCounts: run.recheckCounts,
    checked: run.processed,
    total: run.totalTorrents,
    error: run.status === "canceled" ? undefined : run.errorMessage || undefined,
    resultsKept: run.resultsKept,
    resultsInstanceId: source?.instanceId,
    library: {
      filters: run.filters,
      gazelleSummary: run.gazelleSummary ?? [],
      searchLimit: run.searchLimit,
      waitingTorrents: run.waitingTorrents ?? 0,
      instanceId: run.instanceId,
      sources: source ? [] : run.sources ?? [],
      source,
      outages: run.sources?.filter(({ unavailableCause }) => unavailableCause) ?? [],
    },
  }
}

export function withCurrentInstance(source: CrossSeedSearchSource, currentInstanceId: number | undefined): CrossSeedSearchSource {
  return source.state === "searching" && source.instanceId !== currentInstanceId ? { ...source, state: "pending" } : source
}

export function runWithCurrentInstance(facts: RunFacts, currentInstanceId: number | undefined): RunFacts {
  if (!facts.library || !isRunning(facts)) return facts
  const { source, sources } = facts.library
  return {
    ...facts,
    library: {
      ...facts.library,
      source: source && withCurrentInstance(source, currentInstanceId),
      sources: sources.map(candidate => withCurrentInstance(candidate, currentInstanceId)),
    },
  }
}

const WAITING_TORRENTS = String.raw`(?:\. (?:Its torrents wait|\d+ of its \d+ torrents waits?) for the next run)?`

function serverOutageText(source: CrossSeedSearchSource): string {
  const happened = source.state === "unavailable" ? "was not searched" : "was interrupted"
  const because = source.unavailableInstanceId === source.instanceId ? "" : ` because ${source.unavailableInstanceName} is unavailable`
  return `${source.instanceName} ${happened}${because}: ${source.unavailableCause}`
}

export function runErrorBesideOutages(facts: RunFacts): string {
  const error = facts.error ?? ""
  const outages = facts.library?.outages ?? []
  if (outages.length === 0) return error
  const longestFirst = outages.map(serverOutageText).sort((a, b) => b.length - a.length)
  const anyOutage = longestFirst.map(text => text.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")).join("|")
  return error.replace(new RegExp(`(?:^|; )(?:${anyOutage})${WAITING_TORRENTS}(?=; |$)`, "g"), "").replace(/^; /, "")
}

export const WOULD_ADD = "would_add"

export type OutcomePart = { kind: "added" | "wouldAdd" | "failed" | "stranded" | "seeding" | "incomplete" | "checking" | "unavailable"; count: number }

export type RunOutcome =
  | { kind: "quiet" }
  | { kind: "failed"; parts: OutcomePart[] }
  | { kind: "running"; parts: OutcomePart[] }
  | { kind: "canceled"; parts: OutcomePart[] }
  | { kind: "warnings"; parts: OutcomePart[] }
  | { kind: "source"; state: CrossSeedSearchSource["state"]; parts: OutcomePart[] }
  | { kind: "counts"; parts: OutcomePart[] }

export function wouldAddCount(reasonCounts: CrossSeedResultReasonCounts): number {
  return reasonCounts.skipped?.[WOULD_ADD] ?? 0
}

function outcomeParts(facts: RunFacts): OutcomePart[] {
  const checks = facts.recheckCounts
  const parts: OutcomePart[] = [
    { kind: "added", count: facts.counts.added },
    { kind: "seeding", count: checks?.seeding ?? 0 },
    { kind: "incomplete", count: (checks?.incomplete ?? 0) + (checks?.over_budget ?? 0) + (checks?.mismatch ?? 0) },
    { kind: "checking", count: checks?.checking ?? 0 },
    { kind: "unavailable", count: checks?.unavailable ?? 0 },
    { kind: "wouldAdd", count: facts.dryRun ? wouldAddCount(facts.reasonCounts) : 0 },
    { kind: "failed", count: facts.counts.failed },
    { kind: "stranded", count: facts.counts.stranded },
  ]
  return parts.filter(part => part.count > 0)
}

export function isRunning(facts: Pick<RunFacts, "status">): boolean {
  return facts.status === "pending" || facts.status === "running"
}

export function runOutcome(facts: RunFacts): RunOutcome {
  const parts = outcomeParts(facts)
  const source = facts.library?.source
  if (source && !(source.state === "stopped" && facts.status === "canceled")) {
    if (source.state !== "completed") return { kind: "source", state: source.state, parts }
    return parts.length > 0 ? { kind: "counts", parts } : { kind: "quiet" }
  }
  switch (facts.status) {
    case "pending":
    case "running":
      return { kind: "running", parts }
    case "failed":
      return parts.length > 0 && !facts.error ? { kind: "counts", parts } : { kind: "failed", parts }
    case "canceled":
      return { kind: "canceled", parts }
    case "partial":
      if (facts.library) return { kind: "warnings", parts }
      return parts.length > 0 ? { kind: "counts", parts } : { kind: "quiet" }
    case "success":
      return parts.length > 0 ? { kind: "counts", parts } : { kind: "quiet" }
  }
}

export function isFolded(result: Pick<CrossSeedRunResult, "class" | "reason">): boolean {
  return result.class === "skipped" && result.reason !== WOULD_ADD
}

export function foldedCount(counts: CrossSeedResultClassCounts, reasonCounts: CrossSeedResultReasonCounts): number {
  return Math.max(0, counts.skipped - wouldAddCount(reasonCounts))
}

export function foldedOf(reasonCounts: CrossSeedResultReasonCounts): number {
  return foldedReasons(reasonCounts).reduce((sum, { count }) => sum + count, 0)
}

export function unfoldedCount(counts: CrossSeedResultClassCounts, reasonCounts: CrossSeedResultReasonCounts): number {
  return totalCount(counts) - foldedCount(counts, reasonCounts)
}

export function totalCount(counts: CrossSeedResultClassCounts): number {
  return counts.added + counts.exists + counts.skipped + counts.stranded + counts.failed
}

export interface FoldedReason {
  reason: string
  count: number
}

export function foldedReasons(reasonCounts: CrossSeedResultReasonCounts): FoldedReason[] {
  return Object.entries(reasonCounts.skipped ?? {})
    .filter(([reason, count]) => reason !== WOULD_ADD && count > 0)
    .map(([reason, count]) => ({ reason, count }))
    .sort((a, b) => b.count - a.count || a.reason.localeCompare(b.reason))
}

export const RESULT_CLASSES = ["added", "failed", "stranded", "exists", "skipped"] as const satisfies readonly CrossSeedResultClass[]

export function shownResultClasses(counts: CrossSeedResultClassCounts, picked: string): CrossSeedResultClass[] {
  return RESULT_CLASSES.filter(resultClass => {
    if (resultClass === picked) return true
    switch (resultClass) {
      case "added":
      case "failed":
      case "skipped":
        return true
      case "stranded":
      case "exists":
        return counts[resultClass] > 0
    }
  })
}
