/*
 * Copyright (c) 2026, s0up and the autobrr contributors.
 * SPDX-License-Identifier: GPL-2.0-or-later
 */

import { useQuery } from "@tanstack/react-query"
import { RotateCcw } from "lucide-react"
import { useId, useReducer, useRef } from "react"
import { useTranslation } from "react-i18next"

import { ConfirmDialog } from "@/components/kit/ConfirmDialog"
import { Section } from "@/components/kit/Section"
import { Button } from "@/components/ui/button"
import { useEffectiveShortcuts } from "@/hooks/useEffectiveShortcuts"
import { instancesQuery } from "@/hooks/useInstances"
import { useClientSettingsSettled } from "@/lib/client-settings"
import { isMac } from "@/lib/keyboard"
import {
  COMMANDS,
  TORRENT_ACTION_COMMANDS,
  type CommandDefinition,
  type CommandId,
  type CommandOwner,
  type CommandPlace
} from "@/lib/shortcuts/commands"
import {
  addCommandShortcut,
  DEFAULT_STORED_SHORTCUTS,
  isCommandChanged,
  moveCommandShortcut,
  removeCommandShortcut,
  replaceCommandShortcut,
  resetChangedCommands
} from "@/lib/shortcuts/edit"
import type { EffectiveCommandShortcut } from "@/lib/shortcuts/effective-set"
import { FIXED_KEY_ROWS } from "@/lib/shortcuts/fixed-keys"
import { formatShortcutLabel } from "@/lib/shortcuts/label"
import type { KeyPress, Platform } from "@/lib/shortcuts/press"
import { formatShortcut } from "@/lib/shortcuts/shortcut"
import { readStoredCommandShortcuts, writeStoredCommandShortcuts, writeStoredShortcuts } from "@/lib/shortcuts/store"
import { cn } from "@/lib/utils"
import {
  ShortcutCommandRow,
  type RecordingTarget,
  type VisibleCommandRow
} from "./ShortcutCommandRow"
import { ShortcutGroups, type ShortcutGroupView } from "./ShortcutGroups"
import { ShortcutSearchField, ShortcutSearchNoMatch } from "./ShortcutSearchField"
import { matchesShortcutSearch, searchWords, shortcutKeyTexts, SUBGROUP_LABEL_KEYS } from "./shortcutSearch"
import { COMMAND_BY_ID, INITIAL_STATE, shortcutsPageReducer } from "./shortcutsPageState"

const NAVIGATION_COMMANDS = COMMANDS.filter((command) => command.group === "navigation")
const INSTANCE_GROUP_COMMANDS = COMMANDS.filter((command) => command.group === "instances")

const INSTANCE_SLOT_INDEX = new Map<CommandId, number>([
  ["instance.1", 0],
  ["instance.2", 1],
  ["instance.3", 2],
  ["instance.4", 3],
  ["instance.5", 4],
  ["instance.6", 5],
  ["instance.7", 6],
  ["instance.8", 7],
  ["instance.9", 8],
])

type PendingFocus =
  | { readonly commandId: CommandId; readonly target: "add" }
  | { readonly commandId: CommandId; readonly target: "key"; readonly shortcut: string }

type FocusAfterQuestion = PendingFocus | { readonly target: "groups" }

interface KeyboardShortcutsSettingsProps {
  readonly platform?: Platform
}

