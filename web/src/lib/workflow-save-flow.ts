/*
 * Copyright (c) 2026, s0up and the autobrr contributors.
 * SPDX-License-Identifier: GPL-2.0-or-later
 */

import type { WorkflowScope } from "@/lib/workflow-scope"
import type { AutomationInput, AutomationPreviewResult, PreviewView } from "@/types"

export type PreviewTarget<T = AutomationInput> = {
  scope: WorkflowScope
  instanceId: number
  rule: T
}

export type PreviewRequest<T = AutomationInput> = PreviewTarget<T> & { view: PreviewView }

type Displayed<T> = {
  target: PreviewRequest<T>
  result: AutomationPreviewResult
  switchError?: string
}

export type WorkflowSaveFlow<T = AutomationInput> =
  | { step: "editing" }
  | { step: "askingDryRun" }
  | { step: "loading"; target: PreviewRequest<T> }
  | { step: "failed"; target: PreviewRequest<T>; error: string }
  | ({ step: "ready" } & Displayed<T>)
  | ({ step: "switching"; request: PreviewRequest<T> } & Displayed<T>)
  | ({ step: "paging"; request: PreviewRequest<T> } & Displayed<T>)

export type WorkflowSaveFlowEvent<T = AutomationInput> =
  | { type: "dryRunAsked" }
  | { type: "open" | "switch" | "more"; request: PreviewRequest<T> }
  | { type: "loaded"; request: PreviewRequest<T>; result: AutomationPreviewResult }
  | { type: "failed"; request: PreviewRequest<T>; error: string }
  | { type: "closed" }

export const EDITING = { step: "editing" } as const

export function workflowSaveFlowReducer<T>(state: WorkflowSaveFlow<T>, event: WorkflowSaveFlowEvent<T>): WorkflowSaveFlow<T> {
  switch (event.type) {
    case "dryRunAsked":
      return { step: "askingDryRun" }
    case "closed":
      return EDITING
    case "more":
      return state.step === "ready" ? { ...state, step: "paging", request: event.request } : state
    case "switch":
      if ("result" in state) {
        return { step: "switching", target: state.target, result: state.result, request: event.request }
      }
      return { step: "loading", target: event.request }
    case "open":
      return { step: "loading", target: event.request }
    case "loaded":
    case "failed": {
      const current = state.step === "loading" ? state.target : "request" in state ? state.request : null
      if (event.request !== current) return state
      if (state.step === "paging") {
        const page = event.type === "loaded" ? event.result : null
        const result = page && !page.skipped
          ? { ...page, examples: [...state.result.examples, ...page.examples] }
          : page ?? state.result
        return { step: "ready", target: state.target, result, switchError: state.switchError }
      }
      if (event.type === "loaded") return { step: "ready", target: event.request, result: event.result }
      if (state.step === "switching") {
        return { step: "ready", target: state.target, result: state.result, switchError: event.error }
      }
      return { step: "failed", target: event.request, error: event.error }
    }
  }
}
