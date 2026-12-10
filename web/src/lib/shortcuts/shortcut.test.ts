/*
 * Copyright (c) 2025-2026, s0up and the autobrr contributors.
 * SPDX-License-Identifier: GPL-2.0-or-later
 */

import { describe, expect, it } from "vitest"
import { readKeyPress, type KeyPress, type Platform } from "./press"
import {
  formatShortcut,
  matchesShortcut,
  parseShortcut,
  shortcutsClash
} from "./shortcut"

function press(key: string, mods: Partial<Omit<KeyPress, "key">> = {}): KeyPress {
  return {
    key,
    mod: mods.mod ?? false,
    ctrl: mods.ctrl ?? false,
    alt: mods.alt ?? false,
    shift: mods.shift ?? false,
    meta: mods.meta ?? false,
  }
}

function mustParse(raw: string): KeyPress {
  const parsed = parseShortcut(raw)
  if (!parsed) throw new Error(`Expected valid shortcut: ${raw}`)
  return parsed
}

describe("formatShortcut and parseShortcut", () => {
  const roundTripRows: [string, KeyPress][] = [
    ["k", press("k")],
    ["mod+shift+k", press("k", { mod: true, shift: true })],
    ["mod+ctrl+alt+shift+meta+e", press("e", { mod: true, ctrl: true, alt: true, shift: true, meta: true })],
    ["plus", press("+")],
    ["mod+plus", press("+", { mod: true })],
    ["space", press("space")],
    ["mod+shift+space", press("space", { mod: true, shift: true })],
    ["ø", press("ø")],
    ["shift+ø", press("ø", { shift: true })],
    ["/", press("/")],
    ["?", press("?")],
    ["§", press("§")],
    ["£", press("£")],
    ["1", press("1")],
    ["mod+shift+1", press("1", { mod: true, shift: true })],
    ["f2", press("f2")],
    ["shift+arrowdown", press("arrowdown", { shift: true })],
    ["delete", press("delete")],
    ["backspace", press("backspace")],
  ]

  it.each(roundTripRows)("round-trips %s", (serialized, expectedPress) => {
    expect(formatShortcut(expectedPress)).toBe(serialized)
    expect(parseShortcut(serialized)).toEqual(expectedPress)
  })

  it("normalizes modifier order when parsing and formatting", () => {
    const parsed = mustParse("shift+mod+k")
    expect(parsed).toEqual(press("k", { mod: true, shift: true }))
    expect(formatShortcut(parsed)).toBe("mod+shift+k")
  })

  it("reads + from a key event and round-trips through plus", () => {
    const read = readKeyPress(
      { key: "+", code: "Equal", ctrlKey: true, altKey: false, shiftKey: true, metaKey: false },
      "other",
      false
    )
    expect(read).toEqual({ kind: "press", press: press("+", { mod: true }) })
    if (read.kind !== "press") return
    const serialized = formatShortcut(read.press)
    expect(serialized).toBe("mod+plus")
    expect(parseShortcut(serialized)).toEqual(read.press)
  })

  const invalidShortcuts = [
    "",
    " ",
    "+",
    "mod",
    "ctrl+shift",
    "mod+",
    "+k",
    "mod++k",
    "mod+mod+k",
    "super+k",
    "cmd+k",
    "K",
    "mod+K",
    "Enter",
    "F2",
    "Space",
    "mod+ ",
    "Control",
    "CapsLock",
    "Dead",
    "Process",
    "Unidentified",
    "foo",
    "л",
    "shift+/",
    "shift+plus",
    "shift+1",
    "mod+shift+/",
    "f0",
    "f25",
  ]

  it.each(invalidShortcuts)("returns null for invalid shortcut %j", (raw) => {
    expect(parseShortcut(raw)).toBeNull()
  })

  it("round-trips every press produced by readKeyPress across keys, modifiers, and platforms", () => {
    const sampleKeys: [string, string][] = [
      ["a", "KeyA"],
      ["İ", "KeyI"],
      ["ø", "Semicolon"],
      ["+", "Equal"],
      ["/", "Slash"],
      ["1", "Digit1"],
      [" ", "Space"],
      ["Enter", "Enter"],
      ["F12", "F12"],
      ["ArrowUp", "ArrowUp"],
      ["л", "KeyK"],
    ]
    const platforms: Platform[] = ["mac", "other"]
    const flags = [false, true]
    let checked = 0

    for (const [key, code] of sampleKeys) {
      for (const platform of platforms) {
        for (const ctrlKey of flags) {
          for (const altKey of flags) {
            for (const shiftKey of flags) {
              for (const metaKey of flags) {
                const read = readKeyPress(
                  { key, code, ctrlKey, altKey, shiftKey, metaKey },
                  platform,
                  false
                )
                if (read.kind !== "press") continue
                const serialized = formatShortcut(read.press)
                expect(parseShortcut(serialized)).toEqual(read.press)
                checked++
              }
            }
          }
        }
      }
    }

    expect(checked).toBeGreaterThan(0)
  })
})

