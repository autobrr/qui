/*
 * Copyright (c) 2026, s0up and the autobrr contributors.
 * SPDX-License-Identifier: GPL-2.0-or-later
 */

// i18n-namespace: common

import { describe, expect, it } from "vitest"
import type { CommandDefinition } from "./commands"
import {
  addCommandShortcut,
  DEFAULT_STORED_SHORTCUTS,
  isCommandChanged,
  moveCommandShortcut,
  removeCommandShortcut,
  resetChangedCommands,
  replaceCommandShortcut,
  serializeStoredCommandShortcuts
} from "./edit"
import { parseRawStoredCommandShortcuts, type StoredCommandShortcuts } from "./effective-set"

const NAV_DASHBOARD: CommandDefinition<string, string> = {
  id: "nav.dashboard",
  labelKey: "shortcuts.commands.openDashboard",
  group: "navigation",
  place: "everywhere",
  owner: "app-shell",
  defaults: [],
}

const TORRENT_DELETE: CommandDefinition<string, string> = {
  id: "torrent.delete",
  labelKey: "shortcuts.commands.openLogs",
  group: "torrent-actions",
  place: "torrent-list",
  owner: "bulk-actions",
  defaults: ["delete", "backspace"],
}

describe("shortcut write helpers", () => {
  it("adds shortcuts, keeps both ctrl+g and mod+g, restores removed defaults, and ignores duplicates", () => {
    const first = addCommandShortcut(NAV_DASHBOARD, null, "g")
    expect(first).toEqual({ added: ["g"], removed: [] })
    expect(serializeStoredCommandShortcuts(first)).toBe("{\"added\":[\"g\"],\"removed\":[]}")

    expect(addCommandShortcut(NAV_DASHBOARD, first, "g")).toEqual(first)
    expect(addCommandShortcut(NAV_DASHBOARD, first, "bad+key")).toEqual(first)

    const withCtrl = addCommandShortcut(NAV_DASHBOARD, null, "ctrl+g")
    const withBoth = addCommandShortcut(NAV_DASHBOARD, withCtrl, "mod+g")
    expect(withBoth).toEqual({ added: ["ctrl+g", "mod+g"], removed: [] })

    expect(addCommandShortcut(TORRENT_DELETE, null, "delete")).toEqual({ added: [], removed: [] })
    const restored = addCommandShortcut(TORRENT_DELETE, { added: [], removed: ["delete"] }, "delete")
    expect(restored).toEqual({ added: [], removed: [] })
    expect(serializeStoredCommandShortcuts(restored)).toBe("")
  })

  it("removes one of two added shortcuts, blanks when empty, and records removed defaults", () => {
    const oneLeft = removeCommandShortcut(NAV_DASHBOARD, { added: ["g", "h"], removed: [] }, "g")
    expect(oneLeft).toEqual({ added: ["h"], removed: [] })

    const empty = removeCommandShortcut(NAV_DASHBOARD, oneLeft, "h")
    expect(empty).toEqual({ added: [], removed: [] })
    expect(serializeStoredCommandShortcuts(empty)).toBe("")

    const defaultRemoved = removeCommandShortcut(TORRENT_DELETE, null, "backspace")
    expect(defaultRemoved).toEqual({ added: [], removed: ["backspace"] })
    expect(removeCommandShortcut(TORRENT_DELETE, defaultRemoved, "backspace")).toEqual(defaultRemoved)
    expect(removeCommandShortcut(NAV_DASHBOARD, null, "x")).toEqual({ added: [], removed: [] })
  })

  it("replaces added and default shortcuts, restores removed defaults, and ignores already-held targets", () => {
    const replacedInPlace = replaceCommandShortcut(NAV_DASHBOARD, { added: ["g", "h"], removed: [] }, "g", "mod+e")
    expect(replacedInPlace).toEqual({ added: ["mod+e", "h"], removed: [] })

    expect(replaceCommandShortcut(NAV_DASHBOARD, { added: ["g", "h"], removed: [] }, "g", "h")).toEqual({
      added: ["g", "h"],
      removed: [],
    })
    expect(replaceCommandShortcut(NAV_DASHBOARD, { added: ["g"], removed: [] }, "g", "g")).toEqual({
      added: ["g"],
      removed: [],
    })

    const replacedDefault = replaceCommandShortcut(TORRENT_DELETE, null, "delete", "d")
    expect(replacedDefault).toEqual({ added: ["d"], removed: ["delete"] })

    const restoredDefault = replaceCommandShortcut(TORRENT_DELETE, replacedDefault, "d", "delete")
    expect(restoredDefault).toEqual({ added: [], removed: [] })
    expect(serializeStoredCommandShortcuts(restoredDefault)).toBe("")

    expect(replaceCommandShortcut(TORRENT_DELETE, null, "delete", "backspace")).toEqual({
      added: [],
      removed: [],
    })
  })

  it("preserves unknown future key tokens during read-modify-write edits", () => {
    const raw = JSON.stringify({ added: ["future+f25", "g"], removed: ["future-default"] })
    const parsed = parseRawStoredCommandShortcuts(raw)
    expect(parsed).toEqual({ added: ["future+f25", "g"], removed: ["future-default"] })

    const afterAdd = addCommandShortcut(NAV_DASHBOARD, parsed, "h")
    expect(afterAdd).toEqual({ added: ["future+f25", "g", "h"], removed: ["future-default"] })

    const afterRemove = removeCommandShortcut(NAV_DASHBOARD, afterAdd, "g")
    expect(afterRemove).toEqual({ added: ["future+f25", "h"], removed: ["future-default"] })
  })
})

