/*
 * Copyright (c) 2026, s0up and the autobrr contributors.
 * SPDX-License-Identifier: GPL-2.0-or-later
 */

import {
  isClientSettingsSettled,
  readClientSetting,
  subscribeClientSettingsLoaded,
  subscribeClientSettingsPrefix,
  writeClientSettingsTogether
} from "@/lib/client-settings"
import { COMMANDS, type CommandDefinition, type CommandId, type CommandOwner } from "./commands"
import {
  buildEffectiveShortcuts,
  parseRawStoredCommandShortcuts,
  serializeStoredCommandShortcuts,
  SHORTCUT_SETTING_PREFIX,
  shortcutSettingKey,
  type EffectiveCommandShortcut,
  type EffectiveShortcuts,
  type StoredCommandShortcuts
} from "./effective-set"
import type { KeyPress, Platform } from "./press"
import { formatShortcut, matchesShortcut, shortcutsClash } from "./shortcut"

const RAW_SETTING_OPTIONS = { defaultValue: "", parse: (raw: string) => raw }
const COMMANDS_BEFORE_SETTLE: readonly CommandDefinition[] = COMMANDS.map((command) => ({ ...command, defaults: [] }))

let cachedEffectiveSet: EffectiveShortcuts<CommandId, CommandOwner> | null = null
let subscribed = false

function ensureSubscribed(): void {
  if (subscribed || typeof window === "undefined") return
  subscribed = true
  const clearCache = () => {
    cachedEffectiveSet = null
  }
  subscribeClientSettingsPrefix(SHORTCUT_SETTING_PREFIX, clearCache)
  subscribeClientSettingsLoaded(clearCache)
}

export function getEffectiveShortcuts(): EffectiveShortcuts<CommandId, CommandOwner> {
  ensureSubscribed()
  if (cachedEffectiveSet === null) {
    const values: Record<string, string> = {}
    for (const command of COMMANDS) {
      const raw = readClientSetting(shortcutSettingKey(command.id), RAW_SETTING_OPTIONS)
      if (raw !== "") values[command.id] = raw
    }
    cachedEffectiveSet = buildEffectiveShortcuts(isClientSettingsSettled() ? COMMANDS : COMMANDS_BEFORE_SETTLE, values)
  }
  return cachedEffectiveSet
}

export function subscribeEffectiveShortcuts(callback: () => void): () => void {
  ensureSubscribed()
  const onChange = () => {
    cachedEffectiveSet = null
    callback()
  }
  const unsubscribePrefix = subscribeClientSettingsPrefix(SHORTCUT_SETTING_PREFIX, onChange)
  const unsubscribeLoaded = subscribeClientSettingsLoaded(onChange)
  return () => {
    unsubscribePrefix()
    unsubscribeLoaded()
  }
}

export function readStoredCommandShortcuts(commandId: CommandId): StoredCommandShortcuts | null {
  return parseRawStoredCommandShortcuts(
    readClientSetting(shortcutSettingKey(commandId), RAW_SETTING_OPTIONS)
  )
}

export function writeStoredShortcuts(changes: ReadonlyMap<CommandId, StoredCommandShortcuts>): void {
  const values: Record<string, string> = {}
  for (const [commandId, stored] of changes) {
    values[shortcutSettingKey(commandId)] = serializeStoredCommandShortcuts(stored)
  }
  cachedEffectiveSet = null
  writeClientSettingsTogether(values)
}

export function writeStoredCommandShortcuts(commandId: CommandId, next: StoredCommandShortcuts): void {
  writeStoredShortcuts(new Map([[commandId, next]]))
}

export function findClashingCommand<Id extends string, Owner extends string>(
  effectiveSet: EffectiveShortcuts<Id, Owner>,
  commands: readonly CommandDefinition<Id, Owner>[],
  excludeCommandId: Id,
  press: KeyPress
): CommandDefinition<Id, Owner> | undefined {
  for (const command of commands) {
    if (command.id === excludeCommandId) continue
    const entries = effectiveSet.byCommand.get(command.id) ?? []
    if (entries.some((entry) => entry.active && shortcutsClash(entry.press, press))) {
      return command
    }
  }
  return undefined
}

export function findHeldShortcutOnCommand(
  entries: readonly EffectiveCommandShortcut[],
  press: KeyPress,
  platform: Platform
): EffectiveCommandShortcut | undefined {
  const canonical = formatShortcut(press)
  return entries.find(
    (entry) => entry.shortcut === canonical || matchesShortcut(entry.press, press, platform)
  )
}

export function resetEffectiveShortcutsForTests(): void {
  cachedEffectiveSet = null
}