export function KeyboardShortcutsSettings({ platform }: KeyboardShortcutsSettingsProps) {
  const { t } = useTranslation("settings")
  const { t: tCommon, i18n } = useTranslation("common")
  const effectiveSet = useEffectiveShortcuts()
  const settled = useClientSettingsSettled()
  const { data: instances } = useQuery({
    ...instancesQuery,
    refetchOnMount: false,
    refetchOnWindowFocus: false,
  })
  const resolvedPlatform: Platform = platform ?? (isMac ? "mac" : "other")

  const [state, dispatch] = useReducer(shortcutsPageReducer, INITIAL_STATE)
  const pendingFocusRef = useRef<PendingFocus | null>(null)
  const focusAfterQuestionRef = useRef<FocusAfterQuestion | null>(null)
  const firstGroupTriggerRef = useRef<HTMLButtonElement>(null)
  const searchFieldRef = useRef<HTMLInputElement>(null)
  const addButtonsRef = useRef(new Map<CommandId, HTMLButtonElement>())
  const keyButtonsRef = useRef(new Map<string, HTMLButtonElement>())
  const hintId = useId()

  const { openGroups, recording, feedback, announcement, question, questionOpen, search, focusedRow } = state
  const changedIds = new Set(
    COMMANDS.filter((command) => isCommandChanged(readStoredCommandShortcuts(command.id))).map((command) => command.id)
  )
  const activeInstances = (instances ?? []).filter((instance) => instance.isActive)

  const getCommandName = (id: CommandId): string => {
    const slotIndex = INSTANCE_SLOT_INDEX.get(id)
    if (slotIndex !== undefined) {
      const activeInstance = activeInstances[slotIndex]
      if (activeInstance) {
        return t("shortcuts.openNamedInstance", { name: activeInstance.name })
      }
    }
    const def = COMMAND_BY_ID.get(id)
    return def ? tCommon(def.labelKey) : id
  }

  const navigationRows: VisibleCommandRow[] = NAVIGATION_COMMANDS.map((command) => ({
    command,
    label: tCommon(command.labelKey),
  }))

  const instanceRows: VisibleCommandRow[] = []
  for (const command of INSTANCE_GROUP_COMMANDS) {
    const heldEntries = effectiveSet.byCommand.get(command.id) ?? []
    if (command.id === "instance.unified") {
      if (activeInstances.length > 1 || heldEntries.length > 0) {
        instanceRows.push({
          command,
          label: tCommon(command.labelKey),
        })
      }
      continue
    }
    const slotIndex = INSTANCE_SLOT_INDEX.get(command.id)
    if (slotIndex === undefined) {
      instanceRows.push({
        command,
        label: tCommon(command.labelKey),
      })
      continue
    }
    const activeInstance = activeInstances[slotIndex]
    if (activeInstance) {
      instanceRows.push({
        command,
        label: t("shortcuts.openNamedInstance", { name: activeInstance.name }),
        slotLabel: t("shortcuts.instanceSlot", { number: slotIndex + 1 }),
      })
    } else if (heldEntries.length > 0) {
      instanceRows.push({
        command,
        label: tCommon(command.labelKey),
        vacantLabel: t("shortcuts.noInstance"),
      })
    }
  }

  const collectActiveKeyLabels = (rows: readonly VisibleCommandRow[]): string[] => {
    const labels: string[] = []
    for (const row of rows) {
      const entries = effectiveSet.byCommand.get(row.command.id) ?? []
      for (const entry of entries) {
        if (entry.active) {
          labels.push(formatShortcutLabel(entry.press, resolvedPlatform, tCommon))
        }
      }
    }
    return labels
  }

  const torrentActionRows: VisibleCommandRow[] = TORRENT_ACTION_COMMANDS.map((command) => ({
    command,
    label: tCommon(command.labelKey),
  }))

  const focusAdd = (commandId: CommandId) => {
    const button = addButtonsRef.current.get(commandId)
    if (button) {
      pendingFocusRef.current = null
      button.focus()
    } else {
      pendingFocusRef.current = { commandId, target: "add" }
    }
  }

  const focusKey = (commandId: CommandId, shortcut: string) => {
    const button = keyButtonsRef.current.get(`${commandId}:${shortcut}`)
    if (button) {
      pendingFocusRef.current = null
      button.focus()
    } else {
      pendingFocusRef.current = { commandId, target: "key", shortcut }
    }
  }

  const addButtonRef = (commandId: CommandId) => (node: HTMLButtonElement | null) => {
    if (node) {
      addButtonsRef.current.set(commandId, node)
      const pending = pendingFocusRef.current
      if (pending?.target === "add" && pending.commandId === commandId) {
        pendingFocusRef.current = null
        node.focus()
      }
    } else {
      addButtonsRef.current.delete(commandId)
    }
  }

  const keyButtonRef = (commandId: CommandId) => (shortcut: string) => (node: HTMLButtonElement | null) => {
    const mapKey = `${commandId}:${shortcut}`
    if (node) {
      keyButtonsRef.current.set(mapKey, node)
      const pending = pendingFocusRef.current
      if (pending?.target === "key" && pending.commandId === commandId && pending.shortcut === shortcut) {
        pendingFocusRef.current = null
        node.focus()
      }
    } else {
      keyButtonsRef.current.delete(mapKey)
    }
  }

  const startRecording = (command: CommandDefinition<CommandId, CommandOwner>, replacing: string | null) => {
    if (!settled) return
    pendingFocusRef.current = null
    dispatch({
      type: "start",
      target: { commandId: command.id, replacing },
      announcement: t("shortcuts.status.started", { command: getCommandName(command.id) }),
    })
  }

  const cancelWithReturnFocus = (target: RecordingTarget) => {
    if (target.replacing !== null) {
      focusKey(target.commandId, target.replacing)
    } else {
      focusAdd(target.commandId)
    }
    dispatch({ type: "cancel", announcement: t("shortcuts.status.cancelled") })
  }

  const cancelOnBlur = (target: RecordingTarget) => {
    dispatch({ type: "blur", target, announcement: t("shortcuts.status.cancelled") })
  }

  const finishUnchanged = (commandId: CommandId, shortcut: string) => {
    focusKey(commandId, shortcut)
    dispatch({ type: "cancel", announcement: t("shortcuts.status.cancelled") })
  }

  const commitRecording = (
    command: CommandDefinition<CommandId, CommandOwner>,
    replacing: string | null,
    press: KeyPress
  ) => {
    if (!settled) return
    const nextShortcut = formatShortcut(press)
    const currentStored = readStoredCommandShortcuts(command.id)
    const nextStored = replacing !== null
      ? replaceCommandShortcut(command, currentStored, replacing, nextShortcut)
      : addCommandShortcut(command, currentStored, nextShortcut)

    writeStoredCommandShortcuts(command.id, nextStored)
    focusKey(command.id, nextShortcut)
    dispatch({
      type: "commit",
      announcement: t("shortcuts.status.recorded", {
        key: formatShortcutLabel(press, resolvedPlatform, tCommon),
        command: getCommandName(command.id),
      }),
    })
  }

  const handleRemove = (
    command: CommandDefinition<CommandId, CommandOwner>,
    entry: EffectiveCommandShortcut<CommandId>
  ) => {
    if (!settled) return
    const currentStored = readStoredCommandShortcuts(command.id)
    const nextStored = removeCommandShortcut(command, currentStored, entry.shortcut)
    writeStoredCommandShortcuts(command.id, nextStored)
    dispatch({
      type: "remove",
      announcement: t("shortcuts.status.removed", {
        key: formatShortcutLabel(entry.press, resolvedPlatform, tCommon),
        command: getCommandName(command.id),
      }),
    })
    focusAdd(command.id)
  }

  const handleReset = (command: CommandDefinition<CommandId, CommandOwner>) => {
    if (!settled) return
    writeStoredCommandShortcuts(command.id, DEFAULT_STORED_SHORTCUTS)
    dispatch({ type: "remove", announcement: t("shortcuts.status.reset", { command: getCommandName(command.id) }) })
    focusAdd(command.id)
  }

  const askMove = (
    commandId: CommandId,
    replacing: string | null,
    press: KeyPress,
    holderId: CommandId,
    fromRecording: boolean
  ) => {
    dispatch({ type: "ask", question: { kind: "move", commandId, replacing, press, holderId, fromRecording } })
  }

  const confirmQuestion = () => {
    if (!settled || question === null) return
    if (question.kind === "resetAll") {
      writeStoredShortcuts(resetChangedCommands(COMMANDS, readStoredCommandShortcuts))
      focusAfterQuestionRef.current = { target: "groups" }
      dispatch({ type: "answer", announcement: t("shortcuts.status.resetAll") })
      return
    }
    const shortcut = formatShortcut(question.press)
    writeStoredShortcuts(
      moveCommandShortcut(COMMANDS, readStoredCommandShortcuts, question.commandId, shortcut, question.replacing)
    )
    focusAfterQuestionRef.current = { commandId: question.commandId, target: "key", shortcut }
    dispatch({
      type: "answer",
      announcement: t("shortcuts.status.moved", {
        key: formatShortcutLabel(question.press, resolvedPlatform, tCommon),
        command: getCommandName(question.commandId),
      }),
    })
  }

  const closeQuestion = (open: boolean) => {
    if (open) return
    if (question?.kind === "move" && question.fromRecording && focusAfterQuestionRef.current === null) {
      focusAfterQuestionRef.current = question.replacing !== null
        ? { commandId: question.commandId, target: "key", shortcut: question.replacing }
        : { commandId: question.commandId, target: "add" }
    }
    dispatch({ type: "decline", announcement: t("shortcuts.status.cancelled") })
  }

  const focusAfterQuestion = (event: Event) => {
    const target = focusAfterQuestionRef.current
    if (target === null) return
    focusAfterQuestionRef.current = null
    event.preventDefault()
    if (target.target === "groups") firstGroupTriggerRef.current?.focus()
    else if (target.target === "key") focusKey(target.commandId, target.shortcut)
    else focusAdd(target.commandId)
  }

  const renderCommandRow = (row: VisibleCommandRow) => (
    <ShortcutCommandRow
      key={row.command.id}
      row={row}
      entries={effectiveSet.byCommand.get(row.command.id) ?? []}
      changed={changedIds.has(row.command.id)}
      effectiveSet={effectiveSet}
      platform={resolvedPlatform}
      settled={settled}
      recording={recording}
      feedback={feedback}
      hintId={hintId}
      getCommandName={getCommandName}
      addButtonRef={addButtonRef(row.command.id)}
      keyButtonRef={keyButtonRef(row.command.id)}
      onStartRecording={startRecording}
      onCommitRecording={commitRecording}
      onFinishUnchanged={finishUnchanged}
      onConflict={(commandId, replacing, press, holderId) => askMove(commandId, replacing, press, holderId, true)}
      onMoveHere={(commandId, press, holderId) => askMove(commandId, null, press, holderId, false)}
      onReset={handleReset}
      onCancelRecording={cancelWithReturnFocus}
      onBlurCancel={cancelOnBlur}
      onFeedback={(message) => dispatch({ type: "feedback", message })}
      onRemove={handleRemove}
      onFocusRow={(commandId) => dispatch({ type: "focusRow", commandId })}
      onLeaveRow={(commandId) => dispatch({ type: "leaveRow", commandId })}
    />
  )

  const allGroups: readonly ShortcutGroupView[] = [
    {
      kind: "commands",
      id: "navigation",
      title: t("shortcuts.groups.navigation"),
      description: t("shortcuts.groupDescriptions.navigation"),
      count: navigationRows.length,
      rows: navigationRows,
      activeKeyLabels: collectActiveKeyLabels(navigationRows),
    },
    {
      kind: "commands",
      id: "instances",
      title: t("shortcuts.groups.instances"),
      description: t("shortcuts.groupDescriptions.instances"),
      count: instanceRows.length,
      rows: instanceRows,
      activeKeyLabels: collectActiveKeyLabels(instanceRows),
      emptyText: t("shortcuts.noActiveInstances"),
    },
    {
      kind: "commands",
      id: "torrent-actions",
      title: t("shortcuts.groups.torrentActions"),
      description: t("shortcuts.groupDescriptions.torrentActions"),
      count: torrentActionRows.length,
      rows: torrentActionRows,
      activeKeyLabels: collectActiveKeyLabels(torrentActionRows),
    },
    {
      kind: "fixed",
      id: "fixed-keys",
      title: t("shortcuts.groups.fixedKeys"),
      description: t("shortcuts.groupDescriptions.fixedKeys"),
      count: FIXED_KEY_ROWS.length,
      rows: FIXED_KEY_ROWS,
    },
  ]

  const words = searchWords(search)
  const tEnglish = i18n.getFixedT("en", "common")
  const keyTexts = (press: KeyPress) => shortcutKeyTexts(press, resolvedPlatform, tCommon, tEnglish)
  const placeLabel = (place: CommandPlace) =>
    place === "everywhere" ? t("shortcuts.places.everywhere") : t("shortcuts.places.torrentList")

  const searchGroup = (group: ShortcutGroupView): ShortcutGroupView => {
    if (group.kind === "fixed") {
      const rows = group.rows.filter((row) => matchesShortcutSearch(words, [
        t(row.actionKey),
        group.title,
        placeLabel(row.place),
        ...row.keys.flatMap((entry) => keyTexts(entry.press)),
      ]))
      return { ...group, rows, matchCount: rows.length }
    }
    const rows = group.rows.filter((row) => row.command.id === focusedRow || matchesShortcutSearch(words, [
      row.label,
      tCommon(row.command.labelKey),
      row.slotLabel ?? "",
      row.vacantLabel ?? "",
      group.title,
      row.command.subgroup ? t(SUBGROUP_LABEL_KEYS[row.command.subgroup]) : "",
      placeLabel(row.command.place),
      ...(effectiveSet.byCommand.get(row.command.id) ?? []).flatMap((entry) => keyTexts(entry.press)),
    ]))
    return { ...group, rows, matchCount: rows.length }
  }

  const searching = words.length > 0
  const groups = searching
    ? allGroups.map(searchGroup).filter((group) => group.rows.length > 0)
    : allGroups

  const clearSearch = () => {
    dispatch({ type: "search", search: "" })
    searchFieldRef.current?.focus()
  }


  return (
    <Section title={t("tabs.keyboardShortcuts")} description={t("shortcuts.description")}>
      <div role="status" aria-live="polite" aria-atomic="true" className="sr-only">
        {announcement}
      </div>

      <div
        className={cn(
          "sticky top-0 z-10 -mt-2 mb-0 flex items-center justify-end gap-2 bg-card py-2",
          groups.length > 0 && "border-b border-border/50 after:pointer-events-none after:absolute after:inset-x-0 after:top-full after:mt-px after:h-4 after:bg-linear-to-b after:from-card after:to-transparent"
        )}
      >
        <ShortcutSearchField
          value={search}
          onChange={(nextSearch) => dispatch({ type: "search", search: nextSearch })}
          onClear={clearSearch}
          inputRef={searchFieldRef}
        />
        <Button
          type="button"
          variant="outline"
          disabled={!settled || changedIds.size === 0}
          onClick={() => dispatch({ type: "ask", question: { kind: "resetAll", count: changedIds.size } })}
        >
          <RotateCcw aria-hidden="true" />
          {t("shortcuts.resetAll.action")}
        </Button>
      </div>

      {groups.length === 0 ? (
        <ShortcutSearchNoMatch query={search.trim()} onClear={clearSearch} />
      ) : (
        <ShortcutGroups
          groups={groups}
          openGroups={searching ? groups.map((group) => group.id) : openGroups}
          onOpenGroupsChange={(nextOpenGroups) => {
            if (!searching) dispatch({ type: "setOpenGroups", openGroups: nextOpenGroups })
          }}
          firstTriggerRef={firstGroupTriggerRef}
          platform={resolvedPlatform}
          renderCommandRow={renderCommandRow}
        />
      )}

      <ConfirmDialog
        open={questionOpen && question?.kind === "move"}
        onOpenChange={closeQuestion}
        title={t("shortcuts.move.title")}
        description={question?.kind === "move"
          ? t("shortcuts.move.description", {
            key: formatShortcutLabel(question.press, resolvedPlatform, tCommon),
            holder: getCommandName(question.holderId),
            command: getCommandName(question.commandId),
          })
          : ""}
        confirmLabel={t("shortcuts.moveItHere")}
        reversible
        closeAtOnce
        onConfirm={confirmQuestion}
        onCloseAutoFocus={focusAfterQuestion}
      />
      <ConfirmDialog
        open={questionOpen && question?.kind === "resetAll"}
        onOpenChange={closeQuestion}
        title={t("shortcuts.resetAll.title")}
        description={question?.kind === "resetAll"
          ? t("shortcuts.resetAll.description", { count: question.count })
          : ""}
        confirmLabel={t("shortcuts.resetAll.action")}
        closeAtOnce
        onConfirm={confirmQuestion}
        onCloseAutoFocus={focusAfterQuestion}
      />
    </Section>
  )
}
