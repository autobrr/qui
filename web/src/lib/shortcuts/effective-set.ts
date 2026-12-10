/*
 * Copyright (c) 2026, s0up and the autobrr contributors.
 * SPDX-License-Identifier: GPL-2.0-or-later
 */

import type { CommandDefinition, CommandId, CommandOwner } from "./commands"
import { findFixedKey } from "./fixed-keys"
import type { KeyPress, Platform } from "./press"
import { formatShortcut, parseShortcut, resolvedPressKey } from "./shortcut"

export const SHORTCUT_SETTING_PREFIX = "qui-shortcut:"

export function shortcutSettingKey(commandId: string): string {
  return `${SHORTCUT_SETTING_PREFIX}${commandId}`
}

export interface StoredCommandShortcuts {
  readonly added: readonly string[]
  readonly removed: readonly string[]
}

export interface EffectiveCommandShortcut<Id extends string = CommandId> {
  readonly shortcut: string
  readonly press: KeyPress
  readonly source: "added" | "default"
  readonly active: boolean
  readonly overriddenBy?: Id
}

export interface ShortcutLookup<
  Id extends string = CommandId,
  Owner extends string = CommandOwner
> {
  readonly isEmpty: boolean
  lookup: (press: KeyPress, platform: Platform) => CommandDefinition<Id, Owner> | undefined
}

export interface EffectiveShortcuts<
  Id extends string = CommandId,
  Owner extends string = CommandOwner
> extends ShortcutLookup<Id, Owner> {
  readonly byCommand: ReadonlyMap<Id, readonly EffectiveCommandShortcut<Id>[]>
}

function parseShortcutList(value: unknown, keepUnknown: boolean): string[] | null {
  if (value === undefined) return []
  if (!Array.isArray(value)) return null
  const result: string[] = []
  for (const item of value) {
    if (typeof item !== "string") continue
    const press = parseShortcut(item)
    if (press) result.push(formatShortcut(press))
    else if (keepUnknown && item.trim() !== "") result.push(item)
  }
  return result
}

function parseStoredObject(
  raw: string | null | undefined,
  keepUnknown: boolean
): StoredCommandShortcuts | null {
  if (raw == null || raw.trim() === "") return null
  let parsed: unknown
  try {
    parsed = JSON.parse(raw)
  } catch {
    return null
  }
  if (typeof parsed !== "object" || parsed === null || Array.isArray(parsed)) return null

  const added = "added" in parsed ? parseShortcutList(parsed.added, keepUnknown) : []
  const removed = "removed" in parsed ? parseShortcutList(parsed.removed, keepUnknown) : []
  if (added === null || removed === null) return null

  return { added, removed }
}

export function parseStoredCommandShortcuts(
  raw: string | null | undefined
): StoredCommandShortcuts | null {
  return parseStoredObject(raw, false)
}

export function parseRawStoredCommandShortcuts(
  raw: string | null | undefined
): StoredCommandShortcuts | null {
  return parseStoredObject(raw, true)
}

export function serializeStoredCommandShortcuts(stored: StoredCommandShortcuts): string {
  if (stored.added.length === 0 && stored.removed.length === 0) return ""
  return JSON.stringify({ added: stored.added, removed: stored.removed })
}

interface Winner<Id extends string, Owner extends string> {
  readonly command: CommandDefinition<Id, Owner>
  readonly priority: number
  readonly rank: number
}

function pickRival<Id extends string, Owner extends string>(
  a: Winner<Id, Owner> | undefined,
  b: Winner<Id, Owner> | undefined,
  excludeId: Id
): Winner<Id, Owner> | undefined {
  const first = a && a.command.id !== excludeId ? a : undefined
  const second = b && b.command.id !== excludeId ? b : undefined
  if (!first) return second
  if (!second) return first
  if (first.priority !== second.priority) return first.priority < second.priority ? first : second
  return first.rank <= second.rank ? first : second
}

export function buildEffectiveShortcuts<
  Id extends string = CommandId,
  Owner extends string = CommandOwner
>(
  commands: readonly CommandDefinition<Id, Owner>[],
  storedValues: Readonly<Record<string, string | null | undefined>>
): EffectiveShortcuts<Id, Owner> {
  const sorted = [...commands].sort((a, b) => (a.id < b.id ? -1 : a.id > b.id ? 1 : 0))
  const parsedById = new Map<Id, StoredCommandShortcuts | null>()
  const addedById = new Map<Id, EffectiveCommandShortcut<Id>[]>()
  const defaultsById = new Map<Id, EffectiveCommandShortcut<Id>[]>()

  for (const command of sorted) {
    const raw = Object.prototype.hasOwnProperty.call(storedValues, command.id)
      ? storedValues[command.id]
      : undefined
    parsedById.set(command.id, parseStoredCommandShortcuts(raw))
    addedById.set(command.id, [])
    defaultsById.set(command.id, [])
  }

  const macWinners = new Map<string, Winner<Id, Owner>>()
  const otherWinners = new Map<string, Winner<Id, Owner>>()

  const claim = (
    command: CommandDefinition<Id, Owner>,
    rank: number,
    rawShortcut: string,
    source: "added" | "default",
    target: EffectiveCommandShortcut<Id>[]
  ) => {
    const press = parseShortcut(rawShortcut)
    if (!press || findFixedKey(press) !== null) return

    const shortcut = formatShortcut(press)
    const macKey = resolvedPressKey(press, "mac")
    const otherKey = resolvedPressKey(press, "other")
    const macWinner = macWinners.get(macKey)
    const otherWinner = otherWinners.get(otherKey)

    const rival = pickRival(macWinner, otherWinner, command.id)
    if (rival) {
      target.push({ shortcut, press, source, active: false, overriddenBy: rival.command.id })
      return
    }

    if (macWinner && otherWinner) return

    const winner: Winner<Id, Owner> = { command, priority: source === "added" ? 0 : 1, rank }
    if (!macWinner) macWinners.set(macKey, winner)
    if (!otherWinner) otherWinners.set(otherKey, winner)
    target.push({ shortcut, press, source, active: true })
  }

  for (let rank = 0; rank < sorted.length; rank++) {
    const command = sorted[rank]
    const stored = parsedById.get(command.id)
    const entries = addedById.get(command.id)
    if (!stored || !entries) continue
    for (const rawShortcut of stored.added) {
      claim(command, rank, rawShortcut, "added", entries)
    }
  }

  for (let rank = 0; rank < sorted.length; rank++) {
    const command = sorted[rank]
    const entries = defaultsById.get(command.id)
    if (!entries) continue
    const removed = new Set(parsedById.get(command.id)?.removed ?? [])
    for (const rawShortcut of command.defaults) {
      const press = parseShortcut(rawShortcut)
      if (!press) continue
      const canonical = formatShortcut(press)
      if (!removed.has(canonical)) claim(command, rank, canonical, "default", entries)
    }
  }

  const byCommand = new Map<Id, readonly EffectiveCommandShortcut<Id>[]>(
    commands.map((command) => [
      command.id,
      [...(defaultsById.get(command.id) ?? []), ...(addedById.get(command.id) ?? [])],
    ])
  )

  return {
    byCommand,
    isEmpty: macWinners.size === 0 && otherWinners.size === 0,
    lookup(press, platform) {
      return (platform === "mac" ? macWinners : otherWinners)
        .get(resolvedPressKey(press, platform))?.command
    },
  }
}
