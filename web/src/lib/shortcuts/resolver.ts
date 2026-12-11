/*
 * Copyright (c) 2026, s0up and the autobrr contributors.
 * SPDX-License-Identifier: GPL-2.0-or-later
 */

import type { CommandDefinition } from "./commands"
import type { ShortcutLookup } from "./effective-set"
import { readKeyPress, type KeyEventInput, type KeyPress, type Platform } from "./press"
import { resolvePress, type ResolvedPress } from "./shortcut"

const FUNCTION_KEY_RE = /^f([1-9]|1[0-9]|2[0-4])$/
const LETTER_RE = /^\p{Letter}$/u

const FIELD_EDITING_LETTERS = new Set(["a", "c", "x", "v", "z", "y"])
const FIELD_EDITING_NAV_KEYS = new Set([
  "arrowup", "arrowdown", "arrowleft", "arrowright",
  "home", "end", "backspace", "delete", "insert",
])
const ARROW_KEYS = new Set(["arrowup", "arrowdown", "arrowleft", "arrowright"])

export type ControlFocusKind =
  | "button" | "link" | "checkbox" | "radio" | "switch"
  | "tab" | "menuitem" | "option" | "summary"
  | "slider" | "combobox" | "listbox" | "treeitem"

const ENTER_SPACE_CONTROLS = new Set<ControlFocusKind>([
  "button", "link", "checkbox", "radio", "switch", "tab", "menuitem", "option", "summary",
])
const ARROW_CONTROLS = new Set<ControlFocusKind>([
  "tab", "slider", "radio", "combobox", "listbox", "treeitem",
])

export interface FocusContext {
  readonly inField: boolean
  readonly controls: readonly ControlFocusKind[]
  readonly inDetailsPanel: boolean
}

export interface ShortcutKeyEvent extends KeyEventInput {
  readonly defaultPrevented?: boolean
  readonly repeat?: boolean
}

export interface ShortcutScreenContext {
  readonly platform: Platform
  readonly onTorrentList: boolean
  readonly focus: FocusContext
  readonly overlayOpen: boolean | (() => boolean)
  readonly recording: boolean
}

export type ShortcutResolution<Id extends string = string> =
  | { readonly kind: "run"; readonly commandId: Id }
  | { readonly kind: "swallow" }
  | { readonly kind: "none" }

function isFieldEditingPress(resolved: ResolvedPress, platform: Platform): boolean {
  const hasCtrlOrCmd = resolved.ctrl || resolved.meta
  if (hasCtrlOrCmd && !resolved.alt && (FIELD_EDITING_LETTERS.has(resolved.key) || resolved.key === "enter")) {
    return true
  }
  if ((hasCtrlOrCmd || resolved.alt) && FIELD_EDITING_NAV_KEYS.has(resolved.key)) {
    return true
  }
  return platform === "mac" && resolved.ctrl && !resolved.meta && !resolved.alt && LETTER_RE.test(resolved.key)
}

function isStoppedByQuietRules(
  command: CommandDefinition<string, string>,
  press: KeyPress,
  context: ShortcutScreenContext
): boolean {
  if (typeof context.overlayOpen === "function" ? context.overlayOpen() : context.overlayOpen) {
    return true
  }

  if (command.group === "torrent-actions" && context.focus.inDetailsPanel) return true

  const resolved = resolvePress(press, context.platform)

  if (context.focus.inField) {
    if (command.group === "torrent-actions") return true
    if (!resolved.ctrl && !resolved.meta && !FUNCTION_KEY_RE.test(resolved.key)) return true
    if (isFieldEditingPress(resolved, context.platform)) return true
  }

  if (context.focus.controls.length > 0) {
    const enterOrSpace = (resolved.key === "enter" || resolved.key === "space")
      && !resolved.ctrl && !resolved.alt && !resolved.meta
    if (enterOrSpace && context.focus.controls.some((c) => ENTER_SPACE_CONTROLS.has(c))) {
      return true
    }
    if (ARROW_KEYS.has(resolved.key) && context.focus.controls.some((c) => ARROW_CONTROLS.has(c))) {
      return true
    }
  }

  return false
}

export interface ResolveShortcutInput<Id extends string, Owner extends string> {
  readonly event: ShortcutKeyEvent
  readonly context: ShortcutScreenContext
  readonly effectiveSet: ShortcutLookup<Id, Owner>
  readonly canRun: (commandId: Id) => boolean
}

export function resolveShortcutAction<Id extends string, Owner extends string>({
  event,
  context,
  effectiveSet,
  canRun,
}: ResolveShortcutInput<Id, Owner>): ShortcutResolution<Id> {
  if (event.defaultPrevented) return { kind: "none" }

  const read = readKeyPress(event, context.platform, context.focus.inField)
  if (read.kind !== "press" || context.recording) return { kind: "none" }

  const command = effectiveSet.lookup(read.press, context.platform)
  if (!command || (command.place === "torrent-list" && !context.onTorrentList)) {
    return { kind: "none" }
  }

  if (isStoppedByQuietRules(command, read.press, context)) return { kind: "none" }
  if (!canRun(command.id) || event.repeat) return { kind: "swallow" }

  return { kind: "run", commandId: command.id }
}