describe("matchesShortcut", () => {
  it("matches mod+e against Cmd+E on macOS and Ctrl+E elsewhere, not Ctrl+E on macOS", () => {
    const modE = mustParse("mod+e")

    const macCmdE = readKeyPress(
      { key: "e", code: "KeyE", ctrlKey: false, altKey: false, shiftKey: false, metaKey: true },
      "mac",
      false
    )
    const macCtrlE = readKeyPress(
      { key: "e", code: "KeyE", ctrlKey: true, altKey: false, shiftKey: false, metaKey: false },
      "mac",
      false
    )
    const pcCtrlE = readKeyPress(
      { key: "e", code: "KeyE", ctrlKey: true, altKey: false, shiftKey: false, metaKey: false },
      "other",
      false
    )
    const pcMetaE = readKeyPress(
      { key: "e", code: "KeyE", ctrlKey: false, altKey: false, shiftKey: false, metaKey: true },
      "other",
      false
    )

    expect(macCmdE.kind).toBe("press")
    expect(macCtrlE.kind).toBe("press")
    expect(pcCtrlE.kind).toBe("press")
    expect(pcMetaE.kind).toBe("press")
    if (
      macCmdE.kind !== "press"
      || macCtrlE.kind !== "press"
      || pcCtrlE.kind !== "press"
      || pcMetaE.kind !== "press"
    ) return

    expect(matchesShortcut(modE, macCmdE.press, "mac")).toBe(true)
    expect(matchesShortcut(modE, macCtrlE.press, "mac")).toBe(false)
    expect(matchesShortcut(modE, pcCtrlE.press, "other")).toBe(true)
    expect(matchesShortcut(modE, pcMetaE.press, "other")).toBe(false)
  })

  it("matches exact modifiers and rejects extra or missing modifiers", () => {
    expect(matchesShortcut(mustParse("mod+e"), mustParse("mod+shift+e"), "other")).toBe(false)
    expect(matchesShortcut(mustParse("mod+e"), mustParse("e"), "other")).toBe(false)
    expect(matchesShortcut(mustParse("ctrl+e"), mustParse("mod+e"), "other")).toBe(true)
    expect(matchesShortcut(mustParse("meta+e"), mustParse("mod+e"), "mac")).toBe(true)
    expect(matchesShortcut(mustParse("ctrl+e"), mustParse("meta+e"), "mac")).toBe(false)
    expect(matchesShortcut(mustParse("ctrl+e"), mustParse("meta+e"), "other")).toBe(false)
  })
})

describe("shortcutsClash", () => {
  const clashRows: [string, string, boolean][] = [
    ["mod+e", "ctrl+e", true],
    ["mod+e", "meta+e", true],
    ["ctrl+e", "meta+e", false],
    ["mod+e", "mod+e", true],
    ["mod+shift+e", "ctrl+shift+e", true],
    ["mod+shift+e", "meta+shift+e", true],
    ["mod+shift+e", "mod+e", false],
    ["mod+ctrl+a", "ctrl+meta+a", true],
    ["mod+meta+a", "ctrl+meta+a", true],
    ["mod+ctrl+a", "mod+meta+a", false],
    ["e", "e", true],
    ["e", "f", false],
  ]

  it.each(clashRows)("%s vs %s -> %s", (a, b, expected) => {
    const parsedA = mustParse(a)
    const parsedB = mustParse(b)
    expect(shortcutsClash(parsedA, parsedB)).toBe(expected)
    expect(shortcutsClash(parsedB, parsedA)).toBe(expected)
  })
})
