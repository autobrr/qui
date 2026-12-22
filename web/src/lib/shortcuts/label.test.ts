/*
 * Copyright (c) 2026, s0up and the autobrr contributors.
 * SPDX-License-Identifier: GPL-2.0-or-later
 */

import { describe, expect, it } from "vitest"
import i18n from "@/i18n"
import { formatShortcutLabel } from "./label"
import { parseShortcut } from "./shortcut"

const t = i18n.getFixedT("en", "common")

const press = (raw: string) => {
  const parsed = parseShortcut(raw)
  if (!parsed) throw new Error(`invalid shortcut: ${raw}`)
  return parsed
}

describe("formatShortcutLabel", () => {
  it.each([
    ["mod+k", "mac", "⌘K"],
    ["mod+k", "other", "Ctrl+K"],
    ["ctrl+g", "mac", "⌃G"],
    ["mod+g", "mac", "⌘G"],
    ["ctrl+alt+shift+mod+f2", "mac", "⌃⌥⇧⌘F2"],
    ["ctrl+alt+shift+meta+f2", "other", "Ctrl+Alt+Shift+Meta+F2"],
    ["shift+arrowdown", "mac", "⇧↓"],
    ["shift+arrowdown", "other", "Shift+Arrow Down"],
    ["enter", "mac", "↵"],
    ["enter", "other", "Enter"],
    ["backspace", "mac", "⌫"],
    ["backspace", "other", "Backspace"],
    ["escape", "mac", "esc"],
    ["escape", "other", "Escape"],
    ["delete", "mac", "Delete"],
    ["pageup", "other", "Page Up"],
    ["mod+space", "mac", "⌘Space"],
    ["mod+space", "other", "Ctrl+Space"],
    ["plus", "other", "+"],
    ["/", "other", "/"],
    ["ø", "other", "Ø"],
  ] as const)("formats %s on %s as %s", (raw, platform, expected) => {
    expect(formatShortcutLabel(press(raw), platform, t)).toBe(expected)
  })
})
