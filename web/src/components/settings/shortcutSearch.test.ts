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
const GERMAN_KEY_NAMES: Readonly<Record<string, string>> = {
  "shortcuts.keys.ctrl": "Strg",
  "shortcuts.keys.pageDown": "Bild ab",
}
const tGerman = (key: string) => GERMAN_KEY_NAMES[key] ?? tEnglish(key)

const keyMatches = (query: string, keyPress: KeyPress, platform: "mac" | "other", t: (key: string) => string = tEnglish) =>
  matchesShortcutSearch(searchWords(query), shortcutKeyTexts(keyPress, platform, t, tEnglish))

describe("matchesShortcutSearch", () => {
  it("needs each word of the search in one of the texts", () => {
    const texts = ["Open Dashboard", "Navigation", "Everywhere"]
    expect(matchesShortcutSearch(searchWords("dash"), texts)).toBe(true)
    expect(matchesShortcutSearch(searchWords("nav dash"), texts)).toBe(true)
    expect(matchesShortcutSearch(searchWords("dash logs"), texts)).toBe(false)
  })

  it("ignores case and accents in the search and in the texts", () => {
    expect(matchesShortcutSearch(searchWords("ÉLÉMENT"), ["Ouvrir l'élément"])).toBe(true)
    expect(matchesShortcutSearch(searchWords("element"), ["Ouvrir l'Élément"])).toBe(true)
  })

  it("splits the search at spaces and plus signs", () => {
    expect(searchWords("  Ctrl+K  ")).toEqual(["ctrl", "k"])
    expect(searchWords("cmd   k")).toEqual(["cmd", "k"])
  })

  it("matches a word at the start of a word, not inside one", () => {
    expect(matchesShortcutSearch(searchWords("board"), ["Open Dashboard"])).toBe(false)
    expect(matchesShortcutSearch(searchWords("g"), ["Open Logs", "Navigation"])).toBe(false)
    expect(matchesShortcutSearch(searchWords("g"), ["Open Dashboard", "G"])).toBe(true)
    expect(matchesShortcutSearch(searchWords("seed"), ["Open Cross-Seed"])).toBe(true)
    expect(matchesShortcutSearch(searchWords("instance"), ["Ouvrir l’instance 1"])).toBe(true)
    expect(matchesShortcutSearch(searchWords("k"), ["⌘K"])).toBe(true)
  })

  it("matches inside a word of a script that writes no spaces", () => {
    expect(matchesShortcutSearch(searchWords("仪表盘"), ["打开仪表盘"])).toBe(true)
    expect(matchesShortcutSearch(searchWords("面板"), ["打开命令面板"])).toBe(true)
  })

  it("matches a Korean noun with a particle after it", () => {
    expect(matchesShortcutSearch(searchWords("필드"), ["검색 필드로 포커스 이동"])).toBe(true)
  })

  it("does not let a word reach across two texts", () => {
    expect(matchesShortcutSearch(searchWords("dashboardnav"), ["Dashboard", "nav"])).toBe(false)
  })

  it("matches every row while the search holds no word", () => {
    expect(searchWords("   ")).toEqual([])
    expect(matchesShortcutSearch([], ["Open Dashboard"])).toBe(true)
  })
})

describe("shortcutKeyTexts", () => {
  const modK = press("k", { mod: true })

  it("matches a key as shown, spelled out, and as the other platform shows it", () => {
    for (const platform of ["mac", "other"] as const) {
      expect(keyMatches("ctrl k", modK, platform)).toBe(true)
      expect(keyMatches("Ctrl+K", modK, platform)).toBe(true)
      expect(keyMatches("cmd k", modK, platform)).toBe(true)
      expect(keyMatches("⌘K", modK, platform)).toBe(true)
      expect(keyMatches("alt k", modK, platform)).toBe(false)
      expect(keyMatches("shift", modK, platform)).toBe(false)
    }
  })

  it("matches the English names of the keys in another locale", () => {
    expect(keyMatches("strg k", modK, "other", tGerman)).toBe(true)
    expect(keyMatches("ctrl k", modK, "other", tGerman)).toBe(true)
    expect(keyMatches("bild ab", press("pagedown"), "other", tGerman)).toBe(true)
    expect(keyMatches("page down", press("pagedown"), "other", tGerman)).toBe(true)
  })

  it("matches a key that the Mac shows as a sign by its English name", () => {
    expect(keyMatches("↓", press("arrowdown"), "mac")).toBe(true)
    expect(keyMatches("arrow down", press("arrowdown"), "mac")).toBe(true)
    expect(keyMatches("option shift p", press("p", { alt: true, shift: true }), "mac")).toBe(true)
    expect(keyMatches("control g", press("g", { ctrl: true }), "other")).toBe(true)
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
