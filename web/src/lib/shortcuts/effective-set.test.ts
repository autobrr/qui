/*
 * Copyright (c) 2026, s0up and the autobrr contributors.
 * SPDX-License-Identifier: GPL-2.0-or-later
 */

// i18n-namespace: common

import { describe, expect, it } from "vitest"
import type { CommandDefinition } from "./commands"
import { moveCommandShortcut, resetChangedCommands } from "./edit"
import {
  buildEffectiveShortcuts,
  parseStoredCommandShortcuts,
  serializeStoredCommandShortcuts,
  shortcutSettingKey
} from "./effective-set"
import { parseShortcut } from "./shortcut"

const press = (raw: string) => {
  const parsed = parseShortcut(raw)
  if (!parsed) throw new Error(`invalid test shortcut: ${raw}`)
  return parsed
}

const stored = (added: string[] = [], removed: string[] = []) => JSON.stringify({ added, removed })

const TEST_COMMANDS: readonly CommandDefinition<string, string>[] = [
  { id: "nav.automations", labelKey: "shortcuts.commands.openAutomations", group: "navigation", place: "everywhere", owner: "app-shell", defaults: [] },
  { id: "nav.backups", labelKey: "shortcuts.commands.openBackups", group: "navigation", place: "everywhere", owner: "app-shell", defaults: [] },
  { id: "nav.dashboard", labelKey: "shortcuts.commands.openDashboard", group: "navigation", place: "everywhere", owner: "app-shell", defaults: [] },
  { id: "torrent.delete", labelKey: "shortcuts.commands.openLogs", group: "torrent-actions", place: "torrent-list", owner: "bulk-actions", defaults: ["delete", "backspace"] },
  { id: "torrent.rename", labelKey: "shortcuts.commands.openRss", group: "torrent-actions", place: "torrent-list", owner: "bulk-actions", defaults: ["f2"] },
]

describe("parseStoredCommandShortcuts", () => {
  it("returns null for blank or unreadable values and drops invalid entries", () => {
    expect(shortcutSettingKey("nav.dashboard")).toBe("qui-shortcut:nav.dashboard")
    for (const raw of [null, undefined, "", "   ", "{bad", "[]", "\"g\"", "{\"added\":\"g\"}"]) {
      expect(parseStoredCommandShortcuts(raw)).toBeNull()
    }
    expect(parseStoredCommandShortcuts(JSON.stringify({ added: ["g", "bad+key", 42], removed: ["delete", ""] }))).toEqual({
      added: ["g"],
      removed: ["delete"],
    })
  })
})

