/*
 * Copyright (c) 2026, s0up and the autobrr contributors.
 * SPDX-License-Identifier: GPL-2.0-or-later
 */

import { COMMANDS, type CommandDefinition, type CommandId, type CommandOwner } from "@/lib/shortcuts/commands"
import type { KeyPress } from "@/lib/shortcuts/press"
import type { RecordingTarget } from "./ShortcutCommandRow"

export const COMMAND_BY_ID = new Map<CommandId, CommandDefinition<CommandId, CommandOwner>>(
  COMMANDS.map((command) => [command.id, command])
)

function groupForCommand(commandId: CommandId): string {
  return COMMAND_BY_ID.get(commandId)?.group ?? "navigation"
}

type ShortcutQuestion =
  | {
    readonly kind: "move"
    readonly commandId: CommandId
    readonly replacing: string | null
    readonly press: KeyPress
    readonly holderId: CommandId
    readonly fromRecording: boolean
  }
  | { readonly kind: "resetAll"; readonly count: number }

interface ShortcutsPageState {
  readonly openGroups: string[]
  readonly recording: RecordingTarget | null
  readonly feedback: string | null
  readonly announcement: string
  readonly question: ShortcutQuestion | null
  readonly questionOpen: boolean
  readonly search: string
  readonly focusedRow: CommandId | null
}

type ShortcutsPageAction =
  | { readonly type: "setOpenGroups"; readonly openGroups: string[] }
  | { readonly type: "start"; readonly target: RecordingTarget; readonly announcement: string }
  | { readonly type: "cancel"; readonly announcement: string }
  | { readonly type: "blur"; readonly target: RecordingTarget; readonly announcement: string }
  | { readonly type: "feedback"; readonly message: string }
  | { readonly type: "commit"; readonly announcement: string }
  | { readonly type: "remove"; readonly announcement: string }
  | { readonly type: "ask"; readonly question: ShortcutQuestion }
  | { readonly type: "answer"; readonly announcement: string }
  | { readonly type: "decline"; readonly announcement: string }
  | { readonly type: "search"; readonly search: string }
  | { readonly type: "focusRow"; readonly commandId: CommandId }
  | { readonly type: "leaveRow"; readonly commandId: CommandId }

export const INITIAL_STATE: ShortcutsPageState = {
  openGroups: [],
  recording: null,
  feedback: null,
  announcement: "",
  question: null,
  questionOpen: false,
  search: "",
  focusedRow: null,
}

export function shortcutsPageReducer(
  state: ShortcutsPageState,
  action: ShortcutsPageAction
): ShortcutsPageState {
  switch (action.type) {
    case "setOpenGroups": {
      const stillOpen = state.recording
        ? action.openGroups.includes(groupForCommand(state.recording.commandId))
        : true
      return {
        ...state,
        openGroups: action.openGroups,
        recording: stillOpen ? state.recording : null,
        feedback: stillOpen ? state.feedback : null,
      }
    }
    case "start":
      return {
        ...state,
        recording: action.target,
        feedback: null,
        announcement: action.announcement,
      }
    case "cancel":
    case "commit":
    case "remove":
      return {
        ...state,
        recording: null,
        feedback: null,
        announcement: action.announcement,
      }
    case "blur": {
      const current = state.recording
      if (
        !current ||
        current.commandId !== action.target.commandId ||
        current.replacing !== action.target.replacing
      ) {
        return state
      }
      return {
        ...state,
        recording: null,
        feedback: null,
        announcement: action.announcement,
      }
    }
    case "feedback":
      return {
        ...state,
        feedback: action.message,
        announcement: action.message,
      }
    case "ask":
      return { ...state, question: action.question, questionOpen: true }
    case "answer":
      return {
        ...state,
        questionOpen: false,
        recording: null,
        feedback: null,
        announcement: action.announcement,
      }
    case "search":
      return { ...state, search: action.search }
    case "focusRow":
      return state.focusedRow === action.commandId ? state : { ...state, focusedRow: action.commandId }
    case "leaveRow":
      if (state.questionOpen || state.focusedRow !== action.commandId) return state
      return { ...state, focusedRow: null }
    case "decline": {
      if (!state.questionOpen) return state
      const endsRecording = state.question?.kind === "move" && state.question.fromRecording
      return {
        ...state,
        questionOpen: false,
        recording: endsRecording ? null : state.recording,
        feedback: endsRecording ? null : state.feedback,
        announcement: endsRecording ? action.announcement : state.announcement,
      }
    }
  }
}
