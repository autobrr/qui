/*
 * Copyright (c) 2026, s0up and the autobrr contributors.
 * SPDX-License-Identifier: GPL-2.0-or-later
 */

import { useMemo, useState } from "react"
import { useTranslation } from "react-i18next"

import { isMac } from "@/lib/keyboard"
import { FIXED_KEY_ROWS, type FixedKeyRow } from "@/lib/shortcuts/fixed-keys"
import { formatShortcutLabel } from "@/lib/shortcuts/label"
import type { KeyPress, Platform } from "@/lib/shortcuts/press"
import { formatShortcut, parseShortcut, shortcutsClash } from "@/lib/shortcuts/shortcut"

import {
  GROUP_LABEL_BY_ID,
  INITIAL_SAMPLE_OVERRIDES,
  PROTOTYPE_COMMANDS,
  SUBGROUP_LABEL_BY_ID,
  type PrototypeCommand,
  type PrototypeCommandRow,
  type PrototypeShortcutEntry
} from "./commands"

export interface PendingMove {
  readonly targetCommandId: string
  readonly replacing: string | null
  readonly press: KeyPress
  readonly fromCommand: PrototypeCommand
}

export interface RecordingTarget {
  readonly commandId: string
  readonly replacing: string | null
}

export interface PrototypeFixedRow {
  readonly raw: FixedKeyRow
  readonly label: string
  readonly scopeLabel: string
  readonly keyLabels: readonly string[]
}

export function normalizeSearch(value: string): string {
  return value
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase()
    .replace(/[+_/-]+/g, " ")
    .replace(/\s+/g, " ")
    .trim()
}

function keySearchTokens(press: KeyPress, platform: Platform, tCommon: (k: string) => string): string[] {
  const shown = formatShortcutLabel(press, platform, tCommon)
  const macLabel = formatShortcutLabel(press, "mac", tCommon)
  const otherLabel = formatShortcutLabel(press, "other", tCommon)
  const parts: string[] = []
  if (press.mod) {
    parts.push("mod", "cmd", "command", "ctrl", "control")
  }
  if (press.ctrl) parts.push("ctrl", "control")
  if (press.meta) parts.push("cmd", "command", "meta")
  if (press.alt) parts.push("alt", "option")
  if (press.shift) parts.push("shift")
  parts.push(press.key)
  return [shown, macLabel, otherLabel, parts.join(" "), formatShortcut(press)]
}

export function matchesCommandSearch(
  row: PrototypeCommandRow,
  query: string,
  platform: Platform,
  tCommon: (k: string) => string
): boolean {
  const needle = normalizeSearch(query)
  if (!needle) return true

  const haystackParts = [
    row.command.name,
    row.command.slotLabel ?? "",
    row.command.aliases ?? "",
    GROUP_LABEL_BY_ID[row.command.group],
    row.command.subGroup ? SUBGROUP_LABEL_BY_ID[row.command.subGroup] : "",
    row.command.place === "everywhere" ? "everywhere" : "torrent list",
    ...row.shortcuts.flatMap((entry) => keySearchTokens(entry.press, platform, tCommon)),
  ]
  const haystack = normalizeSearch(haystackParts.join(" "))
  return needle.split(" ").every((token) => haystack.includes(token))
}

export function matchesFixedSearch(
  row: PrototypeFixedRow,
  query: string,
  platform: Platform,
  tCommon: (k: string) => string
): boolean {
  const needle = normalizeSearch(query)
  if (!needle) return true

  const haystackParts = [
    row.label,
    GROUP_LABEL_BY_ID["fixed-keys"],
    row.scopeLabel,
    ...row.raw.keys.flatMap((entry) => keySearchTokens(entry.press, platform, tCommon)),
  ]
  const haystack = normalizeSearch(haystackParts.join(" "))
  return needle.split(" ").every((token) => haystack.includes(token))
}

function sameShortcutList(a: readonly string[], b: readonly string[]): boolean {
  if (a.length !== b.length) return false
  return a.every((value, index) => value === b[index])
}

