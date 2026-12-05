/*
 * Copyright (c) 2025-2026, s0up and the autobrr contributors.
 * SPDX-License-Identifier: GPL-2.0-or-later
 */

import { useSyncExternalStore } from "react"

import { markFeatureNoticeSeen } from "@/components/feature-notice/due-notice"
import { updateProblemReportDraft } from "@/components/problem-reports/draft"
import type { ProblemReportSubject } from "@/types"

export type ProblemReportView = "compose" | "sent"

export interface ProblemReportOpenState {
  open: boolean
  subject: ProblemReportSubject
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
  setState({ open: true, subject, view: "compose" })
}

export function openSentProblemReports() {
  setState({ open: true, subject: { startedFrom: "menu" }, view: "sent" })
}

export function showProblemReportView(view: ProblemReportView) {
  setState({ ...state, view })
}

export function closeProblemReport() {
  setState({ ...state, open: false })
}

function subscribe(listener: () => void) {
  listeners.add(listener)
  return () => listeners.delete(listener)
}

export function readProblemReportOpenState(): ProblemReportOpenState {
  return state
}

export function useProblemReportOpenState(): ProblemReportOpenState {
  return useSyncExternalStore(subscribe, readProblemReportOpenState)
}
