/*
 * Copyright (c) 2026, s0up and the autobrr contributors.
 * SPDX-License-Identifier: GPL-2.0-or-later
 */

export type ManualApplyBlocker =
  | { kind: "pickFile" }
  | { kind: "readingFile" }
  | { kind: "noTarget" }
  | { kind: "assemblyUnavailable"; reason: string }
  | { kind: "checking" }
  | { kind: "checkFailed" }
  | { kind: "packNotReady" }
  | { kind: "comparing" }

export interface ManualApplyState {
  hasFile: boolean
  fileRead: boolean
  targetCount: number
  assembling: boolean
  assemblyUnavailable: string
  checkRunning: boolean
  checkFailed: boolean
  packReady: boolean
  proposalFound: boolean
}

export function manualApplyBlocker(state: ManualApplyState): ManualApplyBlocker | null {
  if (!state.hasFile) return { kind: "pickFile" }
  if (!state.fileRead) return { kind: "readingFile" }
  if (state.targetCount === 0) return { kind: "noTarget" }
  if (!state.assembling) return state.proposalFound ? null : { kind: "comparing" }
  if (state.assemblyUnavailable) return { kind: "assemblyUnavailable", reason: state.assemblyUnavailable }
  if (state.checkRunning) return { kind: "checking" }
  if (state.checkFailed) return { kind: "checkFailed" }
  return state.packReady ? null : { kind: "packNotReady" }
}