const NAV_STATISTICS: CommandDefinition<string, string> = { ...NAV_DASHBOARD, id: "nav.statistics" }
const NAV_LOGS: CommandDefinition<string, string> = { ...NAV_DASHBOARD, id: "nav.logs" }
const MOVE_COMMANDS = [NAV_DASHBOARD, NAV_LOGS, NAV_STATISTICS, TORRENT_DELETE]

function storedOf(values: Record<string, StoredCommandShortcuts>) {
  return (id: string) => values[id] ?? null
}

describe("moveCommandShortcut", () => {
  it("takes the press from every other Command that stores it, active or not, and gives it to the target", () => {
    const changes = moveCommandShortcut(MOVE_COMMANDS, storedOf({
      "nav.dashboard": { added: ["g", "h"], removed: [] },
      "nav.logs": { added: ["g"], removed: [] },
    }), "nav.statistics", "g", null)

    expect(Object.fromEntries(changes)).toEqual({
      "nav.dashboard": { added: ["h"], removed: [] },
      "nav.logs": { added: [], removed: [] },
      "nav.statistics": { added: ["g"], removed: [] },
    })
  })

  it("puts a default of another Command in its removed list, and moves a press that clashes across platforms", () => {
    const fromDefault = moveCommandShortcut(MOVE_COMMANDS, storedOf({}), "nav.statistics", "delete", null)
    expect(fromDefault.get("torrent.delete")).toEqual({ added: [], removed: ["delete"] })

    const acrossPlatforms = moveCommandShortcut(MOVE_COMMANDS, storedOf({
      "nav.dashboard": { added: ["ctrl+g"], removed: [] },
    }), "nav.statistics", "mod+g", null)
    expect(acrossPlatforms.get("nav.dashboard")).toEqual({ added: [], removed: [] })
    expect(acrossPlatforms.get("nav.statistics")).toEqual({ added: ["mod+g"], removed: [] })
  })

  it("replaces the key that the recording started on, and leaves a Command that does not hold the press out", () => {
    const changes = moveCommandShortcut(MOVE_COMMANDS, storedOf({
      "nav.dashboard": { added: ["g"], removed: [] },
      "nav.statistics": { added: ["s"], removed: [] },
    }), "nav.statistics", "g", "s")

    expect(changes.get("nav.statistics")).toEqual({ added: ["g"], removed: [] })
    expect(changes.has("nav.logs")).toBe(false)
    expect(changes.has("torrent.delete")).toBe(false)
  })

  it("still gives the press to the target when another browser reset the key that the recording started on", () => {
    const changes = moveCommandShortcut(MOVE_COMMANDS, storedOf({
      "nav.dashboard": { added: ["g"], removed: [] },
    }), "nav.statistics", "g", "s")

    expect(changes.get("nav.statistics")).toEqual({ added: ["g"], removed: [] })
    expect(changes.get("nav.dashboard")).toEqual({ added: [], removed: [] })
  })
})

describe("reset", () => {
  it("writes the same blank value as a remove of the last key", () => {
    expect(serializeStoredCommandShortcuts(DEFAULT_STORED_SHORTCUTS)).toBe("")
    expect(serializeStoredCommandShortcuts(removeCommandShortcut(NAV_DASHBOARD, { added: ["g"], removed: [] }, "g"))).toBe("")
  })

  it("resets only the changed Commands", () => {
    const values = {
      "nav.dashboard": { added: ["g"], removed: [] },
      "nav.logs": { added: [], removed: [] },
      "torrent.delete": { added: [], removed: ["backspace"] },
    }
    expect(isCommandChanged(values["nav.logs"])).toBe(false)
    expect(isCommandChanged(null)).toBe(false)
    expect(Object.fromEntries(resetChangedCommands(MOVE_COMMANDS, storedOf(values)))).toEqual({
      "nav.dashboard": DEFAULT_STORED_SHORTCUTS,
      "torrent.delete": DEFAULT_STORED_SHORTCUTS,
    })
  })
})
