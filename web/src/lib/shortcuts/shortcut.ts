/*
 * Copyright (c) 2025-2026, s0up and the autobrr contributors.
 * SPDX-License-Identifier: GPL-2.0-or-later
 */

import { isValidPress, type KeyPress, type Platform } from "./press"

type ModifierKey = "mod" | "ctrl" | "alt" | "shift" | "meta"

const MODIFIER_ORDER: readonly ModifierKey[] = ["mod", "ctrl", "alt", "shift", "meta"]
const MODIFIER_SET = new Set<string>(MODIFIER_ORDER)

function isModifierKey(token: string): token is ModifierKey {
  return MODIFIER_SET.has(token)
}

export function formatShortcut(press: KeyPress): string {
  const parts: string[] = []
  for (const mod of MODIFIER_ORDER) {
    if (press[mod]) parts.push(mod)
  }
  parts.push(press.key === "+" ? "plus" : press.key)
  return parts.join("+")
}

export function parseShortcut(raw: string): KeyPress | null {
  if (raw === "") return null
  const parts = raw.split("+")
  if (parts.some(part => part === "")) return null

  const mods: Record<ModifierKey, boolean> = {
    mod: false,
    ctrl: false,
    alt: false,
    shift: false,
    meta: false,
  }

  for (let i = 0; i < parts.length - 1; i++) {
    const token = parts[i]
    if (!isModifierKey(token) || mods[token]) return null
    mods[token] = true
  }

  const keyToken = parts[parts.length - 1]
  const key = keyToken === "plus" ? "+" : keyToken
  const press: KeyPress = { key, ...mods }

  return isValidPress(press) ? press : null
}

export interface ResolvedPress {
  key: string
  ctrl: boolean
  alt: boolean
  shift: boolean
  meta: boolean
}

export function resolvePress(press: KeyPress, platform: Platform): ResolvedPress {
  return {
    key: press.key,
    ctrl: press.ctrl || (platform === "other" && press.mod),
    alt: press.alt,
    shift: press.shift,
    meta: press.meta || (platform === "mac" && press.mod),
  }
}

export function resolvedPressKey(press: KeyPress, platform: Platform): string {
  const resolved = resolvePress(press, platform)
  return `${resolved.ctrl ? "1" : "0"}${resolved.alt ? "1" : "0"}${resolved.shift ? "1" : "0"}${resolved.meta ? "1" : "0"}:${resolved.key}`
}

export function matchesShortcut(
  shortcut: KeyPress,
  press: KeyPress,
  platform: Platform
): boolean {
  return resolvedPressKey(shortcut, platform) === resolvedPressKey(press, platform)
}

export function shortcutsClash(a: KeyPress, b: KeyPress): boolean {
  return matchesShortcut(a, b, "mac") || matchesShortcut(a, b, "other")
}
