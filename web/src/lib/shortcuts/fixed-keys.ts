/*
 * Copyright (c) 2025-2026, s0up and the autobrr contributors.
 * SPDX-License-Identifier: GPL-2.0-or-later
 */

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
