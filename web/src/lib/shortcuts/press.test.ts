/*
 * Copyright (c) 2025-2026, s0up and the autobrr contributors.
 * SPDX-License-Identifier: GPL-2.0-or-later
 */

import { describe, expect, it } from "vitest"
import {
  readKeyPress,
  type KeyEventInput,
  type KeyPress,
  type Platform,
  type ReadKeyPressResult
} from "./press"

interface EventSpec {
  key: string
  code?: string
  ctrlKey?: boolean
  altKey?: boolean
  shiftKey?: boolean
  metaKey?: boolean
  altGraph?: boolean
  isComposing?: boolean
  keyCode?: number
}

function keyEvent(spec: EventSpec): KeyEventInput {
  const altGraph = spec.altGraph ?? false
  return {
    key: spec.key,
    code: spec.code ?? "",
    ctrlKey: spec.ctrlKey ?? false,
    altKey: spec.altKey ?? false,
    shiftKey: spec.shiftKey ?? false,
    metaKey: spec.metaKey ?? false,
    isComposing: spec.isComposing ?? false,
    keyCode: spec.keyCode ?? 0,
    getModifierState: (state: string) => state === "AltGraph" && altGraph,
  }
}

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

const ok = (key: string, mods?: Partial<Omit<KeyPress, "key">>): ReadKeyPressResult => ({
  kind: "press",
  press: press(key, mods),
})

