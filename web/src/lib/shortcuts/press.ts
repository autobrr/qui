/*
 * Copyright (c) 2025-2026, s0up and the autobrr contributors.
 * SPDX-License-Identifier: GPL-2.0-or-later
 */

export type Platform = "mac" | "other"

export interface KeyPress {
  key: string
  mod: boolean
  ctrl: boolean
  alt: boolean
  shift: boolean
  meta: boolean
}

export interface KeyEventInput {
  key: string
  code: string
  ctrlKey: boolean
  altKey: boolean
  shiftKey: boolean
  metaKey: boolean
  isComposing?: boolean
  keyCode?: number
  getModifierState?: (keyArg: string) => boolean
}

export type NoPressKind = "altgr" | "dead" | "ime" | "not-a-press"

export type ReadKeyPressResult =
  | { kind: "press"; press: KeyPress }
  | { kind: NoPressKind }

const IME_KEY_CODE = 229

const LATIN_LETTER_RE = /^(?=\p{Letter})\p{Script=Latin}$/u
const PRINTABLE_NON_LETTER_RE = /^[\p{Number}\p{Punctuation}\p{Symbol}]$/u
const ASCII_DIGIT_RE = /^[0-9]$/
const FUNCTION_KEY_RE = /^F([1-9]|1[0-9]|2[0-4])$/
const LOWERCASE_FUNCTION_KEY_RE = /^f([1-9]|1[0-9]|2[0-4])$/
const PHYSICAL_LETTER_RE = /^Key([A-Z])$/
const PHYSICAL_DIGIT_RE = /^Digit([0-9])$/
const PHYSICAL_NUMPAD_DIGIT_RE = /^Numpad([0-9])$/

const NON_PRESS_KEYS = new Set([
  "Alt",
  "AltGraph",
  "Control",
  "Meta",
  "Shift",
  "OS",
  "Super",
  "Hyper",
  "Fn",
  "Symbol",
  "Accel",
  "CapsLock",
  "NumLock",
  "ScrollLock",
  "FnLock",
  "SymbolLock",
])

const NON_PRESS_CODES = new Set([
  "ControlLeft",
  "ControlRight",
  "ShiftLeft",
  "ShiftRight",
  "AltLeft",
  "AltRight",
  "MetaLeft",
  "MetaRight",
  "OSLeft",
  "OSRight",
  "CapsLock",
  "NumLock",
  "ScrollLock",
  "Fn",
  "FnLock",
])

const NAMED_KEY_MAP = new Map<string, string>([
  [" ", "space"],
  ["Enter", "enter"],
  ["Tab", "tab"],
  ["Escape", "escape"],
  ["Backspace", "backspace"],
  ["Delete", "delete"],
  ["Insert", "insert"],
  ["ArrowUp", "arrowup"],
  ["ArrowDown", "arrowdown"],
  ["ArrowLeft", "arrowleft"],
  ["ArrowRight", "arrowright"],
  ["Home", "home"],
  ["End", "end"],
  ["PageUp", "pageup"],
  ["PageDown", "pagedown"],
  ["Clear", "clear"],
  ["ContextMenu", "contextmenu"],
  ["Help", "help"],
  ["Pause", "pause"],
  ["PrintScreen", "printscreen"],
])

const CANONICAL_NAMED_KEYS = new Set(NAMED_KEY_MAP.values())

const CODE_KEY_ALIASES = new Map<string, string>([
  ["Space", "space"],
  ["NumpadEnter", "enter"],
])

const US_DIGIT_SHIFTED: Record<string, string> = {
  "0": ")",
  "1": "!",
  "2": "@",
  "3": "#",
  "4": "$",
  "5": "%",
  "6": "^",
  "7": "&",
  "8": "*",
  "9": "(",
}

const US_PUNCTUATION_MAP = new Map<string, readonly [string, string]>([
  ["Backquote", ["`", "~"]],
  ["Minus", ["-", "_"]],
  ["Equal", ["=", "+"]],
  ["BracketLeft", ["[", "{"]],
  ["BracketRight", ["]", "}"]],
  ["Backslash", ["\\", "|"]],
  ["IntlBackslash", ["\\", "|"]],
  ["Semicolon", [";", ":"]],
  ["Quote", ["'", "\""]],
  ["Comma", [",", "<"]],
  ["Period", [".", ">"]],
  ["Slash", ["/", "?"]],
  ["NumpadAdd", ["+", "+"]],
  ["NumpadSubtract", ["-", "-"]],
  ["NumpadMultiply", ["*", "*"]],
  ["NumpadDivide", ["/", "/"]],
  ["NumpadDecimal", [".", "."]],
])

