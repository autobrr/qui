/*
 * Copyright (c) 2026, s0up and the autobrr contributors.
 * SPDX-License-Identifier: GPL-2.0-or-later
 */

export type ImportProgress =
  | { phase: "idle" }
  | { phase: "running"; done: number; total: number }

export type ImportProgressAction =
  | { type: "start"; total: number }
  | { type: "step" }
  | { type: "finish" }

export function importProgressReducer(state: ImportProgress, action: ImportProgressAction): ImportProgress {
  switch (action.type) {
    case "start":
      return { phase: "running", done: 0, total: action.total }
    case "step":
      return state.phase === "running" ? { ...state, done: Math.min(state.done + 1, state.total) } : state
    case "finish":
      return { phase: "idle" }
  }
}