describe("readKeyPress", () => {
  const cases: [string, EventSpec, Platform, boolean, ReadKeyPressResult][] = [
    ["mod on macOS from Cmd+E", { key: "e", code: "KeyE", metaKey: true }, "mac", false, ok("e", { mod: true })],
    ["Ctrl on macOS stays ctrl", { key: "e", code: "KeyE", ctrlKey: true }, "mac", false, ok("e", { ctrl: true })],
    ["mod outside macOS from Ctrl+E", { key: "e", code: "KeyE", ctrlKey: true }, "other", false, ok("e", { mod: true })],
    ["Meta outside macOS stays meta", { key: "e", code: "KeyE", metaKey: true }, "other", false, ok("e", { meta: true })],
    ["/ on US layout", { key: "/", code: "Slash" }, "other", false, ok("/")],
    ["? on US layout drops Shift", { key: "?", code: "Slash", shiftKey: true }, "other", false, ok("?")],
    ["/ on Nordic layout drops Shift", { key: "/", code: "Digit7", shiftKey: true }, "other", false, ok("/")],
    ["? on Nordic layout drops Shift", { key: "?", code: "Minus", shiftKey: true }, "other", false, ok("?")],
    ["/ on French AZERTY drops Shift", { key: "/", code: "Period", shiftKey: true }, "other", false, ok("/")],
    ["? on French AZERTY drops Shift", { key: "?", code: "KeyM", shiftKey: true }, "other", false, ok("?")],
    ["printable sign § drops Shift", { key: "§", code: "Backquote", shiftKey: true }, "other", false, ok("§")],
    ["printable sign £ drops Shift", { key: "£", code: "Digit3", shiftKey: true }, "other", false, ok("£")],
    ["Cyrillic letter falls back to US physical key", { key: "л", code: "KeyK" }, "other", false, ok("k")],
    ["Cyrillic uppercase keeps Shift via US physical key", { key: "Л", code: "KeyK", shiftKey: true }, "other", false, ok("k", { shift: true })],
    ["Cyrillic letter on punctuation physical key drops Shift", { key: "Ж", code: "Semicolon", shiftKey: true }, "other", false, ok(":")],
    ["Greek letter falls back to US physical key", { key: "α", code: "KeyA" }, "other", false, ok("a")],
    ["Unidentified key falls back to US physical key", { key: "Unidentified", code: "KeyK" }, "other", false, ok("k")],
    ["Unidentified key with unknown code gives not-a-press", { key: "Unidentified", code: "Unknown" }, "other", false, { kind: "not-a-press" }],
    ["dead key gives dead", { key: "Dead", code: "Quote" }, "other", false, { kind: "dead" }],
    ["Option+A on macOS uses physical key", { key: "å", code: "KeyA", altKey: true }, "mac", false, ok("a", { alt: true })],
    ["Option+E on macOS uses physical key instead of Dead", { key: "Dead", code: "KeyE", altKey: true }, "mac", false, ok("e", { alt: true })],
    ["Option+Space on macOS uses physical space", { key: "\u00A0", code: "Space", altKey: true }, "mac", false, ok("space", { alt: true })],
    ["Option+IntlBackslash on ISO Mac uses physical key", { key: "≤", code: "IntlBackslash", altKey: true }, "mac", false, ok("\\", { alt: true })],
    ["Option+Shift+1 on macOS keeps digit and Shift", { key: "⁄", code: "Digit1", altKey: true, shiftKey: true }, "mac", false, ok("1", { alt: true, shift: true })],
    ["Option in Firefox on macOS ignores AltGraph", { key: "å", code: "KeyA", altKey: true, altGraph: true }, "mac", false, ok("a", { alt: true })],
    ["AltGr with key that types a character gives altgr", { key: "@", code: "KeyQ", altGraph: true }, "other", false, { kind: "altgr" }],
    ["AltGr with key that types none gives altgr", { key: "x", code: "KeyX", altGraph: true }, "other", false, { kind: "altgr" }],
    ["Ctrl+Alt outside text field is a press", { key: "p", code: "KeyP", ctrlKey: true, altKey: true }, "other", false, ok("p", { mod: true, alt: true })],
    ["Ctrl+Alt inside text field outside macOS gives altgr", { key: "p", code: "KeyP", ctrlKey: true, altKey: true }, "other", true, { kind: "altgr" }],
    ["Ctrl+Option inside text field on macOS is a press", { key: "π", code: "KeyP", ctrlKey: true, altKey: true }, "mac", true, ok("p", { ctrl: true, alt: true })],
    ["Ctrl+1 on French AZERTY uses physical digit", { key: "&", code: "Digit1", ctrlKey: true }, "other", false, ok("1", { mod: true })],
    ["Ctrl+Shift+1 on French AZERTY keeps digit and Shift", { key: "1", code: "Digit1", ctrlKey: true, shiftKey: true }, "other", false, ok("1", { mod: true, shift: true })],
    ["ø on Nordic layout is lowercase Latin letter", { key: "ø", code: "Semicolon" }, "other", false, ok("ø")],
    ["Shift+ø keeps Shift and lowercases letter", { key: "Ø", code: "Semicolon", shiftKey: true }, "other", false, ok("ø", { shift: true })],
    ["space bar becomes named key space", { key: " ", code: "Space" }, "other", false, ok("space")],
    ["Pause named key becomes pause", { key: "Pause", code: "Pause" }, "other", false, ok("pause")],
    ["ContextMenu named key becomes contextmenu", { key: "ContextMenu", code: "ContextMenu" }, "other", false, ok("contextmenu")],
    ["Shift with a letter keeps Shift", { key: "K", code: "KeyK", shiftKey: true }, "other", false, ok("k", { shift: true })],
    ["Shift with a digit alone drops Shift", { key: "!", code: "Digit1", shiftKey: true }, "other", false, ok("!")],
    ["Ctrl+Shift with a digit keeps digit and Shift", { key: "!", code: "Digit1", ctrlKey: true, shiftKey: true }, "other", false, ok("1", { mod: true, shift: true })],
    ["Shift with a named key keeps Shift", { key: "ArrowDown", code: "ArrowDown", shiftKey: true }, "other", false, ok("arrowdown", { shift: true })],
    ["Shift with space keeps Shift", { key: " ", code: "Space", shiftKey: true }, "other", false, ok("space", { shift: true })],
    ["modifier key alone gives not-a-press", { key: "Control", code: "ControlLeft", ctrlKey: true }, "other", false, { kind: "not-a-press" }],
    ["lock key alone gives not-a-press", { key: "CapsLock", code: "CapsLock" }, "other", false, { kind: "not-a-press" }],
    ["Process key gives ime", { key: "Process", code: "KeyA" }, "other", false, { kind: "ime" }],
    ["isComposing gives ime", { key: "a", code: "KeyA", isComposing: true }, "other", true, { kind: "ime" }],
    ["keyCode 229 gives ime", { key: "Unidentified", code: "KeyA", keyCode: 229 }, "other", true, { kind: "ime" }],
  ]

  it.each(cases)("%s", (_name, event, platform, inTextField, expected) => {
    expect(readKeyPress(keyEvent(event), platform, inTextField)).toEqual(expected)
  })

  it("accepts a DOM KeyboardEvent directly", () => {
    const domEvent = new KeyboardEvent("keydown", { key: "k", code: "KeyK", ctrlKey: true, shiftKey: true })
    expect(readKeyPress(domEvent, "other", false)).toEqual(ok("k", { mod: true, shift: true }))
  })

  describe("What Windows reports", () => {
    interface WindowsSpecRow {
      name: string
      variants: { event: EventSpec; outsideTextField: ReadKeyPressResult; inTextField: ReadKeyPressResult }[]
    }

    const windowsSpecRows: WindowsSpecRow[] = [
      {
        name: "German: AltGr+Q (@)",
        variants: [{ event: { key: "@", code: "KeyQ", altGraph: true }, outsideTextField: { kind: "altgr" }, inTextField: { kind: "altgr" } }],
      },
      {
        name: "German: left Ctrl + left Alt + Q (@, the limit)",
        variants: [{ event: { key: "@", code: "KeyQ", altGraph: true }, outsideTextField: { kind: "altgr" }, inTextField: { kind: "altgr" } }],
      },
      {
        name: "German: AltGr+X and AltGr+5 (type nothing)",
        variants: [
          { event: { key: "x", code: "KeyX", altGraph: true }, outsideTextField: { kind: "altgr" }, inTextField: { kind: "altgr" } },
          { event: { key: "5", code: "Digit5", altGraph: true }, outsideTextField: { kind: "altgr" }, inTextField: { kind: "altgr" } },
        ],
      },
      {
        name: "German: left Ctrl + left Alt + X, 5, or P",
        variants: [
          { event: { key: "x", code: "KeyX", ctrlKey: true, altKey: true }, outsideTextField: ok("x", { mod: true, alt: true }), inTextField: { kind: "altgr" } },
          { event: { key: "5", code: "Digit5", ctrlKey: true, altKey: true }, outsideTextField: ok("5", { mod: true, alt: true }), inTextField: { kind: "altgr" } },
          { event: { key: "p", code: "KeyP", ctrlKey: true, altKey: true }, outsideTextField: ok("p", { mod: true, alt: true }), inTextField: { kind: "altgr" } },
        ],
      },
      {
        name: "German: Shift+AltGr+Q (Q)",
        variants: [{ event: { key: "Q", code: "KeyQ", shiftKey: true, altGraph: true }, outsideTextField: { kind: "altgr" }, inTextField: { kind: "altgr" } }],
      },
      {
        name: "Norwegian: AltGr+2 (@) and AltGr+5 (€)",
        variants: [
          { event: { key: "@", code: "Digit2", altGraph: true }, outsideTextField: { kind: "altgr" }, inTextField: { kind: "altgr" } },
          { event: { key: "€", code: "Digit5", altGraph: true }, outsideTextField: { kind: "altgr" }, inTextField: { kind: "altgr" } },
        ],
      },
      {
        name: "Norwegian: left Ctrl + left Alt + 2 or 5 (the limit)",
        variants: [
          { event: { key: "@", code: "Digit2", altGraph: true }, outsideTextField: { kind: "altgr" }, inTextField: { kind: "altgr" } },
          { event: { key: "€", code: "Digit5", altGraph: true }, outsideTextField: { kind: "altgr" }, inTextField: { kind: "altgr" } },
        ],
      },
      {
        name: "Norwegian: AltGr+Q (types nothing)",
        variants: [{ event: { key: "q", code: "KeyQ", altGraph: true }, outsideTextField: { kind: "altgr" }, inTextField: { kind: "altgr" } }],
      },
      {
        name: "Norwegian: left Ctrl + left Alt + Q",
        variants: [{ event: { key: "q", code: "KeyQ", ctrlKey: true, altKey: true }, outsideTextField: ok("q", { mod: true, alt: true }), inTextField: { kind: "altgr" } }],
      },
      {
        name: "US: Ctrl+Alt+Q (left or right Alt)",
        variants: [{ event: { key: "q", code: "KeyQ", ctrlKey: true, altKey: true }, outsideTextField: ok("q", { mod: true, alt: true }), inTextField: { kind: "altgr" } }],
      },
      {
        name: "US: right Alt+Q gives alt+q",
        variants: [{ event: { key: "q", code: "KeyQ", altKey: true }, outsideTextField: ok("q", { alt: true }), inTextField: ok("q", { alt: true }) }],
      },
      {
        name: "US International: ' (Dead)",
        variants: [{ event: { key: "Dead", code: "Quote" }, outsideTextField: { kind: "dead" }, inTextField: { kind: "dead" } }],
      },
      {
        name: "US International: AltGr+Q and left Ctrl + left Alt + Q (ä)",
        variants: [{ event: { key: "ä", code: "KeyQ", altGraph: true }, outsideTextField: { kind: "altgr" }, inTextField: { kind: "altgr" } }],
      },
      {
        name: "any: F2 and Ctrl+Alt+F2",
        variants: [
          { event: { key: "F2", code: "F2" }, outsideTextField: ok("f2"), inTextField: ok("f2") },
          { event: { key: "F2", code: "F2", ctrlKey: true, altKey: true }, outsideTextField: ok("f2", { mod: true, alt: true }), inTextField: { kind: "altgr" } },
        ],
      },
      {
        name: "Canadian Multilingual Standard: right Ctrl alone (Chrome and Firefox)",
        variants: [
          { event: { key: "Unidentified", code: "ControlRight" }, outsideTextField: { kind: "not-a-press" }, inTextField: { kind: "not-a-press" } },
          { event: { key: "", code: "ControlRight" }, outsideTextField: { kind: "not-a-press" }, inTextField: { kind: "not-a-press" } },
        ],
      },
      {
        name: "Canadian Multilingual Standard: right Ctrl+A (æ)",
        variants: [{ event: { key: "æ", code: "KeyA" }, outsideTextField: ok("æ"), inTextField: ok("æ") }],
      },
    ]

    it.each(windowsSpecRows)("$name", ({ variants }) => {
      for (const variant of variants) {
        expect(readKeyPress(keyEvent(variant.event), "other", false)).toEqual(variant.outsideTextField)
        expect(readKeyPress(keyEvent(variant.event), "other", true)).toEqual(variant.inTextField)
      }
    })
  })
})
