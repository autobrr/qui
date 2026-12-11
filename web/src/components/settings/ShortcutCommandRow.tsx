/*
 * Copyright (c) 2026, s0up and the autobrr contributors.
 * SPDX-License-Identifier: GPL-2.0-or-later
 */

import { Plus, RotateCcw, X } from "lucide-react"
import { useRef } from "react"
import { useTranslation } from "react-i18next"

import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger
} from "@/components/ui/dropdown-menu"

import type { CommandDefinition, CommandId, CommandOwner } from "@/lib/shortcuts/commands"
import type { EffectiveCommandShortcut, EffectiveShortcuts } from "@/lib/shortcuts/effective-set"
import { formatShortcutLabel } from "@/lib/shortcuts/label"
import type { KeyPress, Platform } from "@/lib/shortcuts/press"
import { parseShortcut } from "@/lib/shortcuts/shortcut"
import { cn } from "@/lib/utils"
import { ShortcutRecorder } from "./ShortcutRecorder"

export interface VisibleCommandRow {
  readonly command: CommandDefinition<CommandId, CommandOwner>
  readonly label: string
  readonly slotLabel?: string
  readonly vacantLabel?: string
}

const BROWSER_KEY_EXAMPLE = parseShortcut("mod+t")

export interface RecordingTarget {
  readonly commandId: CommandId
  readonly replacing: string | null
}

interface ShortcutCommandRowProps {
  readonly row: VisibleCommandRow
  readonly entries: readonly EffectiveCommandShortcut<CommandId>[]
  readonly changed: boolean
  readonly effectiveSet: EffectiveShortcuts<CommandId, CommandOwner>
  readonly platform: Platform
  readonly settled: boolean
  readonly recording: RecordingTarget | null
  readonly feedback: string | null
  readonly hintId: string
  readonly getCommandName: (id: CommandId) => string
  readonly addButtonRef: (node: HTMLButtonElement | null) => void
  readonly keyButtonRef: (shortcut: string) => (node: HTMLButtonElement | null) => void
  readonly onStartRecording: (command: CommandDefinition<CommandId, CommandOwner>, replacing: string | null) => void
  readonly onCommitRecording: (command: CommandDefinition<CommandId, CommandOwner>, replacing: string | null, press: KeyPress) => void
  readonly onFinishUnchanged: (commandId: CommandId, shortcut: string) => void
  readonly onConflict: (commandId: CommandId, replacing: string | null, press: KeyPress, holderId: CommandId) => void
  readonly onMoveHere: (commandId: CommandId, press: KeyPress, holderId: CommandId) => void
  readonly onReset: (command: CommandDefinition<CommandId, CommandOwner>) => void
  readonly onCancelRecording: (target: RecordingTarget) => void
  readonly onBlurCancel: (target: RecordingTarget) => void
  readonly onFeedback: (message: string) => void
  readonly onRemove: (command: CommandDefinition<CommandId, CommandOwner>, entry: EffectiveCommandShortcut<CommandId>) => void
  readonly onFocusRow: (commandId: CommandId) => void
  readonly onLeaveRow: (commandId: CommandId) => void
}