describe("buildEffectiveShortcuts", () => {
  it("lets an added Shortcut win over another Command's default and supports removed defaults", () => {
    const set = buildEffectiveShortcuts(TEST_COMMANDS, {
      "nav.dashboard": stored(["delete"]),
      "torrent.delete": stored(["d"], ["backspace"]),
    })

    expect(set.lookup(press("delete"), "other")?.id).toBe("nav.dashboard")
    expect(set.lookup(press("backspace"), "other")).toBeUndefined()
    expect(set.lookup(press("d"), "other")?.id).toBe("torrent.delete")
    expect(set.byCommand.get("torrent.delete")).toEqual([
      expect.objectContaining({ shortcut: "delete", source: "default", active: false, overriddenBy: "nav.dashboard" }),
      expect.objectContaining({ shortcut: "d", source: "added", active: true }),
    ])
  })

  it("gives a clash between two added Shortcuts to the id that sorts first and keeps the loser with the winner id", () => {
    const set = buildEffectiveShortcuts(TEST_COMMANDS, {
      "nav.backups": stored(["g"]),
      "nav.automations": stored(["g"]),
    })

    expect(set.lookup(press("g"), "other")?.id).toBe("nav.automations")
    expect(set.byCommand.get("nav.backups")).toEqual([
      expect.objectContaining({ shortcut: "g", source: "added", active: false, overriddenBy: "nav.automations" }),
    ])
  })

  it("clashes mod against ctrl and against meta, while allowing ctrl and meta on different Commands", () => {
    const modVsCtrl = buildEffectiveShortcuts(TEST_COMMANDS, {
      "nav.automations": stored(["mod+e"]),
      "nav.backups": stored(["ctrl+e"]),
    })
    expect(modVsCtrl.lookup(press("ctrl+e"), "other")?.id).toBe("nav.automations")
    expect(modVsCtrl.lookup(press("meta+e"), "mac")?.id).toBe("nav.automations")
    expect(modVsCtrl.lookup(press("ctrl+e"), "mac")).toBeUndefined()
    expect(modVsCtrl.byCommand.get("nav.backups")).toEqual([
      expect.objectContaining({ shortcut: "ctrl+e", active: false, overriddenBy: "nav.automations" }),
    ])

    const modVsMeta = buildEffectiveShortcuts(TEST_COMMANDS, {
      "nav.automations": stored(["mod+e"]),
      "nav.backups": stored(["meta+e"]),
    })
    expect(modVsMeta.lookup(press("meta+e"), "mac")?.id).toBe("nav.automations")
    expect(modVsMeta.byCommand.get("nav.backups")).toEqual([
      expect.objectContaining({ shortcut: "meta+e", active: false, overriddenBy: "nav.automations" }),
    ])

    const ctrlAndMeta = buildEffectiveShortcuts(TEST_COMMANDS, {
      "nav.automations": stored(["ctrl+e"]),
      "nav.backups": stored(["meta+e"]),
    })
    expect(ctrlAndMeta.lookup(press("ctrl+e"), "mac")?.id).toBe("nav.automations")
    expect(ctrlAndMeta.lookup(press("meta+e"), "mac")?.id).toBe("nav.backups")
  })

  it("keeps both ctrl+g and mod+g on the same Command on macOS in either order", () => {
    for (const added of [["ctrl+g", "mod+g"], ["mod+g", "ctrl+g"]]) {
      const set = buildEffectiveShortcuts(TEST_COMMANDS, {
        "nav.dashboard": stored(added),
      })
      expect(set.lookup(press("ctrl+g"), "mac")?.id).toBe("nav.dashboard")
      expect(set.lookup(press("meta+g"), "mac")?.id).toBe("nav.dashboard")
      expect(set.lookup(press("ctrl+g"), "other")?.id).toBe("nav.dashboard")
      expect(set.byCommand.get("nav.dashboard")?.filter((entry) => entry.active).map((entry) => entry.shortcut)).toEqual(added)
    }
  })

  it("drops unknown ids and fixed keys, treats blank values as defaults, and marks empty sets", () => {
    const empty = buildEffectiveShortcuts(TEST_COMMANDS.slice(0, 3), {})
    expect(empty.isEmpty).toBe(true)

    const set = buildEffectiveShortcuts(TEST_COMMANDS, {
      "nav.unknown": stored(["u"]),
      "torrent.rename": "",
      "nav.dashboard": stored(["arrowdown", "mod+k", "/", "enter", "escape", "ctrl+a", "mod+shift+d"]),
    })

    expect(set.byCommand.has("nav.unknown")).toBe(false)
    expect(set.lookup(press("u"), "other")).toBeUndefined()
    expect(set.lookup(press("f2"), "other")?.id).toBe("torrent.rename")
    for (const fixed of ["arrowdown", "mod+k", "/", "enter", "escape", "ctrl+a"]) {
      expect(set.lookup(press(fixed), "other")).toBeUndefined()
    }
    expect(set.lookup(press("meta+shift+d"), "mac")?.id).toBe("nav.dashboard")
    expect(set.lookup(press("ctrl+shift+d"), "mac")).toBeUndefined()
    expect(set.lookup(press("ctrl+shift+d"), "other")?.id).toBe("nav.dashboard")
  })
})

describe("the effective set after a move and a reset", () => {
  const values = {
    "nav.automations": stored(["g"]),
    "nav.backups": stored(["g"]),
    "torrent.delete": stored([], ["backspace"]),
  }
  const read = (id: string) => parseStoredCommandShortcuts(values[id as keyof typeof values])
  const apply = (changes: ReadonlyMap<string, { added: readonly string[]; removed: readonly string[] }>) => {
    const next: Record<string, string> = { ...values }
    for (const [id, change] of changes) next[id] = serializeStoredCommandShortcuts(change)
    return buildEffectiveShortcuts(TEST_COMMANDS, next)
  }

  it("gives a moved press to the target alone, with no key left inactive", () => {
    expect(buildEffectiveShortcuts(TEST_COMMANDS, values).lookup(press("g"), "other")?.id).toBe("nav.automations")

    const set = apply(moveCommandShortcut(TEST_COMMANDS, read, "nav.dashboard", "g", null))

    expect(set.lookup(press("g"), "other")?.id).toBe("nav.dashboard")
    expect(set.byCommand.get("nav.automations")).toEqual([])
    expect(set.byCommand.get("nav.backups")).toEqual([])
  })

  it("brings back every default after a reset of all changed Commands", () => {
    const set = apply(resetChangedCommands(TEST_COMMANDS, read))

    expect(set.lookup(press("g"), "other")).toBeUndefined()
    expect(set.lookup(press("backspace"), "other")?.id).toBe("torrent.delete")
    expect(set.byCommand.get("torrent.delete")?.map((entry) => entry.shortcut)).toEqual(["delete", "backspace"])
  })
})
