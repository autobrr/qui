/*
 * Copyright (c) 2025-2026, s0up and the autobrr contributors.
 * SPDX-License-Identifier: GPL-2.0-or-later
 */

import { useIsMutating, useQuery } from "@tanstack/react-query"

import { useExperimentalFeature } from "@/hooks/useExperimentalFeature"
import { api } from "@/lib/api"

export const PROBLEM_REPORTS_SWITCH_KEY = ["problem-reports", "switch"] as const

export function useProblemReportsAvailable(): boolean {
  const featureOn = useExperimentalFeature("problemReports")
  const { data } = useQuery({
    queryKey: ["application-info"],
    queryFn: () => api.getApplicationInfo(),
    staleTime: 30 * 1000,
    enabled: featureOn,
  })
  const saving = useIsMutating({ mutationKey: PROBLEM_REPORTS_SWITCH_KEY }) > 0
  return featureOn && data?.problemReports === true && !saving
}
