/*
 * Copyright (c) 2026, s0up and the autobrr contributors.
 * SPDX-License-Identifier: GPL-2.0-or-later
 */

import { useListFilter, type ListFilterState } from "@/components/kit/use-list-filter"
import type { InstanceReannounceActivity } from "@/types"

export type ReannounceOutcome = InstanceReannounceActivity["outcome"]

export const REANNOUNCE_OUTCOMES = ["succeeded", "failed", "skipped", "started"] as const satisfies readonly ReannounceOutcome[]

export type ReannounceOutcomeFilterState = ListFilterState<ReannounceOutcome>

export function useReannounceOutcomeFilter(instanceId: number): ReannounceOutcomeFilterState {
  return useListFilter(`reannounce-activity:${instanceId}`, REANNOUNCE_OUTCOMES)
}
