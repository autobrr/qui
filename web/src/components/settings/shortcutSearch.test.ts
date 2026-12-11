/*
 * Copyright (c) 2026, s0up and the autobrr contributors.
 * SPDX-License-Identifier: GPL-2.0-or-later
 */

import { describe, expect, it } from "vitest"

import i18n from "@/i18n"
import type { KeyPress } from "@/lib/shortcuts/press"
import { matchesShortcutSearch, searchWords, shortcutKeyTexts } from "./shortcutSearch"

const press = (key: string, mods: Partial<Omit<KeyPress, "key">> = {}): KeyPress => ({
  key, mod: false, ctrl: false, alt: false, shift: false, meta: false, ...mods,
})

const tEnglish = i18n.getFixedT("en", "common")
const tGerman = (key: string) => (key === "shortcuts.keys.ctrl" ? "Strg" : tEnglish(key))

const keyMatches = (query: string, keyPress: KeyPress, platform: "mac" | "other", t: (key: string) => string = tEnglish) =>
  matchesShortcutSearch(searchWords(query), shortcutKeyTexts(keyPress, platform, t, tEnglish))

describe("matchesShortcutSearch", () => {
  it("matches inside a word of a script that writes no spaces", () => {
    expect(matchesShortcutSearch(searchWords("仪表盘"), ["打开仪表盘"])).toBe(true)
  })
})

describe("shortcutKeyTexts", () => {
  const modK = press("k", { mod: true })

  it("matches a key as the Mac shows it on another platform", () => {
    expect(keyMatches("⌘K", modK, "other")).toBe(true)
  })

  it("matches a key by its label in the language of the user", () => {
    expect(keyMatches("strg k", modK, "other", tGerman)).toBe(true)
  })

  it("spells Cmd for Mod, Option for Alt, and not Cmd for Ctrl", () => {
    expect(keyMatches("cmd k", modK, "other")).toBe(true)
    expect(keyMatches("option shift p", press("p", { alt: true, shift: true }), "mac")).toBe(true)
    expect(keyMatches("cmd g", press("g", { ctrl: true }), "other")).toBe(false)
  })

  it("reads a plus sign after a letter as a join and any other plus sign as the plus key", () => {
    const modPlus = press("+", { mod: true })
    expect(keyMatches("Ctrl++", modPlus, "other")).toBe(true)
    expect(keyMatches("⌘+", modPlus, "mac")).toBe(true)
    expect(keyMatches("+", modPlus, "other")).toBe(true)
    expect(keyMatches("Ctrl++", modK, "other")).toBe(false)
    expect(keyMatches("+", modK, "other")).toBe(false)
    expect(keyMatches("ctrl+", modK, "other")).toBe(true)
    expect(keyMatches("ctrl + k", modK, "other")).toBe(true)
  })
})