function lowercaseLatinLetter(ch: string): string {
  return ch === "İ" ? "i" : ch.toLowerCase()
}

function isNamedKey(key: string): boolean {
  return CANONICAL_NAMED_KEYS.has(key) || LOWERCASE_FUNCTION_KEY_RE.test(key)
}

function isLowercaseLatinLetter(key: string): boolean {
  return LATIN_LETTER_RE.test(key) && lowercaseLatinLetter(key) === key
}

export function isValidPress(press: KeyPress): boolean {
  if (isNamedKey(press.key) || isLowercaseLatinLetter(press.key)) {
    return true
  }

  if (ASCII_DIGIT_RE.test(press.key)) {
    return !press.shift || press.mod || press.ctrl || press.alt || press.meta
  }

  if (PRINTABLE_NON_LETTER_RE.test(press.key)) {
    return !press.shift
  }

  return false
}

function buildPress(
  key: string,
  event: KeyEventInput,
  platform: Platform,
  keepShift: boolean
): ReadKeyPressResult {
  const isMac = platform === "mac"
  return {
    kind: "press",
    press: {
      key,
      mod: isMac ? event.metaKey : event.ctrlKey,
      ctrl: isMac ? event.ctrlKey : false,
      alt: event.altKey,
      shift: keepShift ? event.shiftKey : false,
      meta: isMac ? false : event.metaKey,
    },
  }
}

function readNamedKey(key: string): string | null {
  const named = NAMED_KEY_MAP.get(key)
  if (named) return named
  if (FUNCTION_KEY_RE.test(key)) return key.toLowerCase()
  return null
}

function readNamedCode(code: string): string | null {
  return CODE_KEY_ALIASES.get(code) ?? readNamedKey(code)
}

function readPhysicalKey(
  event: KeyEventInput,
  platform: Platform
): ReadKeyPressResult {
  if (NON_PRESS_CODES.has(event.code)) {
    return { kind: "not-a-press" }
  }

  const namedCode = readNamedCode(event.code)
  if (namedCode) {
    return buildPress(namedCode, event, platform, true)
  }

  const letterMatch = PHYSICAL_LETTER_RE.exec(event.code)
  if (letterMatch) {
    return buildPress(letterMatch[1].toLowerCase(), event, platform, true)
  }

  const digitMatch = PHYSICAL_DIGIT_RE.exec(event.code)
  if (digitMatch) {
    const digit = digitMatch[1]
    const key = event.shiftKey ? US_DIGIT_SHIFTED[digit] : digit
    return buildPress(key, event, platform, false)
  }

  const numpadDigitMatch = PHYSICAL_NUMPAD_DIGIT_RE.exec(event.code)
  if (numpadDigitMatch) {
    return buildPress(numpadDigitMatch[1], event, platform, false)
  }

  const punctuation = US_PUNCTUATION_MAP.get(event.code)
  if (punctuation) {
    return buildPress(punctuation[event.shiftKey ? 1 : 0], event, platform, false)
  }

  return { kind: "not-a-press" }
}

export function readKeyPress(
  event: KeyEventInput,
  platform: Platform,
  inTextField: boolean
): ReadKeyPressResult {
  if (event.isComposing || event.keyCode === IME_KEY_CODE) {
    return { kind: "ime" }
  }

  if (platform !== "mac" && event.getModifierState?.("AltGraph")) {
    return { kind: "altgr" }
  }

  if (event.key === "Process") {
    return { kind: "ime" }
  }

  if (NON_PRESS_KEYS.has(event.key)) {
    return { kind: "not-a-press" }
  }

  const namedKey = readNamedKey(event.key)
  if (namedKey) {
    return buildPress(namedKey, event, platform, true)
  }

  if (platform !== "mac" && inTextField && event.ctrlKey && event.altKey) {
    return { kind: "altgr" }
  }

  const hasCommandModifier = event.ctrlKey || event.metaKey || event.altKey
  if (hasCommandModifier) {
    const digitMatch = PHYSICAL_DIGIT_RE.exec(event.code)
    if (digitMatch) {
      return buildPress(digitMatch[1], event, platform, true)
    }
  }

  if (platform === "mac" && event.altKey) {
    return readPhysicalKey(event, platform)
  }

  if (LATIN_LETTER_RE.test(event.key)) {
    return buildPress(lowercaseLatinLetter(event.key), event, platform, true)
  }

  if (PRINTABLE_NON_LETTER_RE.test(event.key)) {
    return buildPress(event.key, event, platform, false)
  }

  if (event.key === "Dead") {
    return { kind: "dead" }
  }

  return readPhysicalKey(event, platform)
}
