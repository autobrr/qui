/*
 * Copyright (c) 2026, s0up and the autobrr contributors.
 * SPDX-License-Identifier: GPL-2.0-or-later
 */

import { useMemo, useReducer } from "react"

import { updateProblemReportDraft } from "@/components/problem-reports/draft"
import type { ProblemReportFacts, ProblemReportLogScope } from "@/types"

export type ReportOption = "search" | "error" | "recent" | "failed" | "logs" | `notice:${string}`
type LogFilter = Exclude<ProblemReportLogScope, "none">

interface Choices {
  incognito: boolean
  includeByDefault: boolean
  selected: Partial<Record<ReportOption, boolean>>
  lastFilter: LogFilter
}

type ChoiceAction =
  | { type: "incognito"; enabled: boolean }
  | { type: "toggle"; key: Exclude<ReportOption, "logs">; include: boolean }
  | { type: "logs"; scope: ProblemReportLogScope; previous: LogFilter }

function initialChoices(incognito: boolean): Choices {
  return { incognito, includeByDefault: !incognito, selected: { recent: false }, lastFilter: "all" }
}

function changeChoices(state: Choices, action: ChoiceAction): Choices {
  switch (action.type) {
    case "incognito":
      return action.enabled ? initialChoices(true) : { ...state, incognito: false }
    case "toggle":
      return { ...state, selected: { ...state.selected, [action.key]: action.include } }
    case "logs":
      return { ...state, lastFilter: action.previous, selected: { ...state.selected, logs: action.scope !== "none" } }
  }
}

export function useReportSelection(incognito: boolean, logScope: ProblemReportLogScope, facts?: ProblemReportFacts) {
  const [state, dispatch] = useReducer(changeChoices, incognito, initialChoices)
  if (state.incognito !== incognito) dispatch({ type: "incognito", enabled: incognito })

  const hasLogs = !!(facts?.logs.all.length || facts?.logs.warnings.length)
  return useMemo(() => {
    const reviewScope = logScope === "none" ? state.lastFilter : logScope
    const kept = (key: ReportOption) => {
      if (key === "logs" && (!hasLogs || logScope === "none")) return false
      return state.selected[key] ?? state.includeByDefault
    }
    const setScope = (scope: string) => {
      if (scope !== "none" && scope !== "warnings" && scope !== "all") return
      dispatch({ type: "logs", scope, previous: reviewScope })
      updateProblemReportDraft({ logScope: scope })
    }
    const setKept = (key: ReportOption, include: boolean) => {
      if (key === "logs") setScope(include ? reviewScope : "none")
      else dispatch({ type: "toggle", key, include })
    }
    const scope: ProblemReportLogScope = kept("logs") ? reviewScope : "none"
    return { kept, setKept, hasLogs, scope, reviewScope, setScope }
  }, [state, hasLogs, logScope])
}

export type ReportSelection = ReturnType<typeof useReportSelection>
