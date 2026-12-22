/*
 * Copyright (c) 2026, s0up and the autobrr contributors.
 * SPDX-License-Identifier: GPL-2.0-or-later
 */

// i18n-namespace: common

import type { CommandId } from "./commands"
import type { EffectiveShortcuts } from "./effective-set"
import type { KeyPress, Platform } from "./press"
import { resolvePress } from "./shortcut"

const FUNCTION_KEY_RE = /^f([1-9]|1[0-9]|2[0-4])$/
const LATIN_LETTER_RE = /^(?=\p{Letter})\p{Script=Latin}$/u

const MAC_KEY_SIGNS: Readonly<Record<string, string>> = {
  enter: "↵",
  backspace: "⌫",
  escape: "esc",
  arrowup: "↑",
  arrowdown: "↓",
  arrowleft: "←",
  arrowright: "→",
}

const KEY_TRANSLATION_KEYS: Readonly<Record<string, string>> = {
  enter: "shortcuts.keys.enter",
  backspace: "shortcuts.keys.backspace",
  escape: "shortcuts.keys.escape",
  delete: "shortcuts.keys.delete",
  insert: "shortcuts.keys.insert",
  space: "shortcuts.keys.space",
  tab: "shortcuts.keys.tab",
  arrowup: "shortcuts.keys.arrowUp",
  arrowdown: "shortcuts.keys.arrowDown",
  arrowleft: "shortcuts.keys.arrowLeft",
  arrowright: "shortcuts.keys.arrowRight",
  home: "shortcuts.keys.home",
  end: "shortcuts.keys.end",
  pageup: "shortcuts.keys.pageUp",
  pagedown: "shortcuts.keys.pageDown",
  clear: "shortcuts.keys.clear",
  contextmenu: "shortcuts.keys.contextMenu",
  help: "shortcuts.keys.help",
  pause: "shortcuts.keys.pause",
  printscreen: "shortcuts.keys.printScreen",
}

function formatKeyName(
  key: string,
  platform: Platform,
  t: (key: string) => string
): string {
  if (platform === "mac") {
    const sign = MAC_KEY_SIGNS[key]
    if (sign !== undefined) return sign
  }
  const keyTranslation = KEY_TRANSLATION_KEYS[key]
  if (keyTranslation !== undefined) return t(keyTranslation)
  if (FUNCTION_KEY_RE.test(key) || LATIN_LETTER_RE.test(key)) return key.toUpperCase()
  return key
}

export function formatShortcutLabel(
  press: KeyPress,
  platform: Platform,
  t: (key: string) => string
): string {
  const resolved = resolvePress(press, platform)
  const keyLabel = formatKeyName(resolved.key, platform, t)

  if (platform === "mac") {
    const mods = [
      resolved.ctrl ? "⌃" : "",
      resolved.alt ? "⌥" : "",
      resolved.shift ? "⇧" : "",
      resolved.meta ? "⌘" : "",
    ].join("")
    return `${mods}${keyLabel}`
  }

  const parts: string[] = []
  if (resolved.ctrl) parts.push(t("shortcuts.keys.ctrl"))
  if (resolved.alt) parts.push(t("shortcuts.keys.alt"))
  if (resolved.shift) parts.push(t("shortcuts.keys.shift"))
  if (resolved.meta) parts.push(t("shortcuts.keys.meta"))
  parts.push(keyLabel)
  return parts.join("+")
}

export function commandKeyHint(
  shortcuts: EffectiveShortcuts,
  commandId: CommandId,
  platform: Platform,
  t: (key: string) => string
): string | undefined {
  const press = shortcuts.byCommand.get(commandId)?.find((shortcut) => shortcut.active)?.press
  return press && formatShortcutLabel(press, platform, t)
}
