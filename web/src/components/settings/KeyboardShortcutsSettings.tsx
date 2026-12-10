/*
 * Copyright (c) 2026, s0up and the autobrr contributors.
 * SPDX-License-Identifier: GPL-2.0-or-later
 */

import { Plus, X } from "lucide-react"
import { useId, useReducer, useRef } from "react"
import { useTranslation } from "react-i18next"

import { Section } from "@/components/kit/Section"
import { Button } from "@/components/ui/button"
import { useEffectiveShortcuts } from "@/hooks/useEffectiveShortcuts"
import { useClientSettingsSettled } from "@/lib/client-settings"
import { isMac } from "@/lib/keyboard"
import {
  COMMANDS,
  type CommandDefinition,
  type CommandGroup,
  type CommandId,
  type CommandOwner
} from "@/lib/shortcuts/commands"
import {
  addCommandShortcut,
  removeCommandShortcut,
  replaceCommandShortcut
} from "@/lib/shortcuts/edit"
import type { EffectiveCommandShortcut } from "@/lib/shortcuts/effective-set"
import { FIXED_KEY_ROWS } from "@/lib/shortcuts/fixed-keys"
import { formatShortcutLabel } from "@/lib/shortcuts/label"
import type { KeyPress, Platform } from "@/lib/shortcuts/press"
import { formatShortcut } from "@/lib/shortcuts/shortcut"
import { readStoredCommandShortcuts, writeStoredCommandShortcuts } from "@/lib/shortcuts/store"
import { cn } from "@/lib/utils"
import { ShortcutRecorder } from "./ShortcutRecorder"

const GROUP_ORDER: readonly CommandGroup[] = ["navigation", "instances", "torrent-actions"]

const GROUP_META: Readonly<Record<CommandGroup, { readonly labelKey: string; readonly descriptionKey: string }>> = {
  navigation: {
    labelKey: "shortcuts.groups.navigation",
    descriptionKey: "shortcuts.groupDescriptions.navigation",
  },
  instances: {
    labelKey: "shortcuts.groups.instances",
    descriptionKey: "shortcuts.groupDescriptions.instances",
  },
  "torrent-actions": {
    labelKey: "shortcuts.groups.torrentActions",
    descriptionKey: "shortcuts.groupDescriptions.torrentActions",
  },
}

const COMMAND_BY_ID = new Map<CommandId, CommandDefinition<CommandId, CommandOwner>>(
  COMMANDS.map((command) => [command.id, command])
)

const COMMAND_GROUPS = GROUP_ORDER
  .map((group) => ({
    group,
    labelKey: GROUP_META[group].labelKey,
    descriptionKey: GROUP_META[group].descriptionKey,
    commands: COMMANDS.filter((command) => command.group === group),
  }))
  .filter((entry) => entry.commands.length > 0)

interface RecordingTarget {
  readonly commandId: CommandId
  readonly replacing: string | null
}

interface RecorderPageState {
  readonly recording: RecordingTarget | null
  readonly feedback: string | null
  readonly announcement: string
}

type RecorderPageAction =
  | { readonly type: "start"; readonly target: RecordingTarget; readonly announcement: string }
  | { readonly type: "cancel"; readonly announcement: string }
  | { readonly type: "blur"; readonly target: RecordingTarget; readonly announcement: string }
  | { readonly type: "feedback"; readonly message: string }
  | { readonly type: "commit"; readonly announcement: string }
  | { readonly type: "remove"; readonly announcement: string }

const INITIAL_STATE: RecorderPageState = {
  recording: null,
  feedback: null,
  announcement: "",
}

function recorderPageReducer(
  state: RecorderPageState,
  action: RecorderPageAction
): RecorderPageState {
  switch (action.type) {
    case "start":
      return {
        recording: action.target,
        feedback: null,
        announcement: action.announcement,
      }
    case "cancel":
    case "commit":
    case "remove":
      return {
        recording: null,
        feedback: null,
        announcement: action.announcement,
      }
    case "blur": {
      const current = state.recording
      if (
        !current ||
        current.commandId !== action.target.commandId ||
        current.replacing !== action.target.replacing
      ) {
        return state
      }
      return {
        recording: null,
        feedback: null,
        announcement: action.announcement,
      }
    }
    case "feedback":
      return {
        ...state,
        feedback: action.message,
        announcement: action.message,
      }
  }
}

