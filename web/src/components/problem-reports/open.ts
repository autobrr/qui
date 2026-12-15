/*
 * Copyright (c) 2025-2026, s0up and the autobrr contributors.
 * SPDX-License-Identifier: GPL-2.0-or-later
 */

import { useSyncExternalStore } from "react"

import { markFeatureNoticeSeen } from "@/components/feature-notice/due-notice"
import { updateProblemReportDraft } from "@/components/problem-reports/draft"
import { recentBrowserErrors } from "@/lib/browser-errors"
import type { BrowserErrorEntry, ProblemReportSubject } from "@/types"

export type ProblemReportView = "compose" | "preview" | "sent"

export interface ProblemReportOpenState {
  open: boolean
  subject: ProblemReportSubject
  recentErrors?: BrowserErrorEntry[]
  view: ProblemReportView
}

let state: ProblemReportOpenState = { open: false, subject: { startedFrom: "menu" }, view: "compose" }
const listeners = new Set<() => void>()

function setState(next: ProblemReportOpenState) {
  state = next
  for (const listener of listeners) listener()
}

export function openProblemReport(subject: ProblemReportSubject = { startedFrom: "menu" }) {
  if (subject.startedFrom === "search") updateProblemReportDraft({ logScope: "all" })
  markFeatureNoticeSeen("problem-reports")
  const recent = recentBrowserErrors(subject.startedFrom === "menu" ? subject.error : undefined)
  setState({ open: true, subject, view: "compose", recentErrors: recent.length ? recent : undefined })
}

export function openSentProblemReports() {
  setState({ open: true, subject: { startedFrom: "menu" }, view: "sent" })
}

export function clearRecentReportErrors() {
  if (state.recentErrors) setState({ ...state, recentErrors: undefined })
}

export function showProblemReportView(view: ProblemReportView) {
  setState({ ...state, view })
}

export function closeProblemReport() {
  const subject: ProblemReportSubject = state.subject.startedFrom === "menu" ? { startedFrom: "menu" } : state.subject
  setState({ open: false, view: state.view, subject })
}

function subscribe(listener: () => void) {
  listeners.add(listener)
  return () => {
    listeners.delete(listener)
    if (state.open && listeners.size === 0) closeProblemReport()
  }
}

export function readProblemReportOpenState(): ProblemReportOpenState {
  return state
}

export function useProblemReportOpenState(): ProblemReportOpenState {
  return useSyncExternalStore(subscribe, readProblemReportOpenState)
}
