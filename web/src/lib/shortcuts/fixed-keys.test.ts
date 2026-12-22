/*
 * Copyright (c) 2025-2026, s0up and the autobrr contributors.
 * SPDX-License-Identifier: GPL-2.0-or-later
 */

import { describe, expect, it } from "vitest"
import { findFixedKey, FIXED_KEY_ROWS, fixedKeyDisplay, type FixedKeyId } from "./fixed-keys"
import { readKeyPress, type KeyEventInput, type KeyPress, type Platform } from "./press"
import { parseShortcut } from "./shortcut"

function mustParse(raw: string): KeyPress {
  const parsed = parseShortcut(raw)
  if (!parsed) throw new Error(`Expected valid shortcut: ${raw}`)
  return parsed
}

function mustRead(event: Partial<KeyEventInput> & { key: string }, platform: Platform = "other"): KeyPress {
  const read = readKeyPress(
    {
      key: event.key,
      code: event.code ?? "",
      ctrlKey: event.ctrlKey ?? false,
      altKey: event.altKey ?? false,
      shiftKey: event.shiftKey ?? false,
      metaKey: event.metaKey ?? false,
    },
    platform,
    false
  )
  if (read.kind !== "press") throw new Error(`Expected press for ${event.key}, got ${read.kind}`)
  return read.press
}

