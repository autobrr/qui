/*
 * Copyright (c) 2026, s0up and the autobrr contributors.
 * SPDX-License-Identifier: GPL-2.0-or-later
 */

import { formatShortcutLabel } from "@/lib/shortcuts/label"
import type { KeyPress, Platform } from "@/lib/shortcuts/press"

type Translate = (key: string) => string

const MODIFIER_WORDS: Readonly<Record<"mod" | "ctrl" | "alt" | "shift" | "meta", readonly string[]>> = {
  mod: ["cmd", "command", "ctrl", "control"],
  ctrl: ["ctrl", "control"],
  alt: ["alt", "option"],
  shift: ["shift"],
  meta: ["cmd", "command", "meta"],
}

const WORD_SEPARATOR = /[\s+]+/u
const COMBINING_MARK = /\p{Mark}/gu

function foldSearchText(value: string): string {
  return value.normalize("NFD").replace(COMBINING_MARK, "").toLowerCase()
}

export function searchWords(query: string): readonly string[] {
  return foldSearchText(query).split(WORD_SEPARATOR).filter((word) => word !== "")
}

export function matchesShortcutSearch(words: readonly string[], texts: readonly string[]): boolean {
  if (words.length === 0) return true
  const haystack = texts.map(foldSearchText).join("\n")
  return words.every((word) => haystack.includes(word))
}

export function shortcutKeyTexts(press: KeyPress, platform: Platform, t: Translate, tEnglish: Translate): string[] {
  const modifierWords = (["mod", "ctrl", "alt", "shift", "meta"] as const)
    .filter((modifier) => press[modifier])
    .flatMap((modifier) => MODIFIER_WORDS[modifier])
  const keyOnly: KeyPress = { key: press.key, mod: false, ctrl: false, alt: false, shift: false, meta: false }
  return [
    formatShortcutLabel(press, platform, t),
    formatShortcutLabel(press, "mac", tEnglish),
    formatShortcutLabel(press, "other", tEnglish),
    [...modifierWords, formatShortcutLabel(keyOnly, "other", tEnglish)].join(" "),
  ]
}
