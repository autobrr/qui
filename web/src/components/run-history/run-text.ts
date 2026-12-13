/*
 * Copyright (c) 2026, s0up and the autobrr contributors.
 * SPDX-License-Identifier: GPL-2.0-or-later
 */

import { useMemo } from "react"
import { useTranslation } from "react-i18next"

import { runOutcome, type OutcomePart, type RunFacts, type RunTrigger } from "./run-facts"

const TRIGGER_KEY: Record<RunTrigger, string> = {
  scheduled: "runHistory.trigger.scheduled",
  manual: "runHistory.trigger.manual",
}

const PART_KEY: Record<OutcomePart["kind"], string> = {
  added: "runHistory.outcome.added",
  wouldAdd: "runHistory.outcome.wouldAdd",
  seeding: "runHistory.outcome.seeding",
  incomplete: "runHistory.outcome.incomplete",
  checking: "runHistory.outcome.checking",
  unavailable: "runHistory.outcome.unavailable",
  failed: "runHistory.outcome.failedCount",
  stranded: "runHistory.outcome.stranded",
}

export function useRunText() {
  const { t } = useTranslation("crossseed")
  const part = (value: OutcomePart) => t(PART_KEY[value.kind], { count: value.count })
  return {
    trigger: (facts: RunFacts) => t(TRIGGER_KEY[facts.trigger]),
    checked: (facts: RunFacts) => facts.total === undefined
      ? t("runHistory.checked", { count: facts.checked })
      : t("runHistory.searched", { count: facts.total, searched: facts.checked }),
    part,
    outcome: (facts: RunFacts): string => {
      const outcome = runOutcome(facts)
      switch (outcome.kind) {
        case "quiet":
          return t("runHistory.outcome.nothingNew")
        case "failed":
          return [t("runHistory.outcome.failed"), ...outcome.parts.map(part)].join(" · ")
        case "running":
          return [t("runHistory.outcome.running"), ...outcome.parts.map(part)].join(" · ")
        case "canceled":
          return [t("runHistory.outcome.canceled"), ...outcome.parts.map(part)].join(" · ")
        case "counts":
          return outcome.parts.map(part).join(" · ")
      }
    },
  }
}

export function useCountFormat(): Intl.NumberFormat {
  const { i18n } = useTranslation()
  const language = i18n.resolvedLanguage ?? i18n.language
  return useMemo(() => new Intl.NumberFormat(language), [language])
}