export interface ShortcutsPrototypeState {
  readonly platform: Platform
  readonly rows: readonly PrototypeCommandRow[]
  readonly fixedRows: readonly PrototypeFixedRow[]
  readonly changedCount: number
  readonly boundCount: number
  readonly query: string
  readonly setQuery: (query: string) => void
  readonly recording: RecordingTarget | null
  readonly feedback: string | null
  readonly pendingMove: PendingMove | null
  readonly resetAllOpen: boolean
  readonly setResetAllOpen: (open: boolean) => void
  readonly pinnedRowId: string | null
  readonly startRecording: (commandId: string, replacing: string | null) => void
  readonly cancelRecording: () => void
  readonly setFeedback: (message: string | null) => void
  readonly tryCommit: (commandId: string, replacing: string | null, press: KeyPress) => void
  readonly requestMove: (commandId: string, entry: PrototypeShortcutEntry) => void
  readonly confirmMove: () => void
  readonly cancelMove: () => void
  readonly removeShortcut: (commandId: string, shortcut: string) => void
  readonly resetCommand: (commandId: string) => void
  readonly resetAll: () => void
  readonly formatKey: (press: KeyPress) => string
  readonly clearPinnedIfOutside: (commandId: string) => void
  readonly isShown: (row: PrototypeCommandRow) => boolean
  readonly isFixedShown: (row: PrototypeFixedRow) => boolean
  readonly searching: boolean
}

function resolveCommand(command: PrototypeCommand, instanceNames: readonly string[]): PrototypeCommand {
  if (command.group !== "instances") return command
  if (command.id === "instance.unified") return { ...command, vacant: instanceNames.length < 2 }
  const slot = Number(command.id.slice("instance.".length))
  const instanceName = instanceNames[slot - 1]
  return {
    ...command,
    name: instanceName ? `Open ${instanceName}` : command.name,
    slotLabel: `Instance ${slot}`,
    vacant: instanceName === undefined,
    aliases: command.name,
  }
}

