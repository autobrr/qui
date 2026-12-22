/*
 * Copyright (c) 2026, s0up and the autobrr contributors.
 * SPDX-License-Identifier: GPL-2.0-or-later
 */

// i18n-namespace: common

import { describe, expect, it } from "vitest"
import type { CommandDefinition } from "./commands"
import { buildEffectiveShortcuts, type ShortcutLookup } from "./effective-set"
import type { KeyPress, Platform } from "./press"
import {
  resolveShortcutAction,
  type ControlFocusKind,
  type FocusContext,
  type ShortcutKeyEvent,
  type ShortcutScreenContext
} from "./resolver"
import { parseShortcut, resolvedPressKey } from "./shortcut"

const NO_FOCUS: FocusContext = { inField: false, controls: [], inDetailsPanel: false }
const FIELD_FOCUS: FocusContext = { inField: true, controls: [], inDetailsPanel: false }

const TEST_COMMANDS: readonly CommandDefinition<string, string>[] = [
  { id: "nav.dashboard", labelKey: "shortcuts.commands.openDashboard", group: "navigation", place: "everywhere", owner: "app-shell", defaults: [] },
  { id: "instance.1", labelKey: "shortcuts.commands.openInstance1", group: "instances", place: "everywhere", owner: "app-shell", defaults: [] },
  { id: "torrent.pause", labelKey: "shortcuts.commands.openLogs", group: "torrent-actions", place: "torrent-list", owner: "bulk-actions", defaults: [] },
]

const keyEvent = (overrides: Partial<ShortcutKeyEvent> = {}): ShortcutKeyEvent => ({
  key: "g", code: "KeyG", ctrlKey: false, altKey: false, shiftKey: false, metaKey: false,
  isComposing: false, keyCode: 0, defaultPrevented: false, repeat: false, ...overrides,
})

const screen = (overrides: Partial<ShortcutScreenContext> = {}): ShortcutScreenContext => ({
  platform: "other", onTorrentList: true, focus: NO_FOCUS, overlayOpen: false, recording: false, ...overrides,
})

const effectiveFor = (stored: Record<string, string[]>) =>
  buildEffectiveShortcuts(
    TEST_COMMANDS,
    Object.fromEntries(Object.entries(stored).map(([id, added]) => [id, JSON.stringify({ added, removed: [] })]))
  )

function directLookup(entries: readonly [string, CommandDefinition<string, string>][]): ShortcutLookup<string, string> {
  const macMap = new Map<string, CommandDefinition<string, string>>()
  const otherMap = new Map<string, CommandDefinition<string, string>>()
  for (const [raw, command] of entries) {
    const press = parseShortcut(raw)
    if (!press) throw new Error(`invalid shortcut: ${raw}`)
    macMap.set(resolvedPressKey(press, "mac"), command)
    otherMap.set(resolvedPressKey(press, "other"), command)
  }
  return {
    isEmpty: entries.length === 0,
    lookup: (press: KeyPress, platform: Platform) =>
      (platform === "mac" ? macMap : otherMap).get(resolvedPressKey(press, platform)),
  }
}

