/*
 * Copyright (c) 2026, s0up and the autobrr contributors.
 * SPDX-License-Identifier: GPL-2.0-or-later
 */

import type { CommandDefinition } from "./commands"
import { serializeStoredCommandShortcuts, type StoredCommandShortcuts } from "./effective-set"
import type { KeyPress } from "./press"
import { formatShortcut, parseShortcut, shortcutsClash } from "./shortcut"

export { serializeStoredCommandShortcuts }

function canonicalize(raw: string): string | null {
  const press = parseShortcut(raw)
  return press ? formatShortcut(press) : null
}

function defaultSetOf(command: CommandDefinition<string, string>): Set<string> {
  const defaults = new Set<string>()
  for (const raw of command.defaults) {
    const canonical = canonicalize(raw)
    if (canonical) defaults.add(canonical)
  }
  return defaults
}

function normalizeStored(stored: StoredCommandShortcuts | null): { added: string[]; removed: string[] } {
  return {
    added: [...(stored?.added ?? [])],
    removed: [...(stored?.removed ?? [])],
  }
}

function isHeld(
  canonical: string,
  defaults: Set<string>,
  added: readonly string[],
  removed: readonly string[]
): boolean {
  return added.includes(canonical) || (defaults.has(canonical) && !removed.includes(canonical))
}

export function addCommandShortcut(
  command: CommandDefinition<string, string>,
  stored: StoredCommandShortcuts | null,
  rawShortcut: string
): StoredCommandShortcuts {
  const { added, removed } = normalizeStored(stored)
  const canonical = canonicalize(rawShortcut)
  if (!canonical) return { added, removed }

  const defaults = defaultSetOf(command)
  if (isHeld(canonical, defaults, added, removed)) {
    return { added, removed }
  }

  if (defaults.has(canonical)) {
    return { added, removed: removed.filter((item) => item !== canonical) }
  }

  return { added: [...added, canonical], removed }
}

export function removeCommandShortcut(
  command: CommandDefinition<string, string>,
  stored: StoredCommandShortcuts | null,
  rawShortcut: string
): StoredCommandShortcuts {
  const { added, removed } = normalizeStored(stored)
  const canonical = canonicalize(rawShortcut)
  if (!canonical) return { added, removed }

  const defaults = defaultSetOf(command)
  const nextAdded = added.filter((item) => item !== canonical)
  const nextRemoved = defaults.has(canonical) && !removed.includes(canonical)
    ? [...removed, canonical]
    : removed

  return { added: nextAdded, removed: nextRemoved }
}

export function replaceCommandShortcut(
  command: CommandDefinition<string, string>,
  stored: StoredCommandShortcuts | null,
  rawOldShortcut: string,
  rawNewShortcut: string
): StoredCommandShortcuts {
  const { added, removed } = normalizeStored(stored)
  const oldCanonical = canonicalize(rawOldShortcut)
  const newCanonical = canonicalize(rawNewShortcut)
  if (!oldCanonical || !newCanonical || oldCanonical === newCanonical) {
    return { added, removed }
  }

  const defaults = defaultSetOf(command)
  if (isHeld(newCanonical, defaults, added, removed)) {
    return { added, removed }
  }

  const addedIndex = added.indexOf(oldCanonical)
  if (addedIndex !== -1) {
    if (defaults.has(newCanonical)) {
      return {
        added: added.filter((item) => item !== oldCanonical),
        removed: removed.filter((item) => item !== newCanonical),
      }
    }
    const nextAdded = [...added]
    nextAdded[addedIndex] = newCanonical
    return { added: nextAdded, removed }
  }

  if (!defaults.has(oldCanonical)) {
    return { added, removed }
  }

  const withOldRemoved = removed.includes(oldCanonical) ? removed : [...removed, oldCanonical]
  if (defaults.has(newCanonical)) {
    return { added, removed: withOldRemoved.filter((item) => item !== newCanonical) }
  }

  return { added: [...added, newCanonical], removed: withOldRemoved }
}

export const DEFAULT_STORED_SHORTCUTS: StoredCommandShortcuts = { added: [], removed: [] }

export function isCommandChanged(stored: StoredCommandShortcuts | null): boolean {
  return stored !== null && (stored.added.length > 0 || stored.removed.length > 0)
}

function heldShortcuts(command: CommandDefinition<string, string>, stored: StoredCommandShortcuts | null): string[] {
  const { added, removed } = normalizeStored(stored)
  return [...added, ...[...defaultSetOf(command)].filter((item) => !removed.includes(item))]
}

function holdsPress(command: CommandDefinition<string, string>, stored: StoredCommandShortcuts, press: KeyPress): boolean {
  return heldShortcuts(command, stored).some((held) => {
    const heldPress = parseShortcut(held)
    return heldPress !== null && shortcutsClash(heldPress, press)
  })
}

export function moveCommandShortcut<Id extends string>(
  commands: readonly CommandDefinition<Id, string>[],
  readStored: (id: Id) => StoredCommandShortcuts | null,
  targetId: Id,
  rawShortcut: string,
  replacing: string | null
): Map<Id, StoredCommandShortcuts> {
  const changes = new Map<Id, StoredCommandShortcuts>()
  const press = parseShortcut(rawShortcut)
  if (!press) return changes

  for (const command of commands) {
    const stored = readStored(command.id)
    if (command.id === targetId) {
      const replaced = replacing === null ? null : replaceCommandShortcut(command, stored, replacing, rawShortcut)
      changes.set(command.id, replaced !== null && holdsPress(command, replaced, press)
        ? replaced
        : addCommandShortcut(command, stored, rawShortcut))
      continue
    }
    let next = stored
    for (const held of heldShortcuts(command, stored)) {
      const heldPress = parseShortcut(held)
      if (heldPress && shortcutsClash(heldPress, press)) next = removeCommandShortcut(command, next, held)
    }
    if (next !== null && next !== stored) changes.set(command.id, next)
  }
  return changes
}

export function resetChangedCommands<Id extends string>(
  commands: readonly CommandDefinition<Id, string>[],
  readStored: (id: Id) => StoredCommandShortcuts | null
): Map<Id, StoredCommandShortcuts> {
  const changes = new Map<Id, StoredCommandShortcuts>()
  for (const command of commands) {
    if (isCommandChanged(readStored(command.id))) changes.set(command.id, DEFAULT_STORED_SHORTCUTS)
  }
  return changes
}