export function ShortcutCommandRow({
  row,
  entries,
  changed,
  effectiveSet,
  platform,
  settled,
  recording,
  feedback,
  hintId,
  getCommandName,
  addButtonRef,
  keyButtonRef,
  onStartRecording,
  onCommitRecording,
  onFinishUnchanged,
  onConflict,
  onMoveHere,
  onReset,
  onCancelRecording,
  onBlurCancel,
  onFeedback,
  onRemove,
  onFocusRow,
  onLeaveRow,
}: ShortcutCommandRowProps) {
  const { t } = useTranslation("settings")
  const { t: tCommon } = useTranslation("common")
  const { command, label, slotLabel, vacantLabel } = row
  const isRecordingRow = recording?.commandId === command.id
  const isRecordingAdd = isRecordingRow && recording.replacing === null
  const inactiveEntries = entries.filter((entry) => !entry.active)
  const resetChosenRef = useRef(false)

  return (
    <li
      className="py-2.5 last:pb-0"
      onFocus={() => onFocusRow(command.id)}
      onBlur={(event) => {
        if (event.relatedTarget instanceof Node && event.currentTarget.contains(event.relatedTarget)) return
        onLeaveRow(command.id)
      }}
    >
      <div className="flex min-h-8 flex-wrap items-center justify-between gap-x-4 gap-y-2 max-sm:min-h-9">
        <div className="flex min-w-28 flex-1 flex-wrap items-baseline gap-x-2 gap-y-0.5">
          <span className="text-sm text-foreground">{label}</span>
          {changed && (
            <DropdownMenu>
              <DropdownMenuTrigger asChild>
                <button
                  type="button"
                  disabled={!settled}
                  aria-label={t("shortcuts.changedMark", { command: label })}
                  className="-mx-1 inline-flex size-5 shrink-0 cursor-pointer items-center justify-center self-center rounded-full outline-none transition-colors hover:bg-accent focus-visible:ring-2 focus-visible:ring-ring/50 disabled:pointer-events-none data-[state=open]:bg-accent"
                >
                  <span aria-hidden="true" className="size-1.5 rounded-full bg-primary" />
                </button>
              </DropdownMenuTrigger>
              <DropdownMenuContent
                align="start"
                sideOffset={10}
                onCloseAutoFocus={(event) => {
                  if (!resetChosenRef.current) return
                  resetChosenRef.current = false
                  event.preventDefault()
                  onReset(command)
                }}
              >
                <DropdownMenuItem onSelect={() => { resetChosenRef.current = true }}>
                  <RotateCcw aria-hidden="true" />
                  {t("shortcuts.resetToDefault")}
                </DropdownMenuItem>
              </DropdownMenuContent>
            </DropdownMenu>
          )}
          {slotLabel && (
            <span className="text-xs text-muted-foreground">{slotLabel}</span>
          )}
          {vacantLabel && (
            <span className="text-xs text-warning">{vacantLabel}</span>
          )}
        </div>

        <div className="ml-auto flex flex-wrap items-center justify-end gap-1.5">
          {entries.map((entry) => {
            const keyLabel = formatShortcutLabel(entry.press, platform, tCommon)
            const isReplacingThis = isRecordingRow && recording.replacing === entry.shortcut

            if (isReplacingThis) {
              return (
                <ShortcutRecorder
                  key={`${command.id}:${entry.shortcut}`}
                  command={command}
                  commandName={label}
                  entries={entries}
                  effectiveSet={effectiveSet}
                  platform={platform}
                  hintId={hintId}
                  onCommit={(press) => onCommitRecording(command, entry.shortcut, press)}
                  onUnchanged={(heldShortcut) => onFinishUnchanged(command.id, heldShortcut)}
                  onConflict={(press, holderId) => onConflict(command.id, entry.shortcut, press, holderId)}
                  onCancel={() => onCancelRecording({ commandId: command.id, replacing: entry.shortcut })}
                  onBlurCancel={() => onBlurCancel({ commandId: command.id, replacing: entry.shortcut })}
                  onFeedback={onFeedback}
                />
              )
            }

            return (
              <span
                key={entry.shortcut}
                className={cn(
                  "inline-flex h-8 items-stretch rounded-md max-sm:h-9",
                  entry.active
                    ? "bg-muted"
                    : "border border-dashed border-warning/60 bg-warning/5"
                )}
              >
                <button
                  ref={keyButtonRef(entry.shortcut)}
                  type="button"
                  disabled={!settled}
                  aria-label={t("shortcuts.changeKey", { key: keyLabel, command: label })}
                  onMouseDown={(event) => {
                    if (recording !== null) event.preventDefault()
                  }}
                  onClick={() => onStartRecording(command, entry.shortcut)}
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
                  onClick={() => onRemove(command, entry)}
                  className="inline-flex h-full w-7 cursor-pointer items-center justify-center rounded-r-md text-muted-foreground outline-none transition-colors hover:bg-destructive/15 hover:text-destructive focus-visible:ring-2 focus-visible:ring-ring/50 disabled:pointer-events-none disabled:cursor-not-allowed disabled:opacity-50 max-sm:w-8"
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
              commandName={label}
              entries={entries}
              effectiveSet={effectiveSet}
              platform={platform}
              hintId={hintId}
              onCommit={(press) => onCommitRecording(command, null, press)}
              onUnchanged={(heldShortcut) => onFinishUnchanged(command.id, heldShortcut)}
              onConflict={(press, holderId) => onConflict(command.id, null, press, holderId)}
              onCancel={() => onCancelRecording({ commandId: command.id, replacing: null })}
              onBlurCancel={() => onBlurCancel({ commandId: command.id, replacing: null })}
              onFeedback={onFeedback}
            />
          ) : (
            <button
              ref={addButtonRef}
              type="button"
              disabled={!settled}
              aria-label={t("shortcuts.addFor", { command: label })}
              onMouseDown={(event) => {
                if (recording !== null) event.preventDefault()
              }}
              onClick={() => onStartRecording(command, null)}
              className="-mr-1.5 inline-flex size-8 cursor-pointer items-center justify-center rounded-md text-muted-foreground outline-none transition-colors hover:bg-accent hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring/50 disabled:pointer-events-none disabled:cursor-not-allowed disabled:opacity-50 max-sm:size-9"
            >
              <Plus className="size-4" aria-hidden="true" />
            </button>
          )}
        </div>
      </div>

      {isRecordingRow && (
        <p
          id={hintId}
          className={cn(
            "mt-1.5 text-xs text-pretty sm:text-right",
            feedback ? "text-destructive" : "text-muted-foreground"
          )}
        >
          {feedback ?? t("shortcuts.browserReservedHint", {
            key: BROWSER_KEY_EXAMPLE ? formatShortcutLabel(BROWSER_KEY_EXAMPLE, platform, tCommon) : "",
          })}
        </p>
      )}

      {inactiveEntries.map((entry) => {
        const holderId = entry.overriddenBy
        if (!holderId) return null
        const keyLabel = formatShortcutLabel(entry.press, platform, tCommon)
        return (
          <p key={`inactive:${entry.shortcut}`} className="mt-1.5 flex flex-wrap items-baseline gap-x-2 text-xs text-warning">
            {t("shortcuts.inactiveReason", { key: keyLabel, command: getCommandName(holderId) })}
            <button
              type="button"
              disabled={!settled}
              onClick={() => onMoveHere(command.id, entry.press, holderId)}
              className="cursor-pointer rounded-sm font-medium text-foreground underline underline-offset-2 outline-none hover:text-primary focus-visible:ring-2 focus-visible:ring-ring/50 disabled:pointer-events-none disabled:opacity-50"
            >
              {t("shortcuts.moveItHere")}
            </button>
          </p>
        )
      })}
    </li>
  )
}
