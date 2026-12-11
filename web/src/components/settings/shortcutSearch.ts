/*
 * Copyright (c) 2026, s0up and the autobrr contributors.
 * SPDX-License-Identifier: GPL-2.0-or-later
 */

import type { TorrentActionSubgroup } from "@/lib/shortcuts/commands"
import { formatShortcutLabel } from "@/lib/shortcuts/label"
import type { KeyPress, Platform } from "@/lib/shortcuts/press"

// i18n-namespace: settings

export const SUBGROUP_LABEL_KEYS: Readonly<Record<TorrentActionSubgroup, string>> = {
  state: "shortcuts.subgroups.state",
  queue: "shortcuts.subgroups.queue",
  organize: "shortcuts.subgroups.organize",
  limitsAndModes: "shortcuts.subgroups.limitsAndModes",
  crossSeed: "torrents:contextMenu.crossSeed",
  copyAndShare: "shortcuts.subgroups.copyAndShare",
}

type Translate = (key: string) => string

const MODIFIER_WORDS: Readonly<Record<"mod" | "ctrl" | "alt" | "shift" | "meta", readonly string[]>> = {
  mod: ["cmd", "command", "ctrl", "control"],
  ctrl: ["ctrl", "control"],
  alt: ["alt", "option"],
  shift: ["shift"],
  meta: ["cmd", "command", "meta"],
}

const SEARCH_WORD = /[^\s+]+|(?<![\p{Letter}\p{Number}]\s*)\+/gu
const COMBINING_MARK = /\p{Mark}/gu
const LETTER_OR_DIGIT = /[\p{Letter}\p{Number}]/u
const SCRIPT_WITHOUT_SPACES = /[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}]/u

function foldSearchText(value: string): string {
  return value.normalize("NFD").replace(COMBINING_MARK, "").toLowerCase()
}

export function searchWords(query: string): readonly string[] {
  return foldSearchText(query).match(SEARCH_WORD) ?? []
}

function matchesWordStart(haystack: string, word: string): boolean {
  if (SCRIPT_WITHOUT_SPACES.test(word)) return haystack.includes(word)
  for (let index = haystack.indexOf(word); index !== -1; index = haystack.indexOf(word, index + 1)) {
    if (index === 0 || !LETTER_OR_DIGIT.test(haystack[index - 1])) return true
  }
  return false
}

export function matchesShortcutSearch(words: readonly string[], texts: readonly string[]): boolean {
  const haystack = texts.map(foldSearchText).join("\n")
  return words.every((word) => matchesWordStart(haystack, word))
}

export function shortcutKeyTexts(press: KeyPress, platform: Platform, t: Translate, tEnglish: Translate): string[] {
  const modifierWords = (["mod", "ctrl", "alt", "shift", "meta"] as const)
    .filter((modifier) => press[modifier])
    .flatMap((modifier) => MODIFIER_WORDS[modifier])
  const keyOnly: KeyPress = { key: press.key, mod: false, ctrl: false, alt: false, shift: false, meta: false }
  return [
    formatShortcutLabel(press, platform, t),
    formatShortcutLabel(press, "mac", tEnglish),
    [...modifierWords, formatShortcutLabel(keyOnly, "other", tEnglish)].join(" "),
  ]
}