describe("resolveShortcutAction", () => {
  const baseEffective = effectiveFor({ "nav.dashboard": ["g", "mod+shift+d"], "torrent.pause": ["p"] })

  it.each([
    ["handled press", keyEvent({ defaultPrevented: true }), screen(), true, { kind: "none" }],
    ["IME isComposing", keyEvent({ isComposing: true }), screen(), true, { kind: "none" }],
    ["IME keyCode 229", keyEvent({ keyCode: 229 }), screen(), true, { kind: "none" }],
    ["bare modifier", keyEvent({ key: "Shift", code: "ShiftLeft", shiftKey: true }), screen(), true, { kind: "none" }],
    ["recorder switch on", keyEvent(), screen({ recording: true }), true, { kind: "none" }],
    ["unbound press", keyEvent({ key: "x", code: "KeyX" }), screen(), true, { kind: "none" }],
    ["torrent-list command off torrent list", keyEvent({ key: "p", code: "KeyP" }), screen({ onTorrentList: false }), true, { kind: "none" }],
    ["torrent-list command on torrent list", keyEvent({ key: "p", code: "KeyP" }), screen({ onTorrentList: true }), true, { kind: "run", commandId: "torrent.pause" }],
    ["cannot run swallows press", keyEvent(), screen(), false, { kind: "swallow" }],
    ["repeat swallows held key", keyEvent({ repeat: true }), screen(), true, { kind: "swallow" }],
    ["quiet rule 4: overlay stops commands", keyEvent({ key: "D", code: "KeyD", ctrlKey: true, shiftKey: true }), screen({ overlayOpen: true }), true, { kind: "none" }],
    ["quiet rule 5: details panel stops a torrent action", keyEvent({ key: "p", code: "KeyP" }), screen({ focus: { ...NO_FOCUS, inDetailsPanel: true } }), true, { kind: "none" }],
    ["quiet rule 5: details panel stops a torrent action that cannot run", keyEvent({ key: "p", code: "KeyP" }), screen({ focus: { ...NO_FOCUS, inDetailsPanel: true } }), false, { kind: "none" }],
    ["quiet rule 5: details panel keeps navigation", keyEvent(), screen({ focus: { ...NO_FOCUS, inDetailsPanel: true } }), true, { kind: "run", commandId: "nav.dashboard" }],
  ] as const)("%s", (_name, event, ctx, canRun, expected) => {
    expect(resolveShortcutAction({ event, context: ctx, effectiveSet: baseEffective, canRun: () => canRun })).toEqual(expected)
  })

  describe("quiet rule 1: a field keeps the keys that type", () => {
    const fieldSet = effectiveFor({
      "nav.dashboard": ["g", "alt+g", "mod+shift+d", "f4"],
      "instance.1": ["mod+1"],
      "torrent.pause": ["p", "mod+shift+p", "f6"],
    })

    it.each([
      ["plain letter for navigation", keyEvent(), "other", { kind: "none" }],
      ["alt alone on non-mac", keyEvent({ altKey: true }), "other", { kind: "none" }],
      ["option alone on mac", keyEvent({ key: "©", altKey: true }), "mac", { kind: "none" }],
      ["mod+shift+d on non-mac", keyEvent({ key: "D", code: "KeyD", ctrlKey: true, shiftKey: true }), "other", { kind: "run", commandId: "nav.dashboard" }],
      ["mod+shift+d on mac", keyEvent({ key: "D", code: "KeyD", metaKey: true, shiftKey: true }), "mac", { kind: "run", commandId: "nav.dashboard" }],
      ["function key for navigation", keyEvent({ key: "F4", code: "F4" }), "other", { kind: "run", commandId: "nav.dashboard" }],
      ["mod+digit for instance", keyEvent({ key: "1", code: "Digit1", ctrlKey: true }), "other", { kind: "run", commandId: "instance.1" }],
      ["plain torrent action", keyEvent({ key: "p", code: "KeyP" }), "other", { kind: "none" }],
      ["mod+shift torrent action", keyEvent({ key: "P", code: "KeyP", ctrlKey: true, shiftKey: true }), "other", { kind: "none" }],
      ["function key torrent action", keyEvent({ key: "F6", code: "F6" }), "other", { kind: "none" }],
    ] as const)("%s", (_name, event, platform, expected) => {
      expect(resolveShortcutAction({
        event,
        context: screen({ platform, focus: FIELD_FOCUS }),
        effectiveSet: fieldSet,
        canRun: () => true,
      })).toEqual(expected)
    })
  })

  describe("quiet rule 2: a field keeps its editing keys", () => {
    const dashboard = TEST_COMMANDS[0]

    const editingCases: readonly [string, Platform, ShortcutKeyEvent][] = [
      ...["a", "c", "x", "v", "z", "y"].flatMap((letter): [string, Platform, ShortcutKeyEvent][] => [
        [`ctrl+${letter}`, "other", keyEvent({ key: letter, code: `Key${letter.toUpperCase()}`, ctrlKey: true })],
        [`meta+shift+${letter}`, "mac", keyEvent({ key: letter.toUpperCase(), code: `Key${letter.toUpperCase()}`, metaKey: true, shiftKey: true })],
      ]),
      ...([
        ["arrowup", "ArrowUp"], ["arrowdown", "ArrowDown"], ["arrowleft", "ArrowLeft"], ["arrowright", "ArrowRight"],
        ["home", "Home"], ["end", "End"], ["backspace", "Backspace"], ["delete", "Delete"], ["insert", "Insert"],
      ] as const).flatMap(([canonical, domKey]): [string, Platform, ShortcutKeyEvent][] => [
        [`ctrl+${canonical}`, "other", keyEvent({ key: domKey, code: domKey, ctrlKey: true })],
        [`meta+shift+${canonical}`, "mac", keyEvent({ key: domKey, code: domKey, metaKey: true, shiftKey: true })],
        [`alt+${canonical}`, "other", keyEvent({ key: domKey, code: domKey, altKey: true })],
      ]),
      ["ctrl+enter", "other", keyEvent({ key: "Enter", code: "Enter", ctrlKey: true })],
      ["meta+shift+enter", "mac", keyEvent({ key: "Enter", code: "Enter", metaKey: true, shiftKey: true })],
      ["ctrl+e", "mac", keyEvent({ key: "e", code: "KeyE", ctrlKey: true })],
      ["ctrl+shift+d", "mac", keyEvent({ key: "D", code: "KeyD", ctrlKey: true, shiftKey: true })],
    ]

    it.each(editingCases)("keeps %s (%s) inside a field", (shortcut, platform, event) => {
      expect(resolveShortcutAction({
        event,
        context: screen({ platform, focus: FIELD_FOCUS }),
        effectiveSet: directLookup([[shortcut, dashboard]]),
        canRun: () => true,
      })).toEqual({ kind: "none" })
    })

    it("allows non-editing Ctrl+d on non-mac and Cmd+d on mac inside a field", () => {
      const lookup = directLookup([["mod+d", dashboard]])
      expect(resolveShortcutAction({
        event: keyEvent({ key: "d", code: "KeyD", ctrlKey: true }),
        context: screen({ platform: "other", focus: FIELD_FOCUS }),
        effectiveSet: lookup,
        canRun: () => true,
      })).toEqual({ kind: "run", commandId: "nav.dashboard" })
      expect(resolveShortcutAction({
        event: keyEvent({ key: "d", code: "KeyD", metaKey: true }),
        context: screen({ platform: "mac", focus: FIELD_FOCUS }),
        effectiveSet: lookup,
        canRun: () => true,
      })).toEqual({ kind: "run", commandId: "nav.dashboard" })
    })
  })

  describe("quiet rule 3: a control keeps its own keys", () => {
    const dashboard = TEST_COMMANDS[0]
    const enterSpaceControls: readonly ControlFocusKind[] = [
      "button", "link", "checkbox", "radio", "switch", "tab", "menuitem", "option", "summary",
    ]
    const arrowControls: readonly ControlFocusKind[] = [
      "tab", "slider", "radio", "combobox", "listbox", "treeitem",
    ]

    it.each(
      enterSpaceControls.flatMap((control): [ControlFocusKind, string, ShortcutKeyEvent][] => [
        [control, "enter", keyEvent({ key: "Enter", code: "Enter" })],
        [control, "space", keyEvent({ key: " ", code: "Space" })],
      ])
    )("keeps %s %s", (control, shortcut, event) => {
      expect(resolveShortcutAction({
        event,
        context: screen({ focus: { inField: false, controls: [control], inDetailsPanel: false } }),
        effectiveSet: directLookup([[shortcut, dashboard]]),
        canRun: () => true,
      })).toEqual({ kind: "none" })
    })

    it.each(arrowControls)("keeps modified arrow on %s", (control) => {
      expect(resolveShortcutAction({
        event: keyEvent({ key: "ArrowLeft", code: "ArrowLeft", altKey: true }),
        context: screen({ focus: { inField: false, controls: [control], inDetailsPanel: false } }),
        effectiveSet: directLookup([["alt+arrowleft", dashboard]]),
        canRun: () => true,
      })).toEqual({ kind: "none" })
    })

    it("allows unrelated shortcuts on focused controls", () => {
      const lookup = directLookup([["g", dashboard], ["mod+space", dashboard], ["alt+arrowleft", dashboard]])
      const buttonCtx = screen({ focus: { inField: false, controls: ["button"], inDetailsPanel: false } })
      expect(resolveShortcutAction({ event: keyEvent(), context: buttonCtx, effectiveSet: lookup, canRun: () => true }))
        .toEqual({ kind: "run", commandId: "nav.dashboard" })
      expect(resolveShortcutAction({ event: keyEvent({ key: " ", code: "Space", ctrlKey: true }), context: buttonCtx, effectiveSet: lookup, canRun: () => true }))
        .toEqual({ kind: "run", commandId: "nav.dashboard" })
      expect(resolveShortcutAction({ event: keyEvent({ key: "ArrowLeft", code: "ArrowLeft", altKey: true }), context: buttonCtx, effectiveSet: lookup, canRun: () => true }))
        .toEqual({ kind: "run", commandId: "nav.dashboard" })
    })
  })
})
