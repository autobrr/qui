/*
 * Copyright (c) 2026, s0up and the autobrr contributors.
 * SPDX-License-Identifier: GPL-2.0-or-later
 */

// i18n-namespace: common

import { NAV_ITEM_DEFINITIONS } from "@/config/navigation"
import { BULK_ACTION_IDS, type BulkActionId } from "@/lib/bulk-actions"
import { describe, expect, it } from "vitest"
import {
  COMMANDS,
  NAV_COMMANDS,
  TORRENT_ACTION_COMMANDS,
  TORRENT_ACTION_SUBGROUPS,
  validateDefaultShortcuts,
  type CommandDefinition,
  type CommandId
} from "./commands"
import { registerCommandOwner, type OwnerHandlers } from "./listener"

const cmd = (
  id: string,
  defaults: readonly string[],
  group: CommandDefinition["group"] = "navigation",
  place: CommandDefinition["place"] = "everywhere"
): CommandDefinition<string, string> => ({
  id,
  labelKey: "shortcuts.commands.openDashboard",
  group,
  place,
  owner: "app-shell",
  defaults,
})

describe("COMMANDS", () => {
  it("builds one Open Command for every sidebar entry without duplicating the list", () => {
    expect(NAV_COMMANDS).toHaveLength(NAV_ITEM_DEFINITIONS.length)
    for (const item of NAV_ITEM_DEFINITIONS) {
      expect(COMMANDS.find((command) => command.id === `nav.${item.id}`)).toEqual({
        id: `nav.${item.id}`,
        labelKey: item.labelKey,
        group: "navigation",
        place: "everywhere",
        owner: "app-shell",
        defaults: [],
      })
    }
  })

  it("has unique command ids and valid defaults", () => {
    expect(new Set(COMMANDS.map((c) => c.id)).size).toBe(COMMANDS.length)
    expect(validateDefaultShortcuts(COMMANDS)).toEqual([])
  })

  it("gives Delete, Backspace, and F2 as the only default keys", () => {
    const defaults = COMMANDS.filter((command) => command.defaults.length > 0)
      .map((command) => [command.id, command.defaults])
    expect(defaults).toEqual([
      ["torrent.delete", ["delete", "backspace"]],
      ["torrent.rename", ["f2"]],
    ])
  })

  it("makes a torrent action Command of each Bulk action, in a sub-group, on the torrent list", () => {
    expect(TORRENT_ACTION_COMMANDS.map((command) => command.id).sort())
      .toEqual(BULK_ACTION_IDS.filter((id) => id !== "torrent.cancel-scheduled-delete").sort())
    for (const command of TORRENT_ACTION_COMMANDS) {
      expect(command).toMatchObject({ group: "torrent-actions", place: "torrent-list", owner: "bulk-actions" })
      expect(TORRENT_ACTION_SUBGROUPS).toContain(command.subgroup)
    }
  })

  it("lists the torrent actions in the order of their sub-groups", () => {
    const subgroupOrder = TORRENT_ACTION_COMMANDS.map((command) => TORRENT_ACTION_SUBGROUPS.indexOf(command.subgroup))
    expect(subgroupOrder).toEqual([...subgroupOrder].sort((left, right) => left - right))
  })
})

describe("validateDefaultShortcuts", () => {
  it("fails on clashing defaults, fixed-key defaults, and unparseable defaults", () => {
    const clashErrors = validateDefaultShortcuts([
      cmd("test.first", ["mod+e"]),
      cmd("test.second", ["ctrl+e"], "torrent-actions", "torrent-list"),
    ])
    expect(clashErrors).toHaveLength(1)
    expect(clashErrors[0]).toContain("test.first")
    expect(clashErrors[0]).toContain("test.second")

    const fixedErrors = validateDefaultShortcuts([cmd("test.fixed", ["arrowdown"])])
    expect(fixedErrors).toHaveLength(1)
    expect(fixedErrors[0]).toContain("fixed")

    const invalidErrors = validateDefaultShortcuts([cmd("test.invalid", ["not+a+shortcut"])])
    expect(invalidErrors).toHaveLength(1)

    expect(validateDefaultShortcuts([
      cmd("torrent.delete", ["delete", "backspace"], "torrent-actions", "torrent-list"),
      cmd("torrent.rename", ["f2"], "torrent-actions", "torrent-list"),
    ])).toEqual([])
  })
})

type IsAssignable<From, To> = [From] extends [To] ? true : false
type AssertFalse<T extends false> = T
type AssertTrue<T extends true> = T

type IsExactly<A, B> = [A] extends [B] ? ([B] extends [A] ? true : false) : false

describe("Bulk action Command type check", () => {
  it("leaves only Cancel scheduled delete without a Command", () => {
    const withoutCommand: AssertTrue<IsExactly<Exclude<BulkActionId, CommandId>, "torrent.cancel-scheduled-delete">> = true
    expect(withoutCommand).toBe(true)
  })
})

describe("owner registration type check", () => {
  it("rejects an owner that leaves out one of its Commands at compile time", () => {
    type IncompleteAppShell = Omit<OwnerHandlers<"app-shell">, "nav.dashboard">
    type RegisterParam = Parameters<typeof registerCommandOwner<"app-shell">>[1]

    const rejectedByHandlers: AssertFalse<IsAssignable<IncompleteAppShell, OwnerHandlers<"app-shell">>> = false
    const rejectedByRegister: AssertFalse<IsAssignable<IncompleteAppShell, RegisterParam>> = false
    const completeAccepted: AssertTrue<IsAssignable<OwnerHandlers<"app-shell">, RegisterParam>> = true

    expect([rejectedByHandlers, rejectedByRegister, completeAccepted]).toEqual([false, false, true])
  })

  it("rejects a Bulk action owner that leaves out one of its Commands", () => {
    type IncompleteBulkActions = Omit<OwnerHandlers<"bulk-actions">, "torrent.rename">
    const rejected: AssertFalse<IsAssignable<IncompleteBulkActions, OwnerHandlers<"bulk-actions">>> = false
    expect(rejected).toBe(false)
  })
})