describe("findFixedKey", () => {
  interface ListenerRow {
    listener: string
    fixed: { press: KeyPress; id: FixedKeyId; name: string; action: string }[]
    notFixed: KeyPress[]
  }

  const listenerRows: ListenerRow[] = [
    {
      listener: "CommandPalette toggle",
      fixed: [
        { press: mustRead({ key: "k", code: "KeyK", ctrlKey: true }, "other"), id: "command-palette", name: "Ctrl/Cmd+K", action: "Opens the palette" },
        { press: mustRead({ key: "k", code: "KeyK", metaKey: true }, "mac"), id: "command-palette", name: "Ctrl/Cmd+K", action: "Opens the palette" },
        { press: mustParse("ctrl+k"), id: "command-palette", name: "Ctrl/Cmd+K", action: "Opens the palette" },
        { press: mustParse("meta+k"), id: "command-palette", name: "Ctrl/Cmd+K", action: "Opens the palette" },
      ],
      notFixed: [
        mustParse("ctrl+shift+k"),
        mustParse("mod+shift+k"),
        mustParse("ctrl+meta+k"),
        mustParse("k"),
      ],
    },
    {
      listener: "Header search key",
      fixed: [
        { press: mustRead({ key: "/", code: "Slash" }), id: "search", name: "/", action: "Puts focus in the search field" },
        { press: mustRead({ key: "/", code: "Digit7", shiftKey: true }), id: "search", name: "/", action: "Puts focus in the search field" },
        { press: mustRead({ key: "/", code: "Period", shiftKey: true }), id: "search", name: "/", action: "Puts focus in the search field" },
      ],
      notFixed: [
        mustParse("mod+/"),
        mustParse("alt+/"),
        mustParse("?"),
      ],
    },
    {
      listener: "useSelectAllHotkey",
      fixed: [
        { press: mustRead({ key: "a", code: "KeyA", ctrlKey: true }, "other"), id: "select-all", name: "Ctrl/Cmd+A", action: "Selects all" },
        { press: mustRead({ key: "a", code: "KeyA", metaKey: true }, "mac"), id: "select-all", name: "Ctrl/Cmd+A", action: "Selects all" },
        { press: mustRead({ key: "a", code: "KeyA", ctrlKey: true, metaKey: true }, "other"), id: "select-all", name: "Ctrl/Cmd+A", action: "Selects all" },
        { press: mustRead({ key: "a", code: "KeyA", ctrlKey: true, metaKey: true }, "mac"), id: "select-all", name: "Ctrl/Cmd+A", action: "Selects all" },
        { press: mustParse("ctrl+meta+a"), id: "select-all", name: "Ctrl/Cmd+A", action: "Selects all" },
        { press: mustParse("ctrl+a"), id: "select-all", name: "Ctrl/Cmd+A", action: "Selects all" },
        { press: mustParse("meta+a"), id: "select-all", name: "Ctrl/Cmd+A", action: "Selects all" },
      ],
      notFixed: [
        mustParse("a"),
        mustParse("shift+a"),
        mustParse("mod+shift+a"),
        mustParse("alt+a"),
      ],
    },
    {
      listener: "useTorrentTableArrowNavigation",
      fixed: [
        { press: mustRead({ key: "ArrowUp", code: "ArrowUp" }), id: "arrow-up", name: "Arrow Up", action: "Move one row" },
        { press: mustRead({ key: "ArrowDown", code: "ArrowDown" }), id: "arrow-down", name: "Arrow Down", action: "Move one row" },
        { press: mustRead({ key: "ArrowUp", code: "ArrowUp", shiftKey: true }), id: "shift-arrow-up", name: "Shift+Arrow Up", action: "Extend the selection" },
        { press: mustRead({ key: "ArrowDown", code: "ArrowDown", shiftKey: true }), id: "shift-arrow-down", name: "Shift+Arrow Down", action: "Extend the selection" },
        { press: mustRead({ key: "Enter", code: "Enter" }), id: "enter", name: "Enter", action: "Opens the details" },
      ],
      notFixed: [
        mustParse("ctrl+arrowdown"),
        mustParse("mod+arrowdown"),
        mustParse("alt+arrowup"),
        mustParse("shift+enter"),
        mustParse("mod+enter"),
      ],
    },
    {
      listener: "useTorrentListEscape",
      fixed: [
        { press: mustRead({ key: "Escape", code: "Escape" }), id: "escape", name: "Escape", action: "Closes the details, clears the ticks, or clears the search" },
        { press: mustParse("shift+escape"), id: "escape", name: "Escape", action: "Closes the details, clears the ticks, or clears the search" },
        { press: mustParse("mod+escape"), id: "escape", name: "Escape", action: "Closes the details, clears the ticks, or clears the search" },
        { press: mustParse("ctrl+alt+escape"), id: "escape", name: "Escape", action: "Closes the details, clears the ticks, or clears the search" },
      ],
      notFixed: [
        mustParse("g"),
      ],
    },
    {
      listener: "useKeyboardNavigation",
      fixed: [
        { press: mustRead({ key: "PageUp", code: "PageUp" }), id: "page-up", name: "Page Up", action: "Scroll the list" },
        { press: mustParse("shift+pageup"), id: "page-up", name: "Page Up", action: "Scroll the list" },
        { press: mustRead({ key: "PageDown", code: "PageDown" }), id: "page-down", name: "Page Down", action: "Scroll the list" },
        { press: mustParse("mod+pagedown"), id: "page-down", name: "Page Down", action: "Scroll the list" },
        { press: mustRead({ key: "Home", code: "Home" }), id: "home", name: "Home", action: "Scroll the list" },
        { press: mustParse("alt+home"), id: "home", name: "Home", action: "Scroll the list" },
        { press: mustRead({ key: "End", code: "End" }), id: "end", name: "End", action: "Scroll the list" },
        { press: mustParse("ctrl+shift+end"), id: "end", name: "End", action: "Scroll the list" },
      ],
      notFixed: [
        mustParse("g"),
      ],
    },
  ]

  it.each(listenerRows)("$listener", ({ fixed, notFixed }) => {
    for (const item of fixed) {
      const found = findFixedKey(item.press)
      expect(found).toEqual({
        id: item.id,
        name: item.name,
        action: item.action,
      })
    }
    for (const press of notFixed) {
      expect(findFixedKey(press)).toBeNull()
    }
  })

  it("covers all thirteen fixed keys", () => {
    const ids = new Set<FixedKeyId>()
    for (const row of listenerRows) {
      for (const item of row.fixed) {
        const found = findFixedKey(item.press)
        if (found) ids.add(found.id)
      }
    }
    expect(ids.size).toBe(13)
  })

  it("lists all thirteen fixed keys in FIXED_KEY_ROWS with presses that match findFixedKey", () => {
    const listed = FIXED_KEY_ROWS.flatMap((row) => row.keys)
    expect(listed).toHaveLength(13)
    expect(new Set(listed.map((entry) => entry.id)).size).toBe(13)
    for (const entry of listed) {
      expect(findFixedKey(entry.press)?.id).toBe(entry.id)
      expect(fixedKeyDisplay(entry.id).press).toEqual(entry.press)
    }
  })
})