type PendingFocus =
  | { readonly commandId: CommandId; readonly target: "add" }
  | { readonly commandId: CommandId; readonly target: "key"; readonly shortcut: string }

interface KeyboardShortcutsSettingsProps {
  readonly platform?: Platform
}

export function KeyboardShortcutsSettings({ platform }: KeyboardShortcutsSettingsProps) {
  const { t } = useTranslation("settings")
  const { t: tCommon } = useTranslation("common")
  const effectiveSet = useEffectiveShortcuts()
  const settled = useClientSettingsSettled()
  const resolvedPlatform: Platform = platform ?? (isMac ? "mac" : "other")

  const [state, dispatch] = useReducer(recorderPageReducer, INITIAL_STATE)
  const pendingFocusRef = useRef<PendingFocus | null>(null)
  const addButtonsRef = useRef(new Map<CommandId, HTMLButtonElement>())
  const keyButtonsRef = useRef(new Map<string, HTMLButtonElement>())
  const hintId = useId()

  const { recording, feedback, announcement } = state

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

  const keyButtonRef = (commandId: CommandId, shortcut: string) => (node: HTMLButtonElement | null) => {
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
      announcement: t("shortcuts.status.started", { command: tCommon(command.labelKey) }),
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
        command: tCommon(command.labelKey),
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
        command: tCommon(command.labelKey),
      }),
    })
    focusAdd(command.id)
  }

  return (
    <>
      <div role="status" aria-live="polite" aria-atomic="true" className="sr-only">
        {announcement}
      </div>

      {COMMAND_GROUPS.map(({ group, labelKey, descriptionKey, commands }) => (
        <Section key={group} title={t(labelKey)} description={t(descriptionKey)}>
          <ul aria-label={t(labelKey)} className="divide-y">
            {commands.map((command) => {
              const commandName = tCommon(command.labelKey)
              const entries = effectiveSet.byCommand.get(command.id) ?? []
              const isRecordingRow = recording?.commandId === command.id
              const isRecordingAdd = isRecordingRow && recording.replacing === null
              const inactiveEntries = entries.filter((entry) => !entry.active)

              return (
                <li key={command.id} className="py-2.5 first:pt-0 last:pb-0">
                  <div className="flex flex-wrap items-center justify-between gap-x-4 gap-y-2">
                    <span className="min-w-28 flex-1 text-sm font-medium text-foreground">
                      {commandName}
                    </span>
                    <div className="flex flex-wrap items-center justify-end gap-1.5">
                      {entries.map((entry) => {
                        const keyLabel = formatShortcutLabel(entry.press, resolvedPlatform, tCommon)
                        const isReplacingThis = isRecordingRow && recording.replacing === entry.shortcut

                        if (isReplacingThis) {
                          return (
                            <ShortcutRecorder
                              key={`${command.id}:${entry.shortcut}`}
                              command={command}
                              commandName={commandName}
                              entries={entries}
                              effectiveSet={effectiveSet}
                              platform={resolvedPlatform}
                              hintId={hintId}
                              onCommit={(press) => commitRecording(command, entry.shortcut, press)}
                              onUnchanged={(heldShortcut) => finishUnchanged(command.id, heldShortcut)}
                              onCancel={() => cancelWithReturnFocus({ commandId: command.id, replacing: entry.shortcut })}
                              onBlurCancel={() => cancelOnBlur({ commandId: command.id, replacing: entry.shortcut })}
                              onFeedback={(message) => dispatch({ type: "feedback", message })}
                            />
                          )
                        }

                        return (
                          <span
                            key={entry.shortcut}
                            className={cn(
                              "inline-flex h-9 items-stretch rounded-md border shadow-xs",
                              entry.active
                                ? "border-input bg-background dark:bg-input/30"
                                : "border-dashed border-warning/60 bg-warning/5"
                            )}
                          >
                            <button
                              ref={keyButtonRef(command.id, entry.shortcut)}
                              type="button"
                              disabled={!settled}
                              aria-label={t("shortcuts.changeKey", { key: keyLabel, command: commandName })}
                              onMouseDown={(event) => {
                                if (recording !== null) event.preventDefault()
                              }}
                              onClick={() => startRecording(command, entry.shortcut)}
                              className={cn(
                                "inline-flex h-full cursor-pointer items-center rounded-l-md px-2.5 font-sans text-xs font-medium outline-none transition-colors hover:bg-accent focus-visible:ring-2 focus-visible:ring-ring/50 disabled:pointer-events-none disabled:cursor-not-allowed disabled:opacity-50",
                                entry.active
                                  ? "text-foreground"
                                  : "text-muted-foreground line-through"
                              )}
                            >
                              <kbd className="font-sans">{keyLabel}</kbd>
                            </button>
                            <button
                              type="button"
                              disabled={!settled}
                              aria-label={t("shortcuts.removeKey", { key: keyLabel })}
                              onMouseDown={(event) => {
                                if (recording !== null) event.preventDefault()
                              }}
                              onClick={() => handleRemove(command, entry)}
                              className="inline-flex h-full w-8 cursor-pointer items-center justify-center rounded-r-md border-l text-muted-foreground outline-none transition-colors hover:bg-destructive/10 hover:text-destructive focus-visible:ring-2 focus-visible:ring-ring/50 disabled:pointer-events-none disabled:cursor-not-allowed disabled:opacity-50"
                            >
                              <X className="size-3.5" aria-hidden="true" />
                            </button>
                          </span>
                        )
                      })}

                      {isRecordingAdd ? (
                        <ShortcutRecorder
                          key={`${command.id}:+`}
                          command={command}
                          commandName={commandName}
                          entries={entries}
                          effectiveSet={effectiveSet}
                          platform={resolvedPlatform}
                          hintId={hintId}
                          onCommit={(press) => commitRecording(command, null, press)}
                          onUnchanged={(heldShortcut) => finishUnchanged(command.id, heldShortcut)}
                          onCancel={() => cancelWithReturnFocus({ commandId: command.id, replacing: null })}
                          onBlurCancel={() => cancelOnBlur({ commandId: command.id, replacing: null })}
                          onFeedback={(message) => dispatch({ type: "feedback", message })}
                        />
                      ) : (
                        <Button
                          ref={addButtonRef(command.id)}
                          type="button"
                          variant="outline"
                          size="icon"
                          disabled={!settled}
                          aria-label={t("shortcuts.addFor", { command: commandName })}
                          onMouseDown={(event) => {
                            if (recording !== null) event.preventDefault()
                          }}
                          onClick={() => startRecording(command, null)}
                        >
                          <Plus aria-hidden="true" />
                        </Button>
                      )}
                    </div>
                  </div>

                  {isRecordingRow && (
                    <p
                      id={hintId}
                      className={cn(
                        "mt-2 text-xs",
                        feedback ? "text-destructive" : "text-muted-foreground"
                      )}
                    >
                      {feedback ?? t("shortcuts.browserReservedHint")}
                    </p>
                  )}

                  {inactiveEntries.map((entry) => {
                    const winner = entry.overriddenBy ? COMMAND_BY_ID.get(entry.overriddenBy) : undefined
                    if (!winner) return null
                    const keyLabel = formatShortcutLabel(entry.press, resolvedPlatform, tCommon)
                    return (
                      <p key={`inactive:${entry.shortcut}`} className="mt-1.5 text-xs text-warning">
                        {t("shortcuts.inactiveReason", { key: keyLabel, command: tCommon(winner.labelKey) })}
                      </p>
                    )
                  })}
                </li>
              )
            })}
          </ul>
        </Section>
      ))}

      <Section title={t("shortcuts.groups.fixedKeys")} description={t("shortcuts.groupDescriptions.fixedKeys")}>
        <ul aria-label={t("shortcuts.groups.fixedKeys")} className="divide-y">
          {FIXED_KEY_ROWS.map((row) => (
            <li key={row.id} className="py-2.5 first:pt-0 last:pb-0">
              <div className="flex min-h-9 flex-wrap items-center justify-between gap-x-4 gap-y-2">
                <span className="min-w-28 flex-1 text-sm font-medium text-foreground">
                  {t(row.actionKey)}
                </span>
                <div className="flex flex-wrap items-center justify-end gap-1.5">
                  {row.keys.map((entry) => (
                    <kbd
                      key={entry.id}
                      className="inline-flex h-7 min-w-7 items-center justify-center rounded-md bg-muted px-2 font-sans text-xs font-medium text-muted-foreground"
                    >
                      {formatShortcutLabel(entry.press, resolvedPlatform, tCommon)}
                    </kbd>
                  ))}
                </div>
              </div>
            </li>
          ))}
        </ul>
      </Section>
    </>
  )
}