export function useShortcutsPrototypeState(instanceNames: readonly string[], platformOverride?: Platform): ShortcutsPrototypeState {
  const { t } = useTranslation("settings")
  const { t: tCommon } = useTranslation("common")
  const platform: Platform = platformOverride ?? (isMac ? "mac" : "other")

  const [bindings, setBindings] = useState<Readonly<Record<string, readonly string[]>>>(() => {
    const initial: Record<string, readonly string[]> = {}
    for (const command of PROTOTYPE_COMMANDS) {
      initial[command.id] = INITIAL_SAMPLE_OVERRIDES[command.id] ?? command.defaults
    }
    return initial
  })

  const [query, setQuery] = useState("")
  const [recording, setRecording] = useState<RecordingTarget | null>(null)
  const [feedback, setFeedback] = useState<string | null>(null)
  const [pendingMove, setPendingMove] = useState<PendingMove | null>(null)
  const [resetAllOpen, setResetAllOpen] = useState(false)
  const [pinnedRowId, setPinnedRowId] = useState<string | null>(null)

  const rows = useMemo<readonly PrototypeCommandRow[]>(() => {
    const holders: { press: KeyPress; name: string }[] = []
    return PROTOTYPE_COMMANDS.map((staticCommand) => {
      const command = resolveCommand(staticCommand, instanceNames)
      const current = bindings[command.id] ?? command.defaults
      const shortcuts: PrototypeShortcutEntry[] = []
      for (const raw of current) {
        const press = parseShortcut(raw)
        if (!press) continue
        const holder = holders.find((entry) => shortcutsClash(entry.press, press))
        if (!holder) holders.push({ press, name: command.name })
        shortcuts.push({
          shortcut: raw,
          press,
          isDefault: command.defaults.includes(raw),
          overriddenBy: holder ? holder.name : null,
        })
      }
      return {
        command,
        shortcuts,
        changed: !sameShortcutList(current, command.defaults),
      }
    }).filter((row) => !row.command.vacant || row.shortcuts.length > 0)
  }, [bindings, instanceNames])

  const fixedRows = useMemo<readonly PrototypeFixedRow[]>(() => {
    return FIXED_KEY_ROWS.map((raw) => ({
      raw,
      label: t(raw.actionKey),
      scopeLabel: raw.place === "everywhere" ? "Everywhere" : "Torrent list",
      keyLabels: raw.keys.map((entry) => formatShortcutLabel(entry.press, platform, tCommon)),
    }))
  }, [platform, t, tCommon])

  const changedCount = useMemo(() => rows.filter((row) => row.changed).length, [rows])
  const boundCount = useMemo(() => rows.filter((row) => row.shortcuts.length > 0).length, [rows])

  const isShown = (row: PrototypeCommandRow) =>
    row.command.id === pinnedRowId || matchesCommandSearch(row, query, platform, tCommon)
  const isFixedShown = (row: PrototypeFixedRow) => matchesFixedSearch(row, query, platform, tCommon)

  const formatKey = (press: KeyPress) => formatShortcutLabel(press, platform, tCommon)

  const applyCommit = (commandId: string, replacing: string | null, press: KeyPress, stripFromOthers: boolean) => {
    const nextRaw = formatShortcut(press)
    setBindings((prev) => {
      const next: Record<string, readonly string[]> = { ...prev }
      if (stripFromOthers) {
        for (const cmd of PROTOTYPE_COMMANDS) {
          if (cmd.id === commandId) continue
          const existing = next[cmd.id] ?? cmd.defaults
          const filtered = existing.filter((raw) => {
            const parsed = parseShortcut(raw)
            return !parsed || !shortcutsClash(parsed, press)
          })
          if (filtered.length !== existing.length) {
            next[cmd.id] = filtered
          }
        }
      }
      const targetList = [...(next[commandId] ?? [])]
      if (replacing !== null) {
        const index = targetList.indexOf(replacing)
        if (index >= 0) {
          targetList[index] = nextRaw
        } else {
          targetList.push(nextRaw)
        }
      } else if (!targetList.includes(nextRaw)) {
        targetList.push(nextRaw)
      }
      next[commandId] = targetList
      return next
    })
    setPinnedRowId(commandId)
    setRecording(null)
    setFeedback(null)
    setPendingMove(null)
  }

  const startRecording = (commandId: string, replacing: string | null) => {
    setRecording({ commandId, replacing })
    setFeedback(null)
    setPinnedRowId(commandId)
  }

  const cancelRecording = () => {
    setRecording(null)
    setFeedback(null)
  }

  const tryCommit = (commandId: string, replacing: string | null, press: KeyPress) => {
    const currentRow = rows.find((row) => row.command.id === commandId)
    if (currentRow?.shortcuts.some((entry) => shortcutsClash(entry.press, press))) {
      setRecording(null)
      setFeedback(null)
      return
    }

    const holder = rows.find(
      (row) => row.command.id !== commandId && row.shortcuts.some((entry) => shortcutsClash(entry.press, press))
    )
    if (holder) {
      setPendingMove({
        targetCommandId: commandId,
        replacing,
        press,
        fromCommand: holder.command,
      })
      return
    }

    applyCommit(commandId, replacing, press, false)
  }

  const requestMove = (commandId: string, entry: PrototypeShortcutEntry) => {
    const holder = rows.find(
      (row) => row.command.id !== commandId && row.shortcuts.some((other) => !other.overriddenBy && shortcutsClash(other.press, entry.press))
    )
    if (!holder) return
    setRecording(null)
    setFeedback(null)
    setPinnedRowId(commandId)
    setPendingMove({
      targetCommandId: commandId,
      replacing: entry.shortcut,
      press: entry.press,
      fromCommand: holder.command,
    })
  }

  const confirmMove = () => {
    if (!pendingMove) return
    applyCommit(pendingMove.targetCommandId, pendingMove.replacing, pendingMove.press, true)
  }

  const cancelMove = () => {
    setPendingMove(null)
    setRecording(null)
    setFeedback(null)
  }

  const removeShortcut = (commandId: string, shortcut: string) => {
    setBindings((prev) => ({
      ...prev,
      [commandId]: (prev[commandId] ?? []).filter((entry) => entry !== shortcut),
    }))
    setPinnedRowId(commandId)
    setRecording(null)
    setFeedback(null)
  }

  const resetCommand = (commandId: string) => {
    const cmd = PROTOTYPE_COMMANDS.find((entry) => entry.id === commandId)
    if (!cmd) return
    setBindings((prev) => ({
      ...prev,
      [commandId]: cmd.defaults,
    }))
    setPinnedRowId(commandId)
  }

  const resetAll = () => {
    const defaults: Record<string, readonly string[]> = {}
    for (const cmd of PROTOTYPE_COMMANDS) {
      defaults[cmd.id] = cmd.defaults
    }
    setBindings(defaults)
    setResetAllOpen(false)
    setRecording(null)
    setFeedback(null)
  }

  const clearPinnedIfOutside = (commandId: string) => {
    if (pinnedRowId === commandId) setPinnedRowId(null)
  }

  return {
    platform,
    rows,
    fixedRows,
    changedCount,
    boundCount,
    query,
    setQuery,
    recording,
    feedback,
    pendingMove,
    resetAllOpen,
    setResetAllOpen,
    pinnedRowId,
    startRecording,
    cancelRecording,
    setFeedback,
    tryCommit,
    requestMove,
    confirmMove,
    cancelMove,
    removeShortcut,
    resetCommand,
    resetAll,
    formatKey,
    clearPinnedIfOutside,
    isShown,
    isFixedShown,
    searching: normalizeSearch(query) !== "",
  }
}
