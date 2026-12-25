/*
 * Copyright (c) 2026, s0up and the autobrr contributors.
 * SPDX-License-Identifier: GPL-2.0-or-later
 */

import { api } from "@/lib/api"
import type { CrossSeedRun } from "@/types"
import { useMutation, useMutationState, useQueryClient, type UseMutationOptions } from "@tanstack/react-query"

import { invalidateRssRunList, LIBRARY_RUN_NOW_KEY, RSS_RUN_NOW_KEY } from "./queries"
import type { RunFacts, RunTrigger } from "./run-facts"

export interface RunNowRequest {
  dryRun?: boolean
}

type RunNowHandlers = Pick<UseMutationOptions<CrossSeedRun, Error, RunNowRequest>, "onSuccess" | "onError">

export function useRssRunNow(handlers: RunNowHandlers) {
  const client = useQueryClient()
  return useMutation({
    mutationKey: RSS_RUN_NOW_KEY,
    mutationFn: (request: RunNowRequest) => api.triggerCrossSeedRun(request),
    ...handlers,
    onSettled: (_run, error) => {
      const refreshed = invalidateRssRunList(client)
      return error ? undefined : refreshed
    },
  })
}

function asksDryRun(request: unknown): boolean {
  return typeof request === "object" && request !== null && "dryRun" in request && request.dryRun === true
}

function startingRun(submittedAt: number, trigger: RunTrigger, dryRun: boolean, total?: number): RunFacts {
  return {
    id: 0,
    startedAt: new Date(submittedAt).toISOString(),
    trigger,
    dryRun,
    status: "running",
    counts: { added: 0, exists: 0, skipped: 0, stranded: 0, failed: 0 },
    reasonCounts: {},
    checked: 0,
    total,
    resultsKept: true,
  }
}

export function usePendingRssRun(): RunFacts | undefined {
  const pending = useMutationState({
    filters: { mutationKey: RSS_RUN_NOW_KEY, status: "pending" },
    select: ({ state }) => startingRun(state.submittedAt, "manual", asksDryRun(state.variables)),
  })
  return pending.at(-1)
}

export function libraryRunNowKey(trigger: RunTrigger) {
  return [...LIBRARY_RUN_NOW_KEY, trigger] as const
}

function triggerOf(key: readonly unknown[] | undefined): RunTrigger {
  return key?.at(-1) === "scheduled" ? "scheduled" : "manual"
}

function runsOn(instanceIds: unknown, instanceId: number | undefined): boolean {
  return instanceId === undefined || (Array.isArray(instanceIds) && instanceIds.includes(instanceId))
}

export function usePendingLibraryRun(instanceId: number | undefined): RunFacts | undefined {
  const pending = useMutationState({
    filters: { mutationKey: LIBRARY_RUN_NOW_KEY, status: "pending", predicate: mutation => runsOn(mutation.options.meta?.instanceIds, instanceId) },
    select: ({ state, options }) => startingRun(state.submittedAt, triggerOf(options.mutationKey), false, 0),
  })
  return pending.at(-1)
}
