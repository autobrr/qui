/*
 * Copyright (c) 2026, s0up and the autobrr contributors.
 * SPDX-License-Identifier: GPL-2.0-or-later
 */

// i18n-namespace: common

import { NAV_ITEM_DEFINITIONS, type NavItemId } from "@/config/navigation"
import { findFixedKey } from "./fixed-keys"
import type { KeyPress } from "./press"
import { parseShortcut, shortcutsClash } from "./shortcut"

export type CommandGroup = "navigation" | "instances" | "torrent-actions"

export type CommandPlace = "everywhere" | "torrent-list"

export type CommandOwner = "app-shell"

export interface CommandDefinition<
  Id extends string = CommandId,
  Owner extends string = CommandOwner
> {
  readonly id: Id
  readonly labelKey: string
  readonly group: CommandGroup
  readonly place: CommandPlace
  readonly owner: Owner
  readonly defaults: readonly string[]
}

export type NavCommandId = `nav.${NavItemId}`

export const NAV_COMMANDS: readonly CommandDefinition<NavCommandId, "app-shell">[] =
  NAV_ITEM_DEFINITIONS.map((item) => ({
    id: `nav.${item.id}`,
    labelKey: item.labelKey,
    group: "navigation",
    place: "everywhere",
    owner: "app-shell",
    defaults: [],
  }))

export const INSTANCE_COMMANDS = [
  { id: "instance.1", labelKey: "shortcuts.commands.openInstance1", group: "instances", place: "everywhere", owner: "app-shell", defaults: [] },
  { id: "instance.2", labelKey: "shortcuts.commands.openInstance2", group: "instances", place: "everywhere", owner: "app-shell", defaults: [] },
  { id: "instance.3", labelKey: "shortcuts.commands.openInstance3", group: "instances", place: "everywhere", owner: "app-shell", defaults: [] },
  { id: "instance.4", labelKey: "shortcuts.commands.openInstance4", group: "instances", place: "everywhere", owner: "app-shell", defaults: [] },
  { id: "instance.5", labelKey: "shortcuts.commands.openInstance5", group: "instances", place: "everywhere", owner: "app-shell", defaults: [] },
  { id: "instance.6", labelKey: "shortcuts.commands.openInstance6", group: "instances", place: "everywhere", owner: "app-shell", defaults: [] },
  { id: "instance.7", labelKey: "shortcuts.commands.openInstance7", group: "instances", place: "everywhere", owner: "app-shell", defaults: [] },
  { id: "instance.8", labelKey: "shortcuts.commands.openInstance8", group: "instances", place: "everywhere", owner: "app-shell", defaults: [] },
  { id: "instance.9", labelKey: "shortcuts.commands.openInstance9", group: "instances", place: "everywhere", owner: "app-shell", defaults: [] },
  { id: "instance.unified", labelKey: "shortcuts.commands.openUnified", group: "instances", place: "everywhere", owner: "app-shell", defaults: [] },
] as const satisfies readonly CommandDefinition<string, "app-shell">[]

export type InstanceCommandId = (typeof INSTANCE_COMMANDS)[number]["id"]

export type CommandId = NavCommandId | InstanceCommandId

export const COMMANDS: readonly CommandDefinition[] = [
  ...NAV_COMMANDS,
  ...INSTANCE_COMMANDS,
]

export type OwnerCommandId<O extends CommandOwner> = Extract<
  (typeof NAV_COMMANDS)[number] | (typeof INSTANCE_COMMANDS)[number],
  { readonly owner: O }
>["id"]

export function validateDefaultShortcuts(
  commands: readonly CommandDefinition<string, string>[] = COMMANDS
): string[] {
  const errors: string[] = []
  const seen: { commandId: string; raw: string; press: KeyPress }[] = []

  for (const command of commands) {
    for (const raw of command.defaults) {
      const press = parseShortcut(raw)
      if (!press) {
        errors.push(`${command.id}: invalid default shortcut "${raw}"`)
        continue
      }

      const fixed = findFixedKey(press)
      if (fixed) {
        errors.push(`${command.id}: default shortcut "${raw}" is a fixed key (${fixed.id})`)
        continue
      }

      const clash = seen.find((entry) => shortcutsClash(entry.press, press))
      if (clash) {
        errors.push(
          `${command.id}: default shortcut "${raw}" clashes with ${clash.commandId} ("${clash.raw}")`
        )
        continue
      }

      seen.push({ commandId: command.id, raw, press })
    }
  }

  return errors
}
