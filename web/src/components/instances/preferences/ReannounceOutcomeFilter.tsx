/*
 * Copyright (c) 2026, s0up and the autobrr contributors.
 * SPDX-License-Identifier: GPL-2.0-or-later
 */

import { ListFilter } from "@/components/kit/ListFilter"
import type { InstanceReannounceActivity } from "@/types"
import type { ReactNode } from "react"
import { useTranslation } from "react-i18next"

import { REANNOUNCE_OUTCOMES, type ReannounceOutcome, type ReannounceOutcomeFilterState } from "./use-reannounce-outcome-filter"

const OUTCOME_LABEL_KEYS = {
  succeeded: "preferences.reannounceOverview.outcomes.succeeded",
  failed: "preferences.reannounceOverview.outcomes.failed",
  skipped: "preferences.reannounceOverview.outcomes.skipped",
  started: "preferences.reannounceOverview.outcomes.started",
} as const satisfies Record<ReannounceOutcome, string>

interface ReannounceOutcomeFilterProps {
  filter: ReannounceOutcomeFilterState
  events: readonly InstanceReannounceActivity[]
  children?: ReactNode
}

export function ReannounceOutcomeFilter({ filter, events, children }: ReannounceOutcomeFilterProps) {
  const { t } = useTranslation("instances")
  const counts = { succeeded: 0, failed: 0, skipped: 0, started: 0 }
  for (const event of events) counts[event.outcome]++

  return (
    <ListFilter
      filter={filter}
      label={t("preferences.reannounceOverview.outcomeFilter")}
      options={REANNOUNCE_OUTCOMES.map(value => ({ value, label: t(OUTCOME_LABEL_KEYS[value]), count: counts[value] }))}
    >
      {children}
    </ListFilter>
  )
}
