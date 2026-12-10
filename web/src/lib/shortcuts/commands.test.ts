/*
 * Copyright (c) 2026, s0up and the autobrr contributors.
 * SPDX-License-Identifier: GPL-2.0-or-later
 */

// i18n-namespace: common

import { NAV_ITEM_DEFINITIONS } from "@/config/navigation"
import { describe, expect, it } from "vitest"
import { COMMANDS, NAV_COMMANDS, validateDefaultShortcuts, type CommandDefinition } from "./commands"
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

describe("owner registration type check", () => {
  it("fails to compile when an owner leaves out one of its Commands", () => {
    const checkRegistration = () => {
      // @ts-expect-error incomplete OwnerHandlers must fail to compile
      const incomplete: OwnerHandlers<"app-shell"> = {
        "nav.dashboard": { canRun: () => true, run: () => {} },
      }
      // @ts-expect-error registerCommandOwner rejects an owner missing Commands
      registerCommandOwner("app-shell", {
        "nav.dashboard": { canRun: () => true, run: () => {} },
      })
      return incomplete
    }
    expect(typeof checkRegistration).toBe("function")
  })
})
