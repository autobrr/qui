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
import { Accordion, AccordionContent, AccordionItem, AccordionTrigger } from "@/components/ui/accordion"
import { Button } from "@/components/ui/button"
import { useEffectiveShortcuts } from "@/hooks/useEffectiveShortcuts"
import { instancesQuery } from "@/hooks/useInstances"
import { useClientSettingsSettled } from "@/lib/client-settings"
import { isMac } from "@/lib/keyboard"
import {
  COMMANDS,
  type CommandDefinition,
  type CommandId,
  type CommandOwner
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
import { readStoredCommandShortcuts, writeStoredShortcuts } from "@/lib/shortcuts/store"
import {
  ShortcutCommandRow,
  type RecordingTarget,
  type VisibleCommandRow
} from "./ShortcutCommandRow"

const MAX_HEADER_KEYS = 4

const COMMAND_BY_ID = new Map<CommandId, CommandDefinition<CommandId, CommandOwner>>(
  COMMANDS.map((command) => [command.id, command])
)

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

function groupForCommand(commandId: CommandId): string {
  return COMMAND_BY_ID.get(commandId)?.group ?? "navigation"
}

type ShortcutQuestion =
  | {
    readonly kind: "move"
    readonly commandId: CommandId
    readonly replacing: string | null
    readonly press: KeyPress
    readonly holderId: CommandId
    readonly fromRecording: boolean
  }
  | { readonly kind: "resetAll"; readonly count: number }

interface ShortcutsPageState {
  readonly openGroups: string[]
  readonly recording: RecordingTarget | null
  readonly feedback: string | null
  readonly announcement: string
  readonly question: ShortcutQuestion | null
  readonly questionOpen: boolean
}

type ShortcutsPageAction =
  | { readonly type: "setOpenGroups"; readonly openGroups: string[] }
  | { readonly type: "start"; readonly target: RecordingTarget; readonly announcement: string }
  | { readonly type: "cancel"; readonly announcement: string }
  | { readonly type: "blur"; readonly target: RecordingTarget; readonly announcement: string }
  | { readonly type: "feedback"; readonly message: string }
  | { readonly type: "commit"; readonly announcement: string }
  | { readonly type: "remove"; readonly announcement: string }
  | { readonly type: "ask"; readonly question: ShortcutQuestion }
  | { readonly type: "answer"; readonly announcement: string }
  | { readonly type: "decline"; readonly announcement: string }

const INITIAL_STATE: ShortcutsPageState = {
  openGroups: [],
  recording: null,
  feedback: null,
  announcement: "",
  question: null,
  questionOpen: false,
}

function shortcutsPageReducer(
  state: ShortcutsPageState,
  action: ShortcutsPageAction
): ShortcutsPageState {
  switch (action.type) {
    case "setOpenGroups": {
      const stillOpen = state.recording
        ? action.openGroups.includes(groupForCommand(state.recording.commandId))
        : true
      return {
        ...state,
        openGroups: action.openGroups,
        recording: stillOpen ? state.recording : null,
        feedback: stillOpen ? state.feedback : null,
      }
    }
    case "start":
      return {
        ...state,
        recording: action.target,
        feedback: null,
        announcement: action.announcement,
      }
    case "cancel":
    case "commit":
    case "remove":
      return {
        ...state,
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
        ...state,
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
    case "ask":
      return { ...state, question: action.question, questionOpen: true }
    case "answer":
      return {
        ...state,
        questionOpen: false,
        recording: null,
        feedback: null,
        announcement: action.announcement,
      }
    case "decline": {
      if (!state.questionOpen) return state
      const endsRecording = state.question?.kind === "move" && state.question.fromRecording
      return {
        ...state,
        questionOpen: false,
        recording: endsRecording ? null : state.recording,
        feedback: endsRecording ? null : state.feedback,
        announcement: endsRecording ? action.announcement : state.announcement,
      }
    }
  }
}

type PendingFocus =
  | { readonly commandId: CommandId; readonly target: "add" }
  | { readonly commandId: CommandId; readonly target: "key"; readonly shortcut: string }

type FocusAfterQuestion = PendingFocus | { readonly target: "groups" }

interface GroupHeaderProps {
  readonly title: string
  readonly count: number
  readonly description: string
  readonly isOpen: boolean
  readonly activeKeyLabels?: readonly string[]
}

function GroupHeader({ title, count, description, isOpen, activeKeyLabels }: GroupHeaderProps) {
  const { t } = useTranslation("settings")
  const keyCount = activeKeyLabels?.length ?? 0
  const showPreview = !isOpen && keyCount > 0
  const visibleKeys = activeKeyLabels ? activeKeyLabels.slice(0, MAX_HEADER_KEYS) : []
  const overflowCount = keyCount > MAX_HEADER_KEYS ? keyCount - MAX_HEADER_KEYS : 0

  return (
    <div className="flex min-w-0 flex-1 items-center justify-between gap-4">
      <div className="min-w-0 flex-1">
        <div className="flex items-baseline gap-2">
          <span className="text-sm font-semibold text-foreground">{title}</span>
          {" "}
          <span className="text-xs font-normal tabular-nums text-muted-foreground">{count}</span>
        </div>
        <p className="mt-0.5 text-xs font-normal text-muted-foreground">{description}</p>
      </div>
      {showPreview && (
        <>
          <div aria-hidden="true" className="flex shrink-0 items-center gap-1 max-sm:hidden">
            {visibleKeys.map((keyLabel, index) => (
              <kbd
                key={`${keyLabel}:${index}`}
                className="inline-flex h-6 min-w-6 items-center justify-center rounded bg-muted px-1.5 font-sans text-xs font-medium text-foreground"
              >
                {keyLabel}
              </kbd>
            ))}
            {overflowCount > 0 && (
              <span className="ml-0.5 text-xs font-normal tabular-nums text-muted-foreground">
                +{overflowCount}
              </span>
            )}
          </div>
          <span className="hidden shrink-0 text-xs font-normal tabular-nums text-muted-foreground max-sm:inline">
            {" "}
            {t("shortcuts.keyCount", { count: keyCount })}
          </span>
        </>
      )}
    </div>
  )
}

interface KeyboardShortcutsSettingsProps {
  readonly platform?: Platform
}

export function KeyboardShortcutsSettings({ platform }: KeyboardShortcutsSettingsProps) {
  const { t } = useTranslation("settings")
  const { t: tCommon } = useTranslation("common")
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
  const addButtonsRef = useRef(new Map<CommandId, HTMLButtonElement>())
  const keyButtonsRef = useRef(new Map<string, HTMLButtonElement>())
  const hintId = useId()

  const { openGroups, recording, feedback, announcement, question, questionOpen } = state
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

  const navigationActiveKeys = collectActiveKeyLabels(navigationRows)
  const instanceActiveKeys = collectActiveKeyLabels(instanceRows)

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

    writeStoredShortcuts(new Map([[command.id, nextStored]]))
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
    writeStoredShortcuts(new Map([[command.id, nextStored]]))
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
    writeStoredShortcuts(new Map([[command.id, DEFAULT_STORED_SHORTCUTS]]))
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

  const renderCommandRows = (rows: readonly VisibleCommandRow[], ariaLabel: string) => (
    <ul aria-label={ariaLabel} className="divide-y divide-border/50 border-t border-border/50 pl-3 sm:pl-4">
      {rows.map((row) => (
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
        />
      ))}
    </ul>
  )

  return (
    <Section title={t("tabs.keyboardShortcuts")} description={t("shortcuts.description")}>
      <div role="status" aria-live="polite" aria-atomic="true" className="sr-only">
        {announcement}
      </div>

      <div className="sticky top-0 z-10 -mt-2 mb-0 flex items-center justify-end gap-2 border-b border-border/50 bg-card py-2">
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

      <Accordion
        type="multiple"
        value={openGroups}
        onValueChange={(nextOpenGroups) => dispatch({ type: "setOpenGroups", openGroups: nextOpenGroups })}
      >
        <AccordionItem value="navigation">
          <AccordionTrigger ref={firstGroupTriggerRef} className="items-center py-3.5 hover:no-underline">
            <GroupHeader
              title={t("shortcuts.groups.navigation")}
              count={navigationRows.length}
              description={t("shortcuts.groupDescriptions.navigation")}
              isOpen={openGroups.includes("navigation")}
              activeKeyLabels={navigationActiveKeys}
            />
          </AccordionTrigger>
          <AccordionContent className="pb-3">
            {renderCommandRows(navigationRows, t("shortcuts.groups.navigation"))}
          </AccordionContent>
        </AccordionItem>

        <AccordionItem value="instances">
          <AccordionTrigger className="items-center py-3.5 hover:no-underline">
            <GroupHeader
              title={t("shortcuts.groups.instances")}
              count={instanceRows.length}
              description={t("shortcuts.groupDescriptions.instances")}
              isOpen={openGroups.includes("instances")}
              activeKeyLabels={instanceActiveKeys}
            />
          </AccordionTrigger>
          <AccordionContent className="pb-3">
            {instanceRows.length > 0 ? (
              renderCommandRows(instanceRows, t("shortcuts.groups.instances"))
            ) : (
              <p className="border-t border-border/50 pt-3 pl-3 text-xs text-muted-foreground sm:pl-4">
                {t("shortcuts.noActiveInstances")}
              </p>
            )}
          </AccordionContent>
        </AccordionItem>

        <AccordionItem value="fixed-keys">
          <AccordionTrigger className="items-center py-3.5 hover:no-underline">
            <GroupHeader
              title={t("shortcuts.groups.fixedKeys")}
              count={FIXED_KEY_ROWS.length}
              description={t("shortcuts.groupDescriptions.fixedKeys")}
              isOpen={openGroups.includes("fixed-keys")}
            />
          </AccordionTrigger>
          <AccordionContent className="pb-3">
            <ul aria-label={t("shortcuts.groups.fixedKeys")} className="divide-y divide-border/50 border-t border-border/50 pl-3 sm:pl-4">
              {FIXED_KEY_ROWS.map((row) => (
                <li key={row.id} className="py-2.5 last:pb-0">
                  <div className="flex min-h-8 flex-wrap items-center justify-between gap-x-4 gap-y-2 max-sm:min-h-9">
                    <div className="flex min-w-28 flex-1 flex-wrap items-baseline gap-x-2 gap-y-0.5">
                      <span className="text-sm text-foreground">{t(row.actionKey)}</span>
                      <span className="text-xs text-muted-foreground max-sm:hidden">
                        {row.place === "everywhere"
                          ? t("shortcuts.places.everywhere")
                          : t("shortcuts.places.torrentList")}
                      </span>
                    </div>
                    <div className="ml-auto flex flex-wrap items-center justify-end gap-1.5">
                      {row.keys.map((entry) => (
                        <kbd
                          key={entry.id}
                          className="inline-flex h-6 min-w-6 items-center justify-center rounded border bg-transparent px-1.5 font-sans text-xs font-medium text-muted-foreground"
                        >
                          {formatShortcutLabel(entry.press, resolvedPlatform, tCommon)}
                        </kbd>
                      ))}
                    </div>
                  </div>
                </li>
              ))}
            </ul>
          </AccordionContent>
        </AccordionItem>
      </Accordion>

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
