/*
 * Copyright (c) 2026, s0up and the autobrr contributors.
 * SPDX-License-Identifier: GPL-2.0-or-later
 */

import { queryOptions, useQueryClient } from "@tanstack/react-query"

import { isReportsOff, refreshWhenReportsOff } from "@/components/problem-reports/reports-off"
import { useProblemReportsAvailable } from "@/hooks/useProblemReportsAvailable"
import { api } from "@/lib/api"
import { WARM_STALE_MS } from "@/lib/query-client"
import type { ProblemReportSubject } from "@/types"

const MENU_SUBJECT: ProblemReportSubject = { startedFrom: "menu" }

function factsSearchKey(subject: ProblemReportSubject) {
  if (subject.startedFrom !== "search") return null
  const { instanceId, hash, pick, findIndividualEpisodes } = subject.search
  return { instanceId, hash, pick, findIndividualEpisodes }
}

export function problemReportFactsQuery(subject: ProblemReportSubject = MENU_SUBJECT) {
  return queryOptions({
    queryKey: ["problem-reports", "facts", subject.startedFrom, factsSearchKey(subject)],
    queryFn: async ({ client }) => {
      try {
        return await api.getProblemReportFacts(subject)
      } catch (error) {
        refreshWhenReportsOff(client, error)
        throw error
      }
    },
    gcTime: 30_000,
    retry: (failures, error) => !isReportsOff(error) && failures < 3,
  })
}

export function useWarmProblemReport(): () => void {
  const queryClient = useQueryClient()
  const available = useProblemReportsAvailable()
  return () => {
    if (available) void queryClient.prefetchQuery({ ...problemReportFactsQuery(), staleTime: WARM_STALE_MS })
  }
}
