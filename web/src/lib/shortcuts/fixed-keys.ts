/*
 * Copyright (c) 2025-2026, s0up and the autobrr contributors.
 * SPDX-License-Identifier: GPL-2.0-or-later
 */

// i18n-namespace: settings

import type { KeyPress } from "./press"
import { shortcutsClash } from "./shortcut"

export type FixedKeyId =
  | "command-palette"
  | "search"
  | "select-all"
  | "arrow-up"
  | "arrow-down"
  | "shift-arrow-up"
  | "shift-arrow-down"
  | "enter"
  | "escape"
  | "page-up"
  | "page-down"
  | "home"
  | "end"

export interface FixedKeyInfo {
  id: FixedKeyId
  name: string
  action: string
}

export interface FixedKeyRow {
  readonly id: string
  readonly place: "everywhere" | "torrent-list"
  readonly actionKey: string
  readonly keys: readonly { readonly id: FixedKeyId; readonly press: KeyPress }[]
}

const makePress = (
  key: string,
  mods: Partial<Pick<KeyPress, "mod" | "ctrl" | "alt" | "shift" | "meta">> = {}
): KeyPress => ({
  key,
  mod: mods.mod ?? false,
  ctrl: mods.ctrl ?? false,
  alt: mods.alt ?? false,
  shift: mods.shift ?? false,
  meta: mods.meta ?? false,
})

const FIXED_KEY_DISPLAY: Readonly<Record<FixedKeyId, { readonly press: KeyPress; readonly actionKey: string }>> = {
  "command-palette": { press: makePress("k", { mod: true }), actionKey: "shortcuts.fixedKeys.openPalette" },
  "search": { press: makePress("/"), actionKey: "shortcuts.fixedKeys.focusSearch" },
  "select-all": { press: makePress("a", { mod: true }), actionKey: "shortcuts.fixedKeys.selectAll" },
  "arrow-up": { press: makePress("arrowup"), actionKey: "shortcuts.fixedKeys.moveRow" },
  "arrow-down": { press: makePress("arrowdown"), actionKey: "shortcuts.fixedKeys.moveRow" },
  "shift-arrow-up": { press: makePress("arrowup", { shift: true }), actionKey: "shortcuts.fixedKeys.extendSelection" },
  "shift-arrow-down": { press: makePress("arrowdown", { shift: true }), actionKey: "shortcuts.fixedKeys.extendSelection" },
  "enter": { press: makePress("enter"), actionKey: "shortcuts.fixedKeys.openDetails" },
  "escape": { press: makePress("escape"), actionKey: "shortcuts.fixedKeys.escape" },
  "page-up": { press: makePress("pageup"), actionKey: "shortcuts.fixedKeys.scrollList" },
  "page-down": { press: makePress("pagedown"), actionKey: "shortcuts.fixedKeys.scrollList" },
  "home": { press: makePress("home"), actionKey: "shortcuts.fixedKeys.scrollList" },
  "end": { press: makePress("end"), actionKey: "shortcuts.fixedKeys.scrollList" },
}

const FIXED_KEY_GROUP_DEFS: readonly {
  readonly id: string
  readonly place: "everywhere" | "torrent-list"
  readonly keyIds: readonly FixedKeyId[]
}[] = [
  { id: "command-palette", place: "everywhere", keyIds: ["command-palette"] },
  { id: "search", place: "torrent-list", keyIds: ["search"] },
  { id: "select-all", place: "torrent-list", keyIds: ["select-all"] },
  { id: "move-row", place: "torrent-list", keyIds: ["arrow-up", "arrow-down"] },
  { id: "extend-selection", place: "torrent-list", keyIds: ["shift-arrow-up", "shift-arrow-down"] },
  { id: "open-details", place: "torrent-list", keyIds: ["enter"] },
  { id: "escape", place: "torrent-list", keyIds: ["escape"] },
  { id: "scroll-list", place: "torrent-list", keyIds: ["page-up", "page-down", "home", "end"] },
]

export const FIXED_KEY_ROWS: readonly FixedKeyRow[] = FIXED_KEY_GROUP_DEFS.map((group) => ({
  id: group.id,
  place: group.place,
  actionKey: FIXED_KEY_DISPLAY[group.keyIds[0]].actionKey,
  keys: group.keyIds.map((id) => ({ id, press: FIXED_KEY_DISPLAY[id].press })),
}))

export function fixedKeyDisplay(id: FixedKeyId): { readonly press: KeyPress; readonly actionKey: string } {
  return FIXED_KEY_DISPLAY[id]
}

const FIXED_KEY_META: Record<FixedKeyId, Omit<FixedKeyInfo, "id">> = {
  "command-palette": { name: "Ctrl/Cmd+K", action: "Opens the palette" },
  "search": { name: "/", action: "Puts focus in the search field" },
  "select-all": { name: "Ctrl/Cmd+A", action: "Selects all" },
  "arrow-up": { name: "Arrow Up", action: "Move one row" },
  "arrow-down": { name: "Arrow Down", action: "Move one row" },
  "shift-arrow-up": { name: "Shift+Arrow Up", action: "Extend the selection" },
  "shift-arrow-down": { name: "Shift+Arrow Down", action: "Extend the selection" },
  "enter": { name: "Enter", action: "Opens the details" },
  "escape": { name: "Escape", action: "Closes the details, clears the ticks, or clears the search" },
  "page-up": { name: "Page Up", action: "Scroll the list" },
  "page-down": { name: "Page Down", action: "Scroll the list" },
  "home": { name: "Home", action: "Scroll the list" },
  "end": { name: "End", action: "Scroll the list" },
}

const COMMAND_PALETTE_PRESS: KeyPress = {
  key: "k",
  mod: true,
  ctrl: false,
  alt: false,
  shift: false,
  meta: false,
}

const ANY_MODIFIER_KEYS = new Map<string, FixedKeyId>([
  ["escape", "escape"],
  ["pageup", "page-up"],
  ["pagedown", "page-down"],
  ["home", "home"],
  ["end", "end"],
])

function fixedKey(id: FixedKeyId): FixedKeyInfo {
  return { id, ...FIXED_KEY_META[id] }
}

function hasNoNonShiftModifier(press: KeyPress): boolean {
  return !press.mod && !press.ctrl && !press.alt && !press.meta
}

export function findFixedKey(press: KeyPress): FixedKeyInfo | null {
  const anyModifierId = ANY_MODIFIER_KEYS.get(press.key)
  if (anyModifierId) {
    return fixedKey(anyModifierId)
  }

  if (shortcutsClash(press, COMMAND_PALETTE_PRESS)) {
    return fixedKey("command-palette")
  }

  if (press.key === "a" && !press.alt && !press.shift && (press.mod || press.ctrl || press.meta)) {
    return fixedKey("select-all")
  }

  if (!hasNoNonShiftModifier(press)) {
    return null
  }

  if (press.key === "arrowup") {
    return fixedKey(press.shift ? "shift-arrow-up" : "arrow-up")
  }

  if (press.key === "arrowdown") {
    return fixedKey(press.shift ? "shift-arrow-down" : "arrow-down")
  }

  if (press.shift) {
    return null
  }

  if (press.key === "/") {
    return fixedKey("search")
  }

  if (press.key === "enter") {
    return fixedKey("enter")
  }

  return null
}
