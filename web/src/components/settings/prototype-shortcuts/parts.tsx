/*
 * Copyright (c) 2026, s0up and the autobrr contributors.
 * SPDX-License-Identifier: GPL-2.0-or-later
 */

import { Plus, RotateCcw, Search, X } from "lucide-react"
import { useId, type FocusEvent, type ReactNode } from "react"

import { ConfirmDialog } from "@/components/kit/ConfirmDialog"
import { Button } from "@/components/ui/button"
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger
} from "@/components/ui/dropdown-menu"
import { Input } from "@/components/ui/input"
import { cn } from "@/lib/utils"

import {
  PROTOTYPE_COMMANDS,
  type PrototypeCommandRow,
  type PrototypeShortcutEntry
} from "./commands"
import { type PrototypeFixedRow, type ShortcutsPrototypeState } from "./data"
import { PrototypeRecorder } from "./PrototypeRecorder"

const BROWSER_HINT = "Keys that the browser or the system keeps, such as Ctrl+T, do not arrive here."
const FOCUS_RING = "outline-none focus-visible:ring-2 focus-visible:ring-ring/50"

export const COMMAND_COUNT = PROTOTYPE_COMMANDS.length

export function rowFocusProps(state: ShortcutsPrototypeState, commandId: string) {
  return {
    onBlur: (event: FocusEvent<HTMLElement>) => {
      if (event.currentTarget.contains(event.relatedTarget)) return
      state.clearPinnedIfOutside(commandId)
    },
  }
}

export function ShortcutSearch({ state, placeholder, className }: {
  state: ShortcutsPrototypeState
  placeholder?: string
  className?: string
}) {
  return (
    <div className={cn("relative min-w-0 grow", className)}>
      <Search className="pointer-events-none absolute top-1/2 left-2.5 size-4 -translate-y-1/2 text-muted-foreground" />
      <Input
        type="search"
        value={state.query}
        onChange={(event) => state.setQuery(event.target.value)}
        placeholder={placeholder ?? "Search by command, group, or key"}
        aria-label="Search keyboard shortcuts"
        data-prototype-search="true"
        className="pl-8"
      />
    </div>
  )
}

export function ShortcutToolbar({ state, placeholder, sticky = false }: {
  state: ShortcutsPrototypeState
  placeholder?: string
  sticky?: boolean
}) {
  return (
    <div className={cn("flex min-w-0 grow items-center gap-2", sticky && "sticky top-0 z-10 -mt-2 bg-card py-2")}>
      <ShortcutSearch state={state} placeholder={placeholder} />
      <Button
        type="button"
        variant="outline"
        disabled={state.changedCount === 0}
        onClick={() => state.setResetAllOpen(true)}
      >
        <RotateCcw />
        Reset all
      </Button>
    </div>
  )
}

export function ShortcutDialogs({ state }: { state: ShortcutsPrototypeState }) {
  const move = state.pendingMove
  const target = move ? state.rows.find((row) => row.command.id === move.targetCommandId)?.command : undefined
  return (
    <>
      <ConfirmDialog
        open={move !== null}
        onOpenChange={(open) => !open && state.cancelMove()}
        title="Move it here?"
        description={move ? `${state.formatKey(move.press)} runs ${move.fromCommand.name}. Move it to ${target?.name ?? "this command"}?` : ""}
        confirmLabel="Move it here"
        reversible
        closeAtOnce
        onConfirm={state.confirmMove}
      />
      <ConfirmDialog
        open={state.resetAllOpen}
        onOpenChange={state.setResetAllOpen}
        title="Reset all shortcuts?"
        description={`${state.changedCount} changed commands go back to their default keys.`}
        confirmLabel="Reset all"
        closeAtOnce
        onConfirm={state.resetAll}
      />
    </>
  )
}

export function ChangedMark({ state, row }: { state: ShortcutsPrototypeState; row: PrototypeCommandRow }) {
  if (!row.changed) return null
  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <button
          type="button"
          title="Changed from the default"
          aria-label={`${row.command.name} is changed from the default`}
          className={cn(
            "group/mark -mx-1.5 inline-flex size-5 shrink-0 cursor-pointer items-center justify-center rounded-full transition-colors hover:bg-accent data-[state=open]:bg-accent",
            FOCUS_RING
          )}
        >
          <span className="size-1.5 rounded-full bg-primary" />
        </button>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="start">
        <DropdownMenuItem onSelect={() => state.resetCommand(row.command.id)}>
          <RotateCcw />
          Reset to default
        </DropdownMenuItem>
      </DropdownMenuContent>
    </DropdownMenu>
  )
}

export function FixedKeys({ row }: { row: PrototypeFixedRow }) {
  return (
    <span className="flex flex-wrap items-center justify-end gap-1">
      {row.keyLabels.map((label) => (
        <kbd
          key={label}
          className="inline-flex h-6 min-w-6 items-center justify-center rounded border px-1.5 font-sans text-xs font-medium text-muted-foreground"
        >
          {label}
        </kbd>
      ))}
    </span>
  )
}

function EditableKey({ state, row, entry, dense }: {
  state: ShortcutsPrototypeState
  row: PrototypeCommandRow
  entry: PrototypeShortcutEntry
  dense: boolean
}) {
  const label = state.formatKey(entry.press)
  return (
    <span
      className={cn(
        "inline-flex items-stretch rounded-md border text-xs font-medium max-sm:h-9",
        dense ? "h-7" : "h-8",
        entry.overriddenBy ? "border-dashed border-warning/60 bg-warning/5" : "border-transparent bg-muted"
      )}
    >
      <button
        type="button"
        aria-label={`Change ${label} for ${row.command.name}`}
        onClick={() => state.startRecording(row.command.id, entry.shortcut)}
        className={cn(
          "inline-flex cursor-pointer items-center rounded-l-md pr-1.5 pl-2 transition-colors hover:bg-accent",
          FOCUS_RING,
          entry.overriddenBy ? "text-muted-foreground line-through" : "text-foreground"
        )}
      >
        <kbd className="font-sans">{label}</kbd>
      </button>
      <button
        type="button"
        aria-label={`Remove ${label}`}
        onClick={() => state.removeShortcut(row.command.id, entry.shortcut)}
        className={cn(
          "inline-flex w-6 cursor-pointer items-center justify-center rounded-r-md text-muted-foreground/70 transition-colors hover:bg-destructive/10 hover:text-destructive max-sm:w-8",
          FOCUS_RING
        )}
      >
        <X className="size-3" aria-hidden="true" />
      </button>
    </span>
  )
}

export function RowKeys({ state, row, dense = false, quiet = false, hint = "inline" }: {
  state: ShortcutsPrototypeState
  row: PrototypeCommandRow
  dense?: boolean
  quiet?: boolean
  hint?: "inline" | "bubble"
}) {
  const hintId = useId()
  const recording = state.recording?.commandId === row.command.id ? state.recording : null
  const recorder = (key: string) => (
    <PrototypeRecorder
      key={key}
      commandName={row.command.name}
      platform={state.platform}
      hintId={hintId}
      compact={dense}
      holdOpen={state.pendingMove !== null}
      onCommit={(press) => state.tryCommit(row.command.id, recording?.replacing ?? null, press)}
      onCancel={state.cancelRecording}
      onFeedback={state.setFeedback}
    />
  )

  const add = recording && recording.replacing === null ? recorder("+") : (
    <button
      key="+"
      type="button"
      aria-label={`Add shortcut for ${row.command.name}`}
      data-prototype-add={row.command.id}
      onClick={() => state.startRecording(row.command.id, null)}
      className={cn(
        "inline-flex shrink-0 cursor-pointer items-center justify-center rounded-md text-muted-foreground transition-[color,background-color,opacity] hover:bg-accent hover:text-foreground max-sm:size-9",
        FOCUS_RING,
        dense ? "size-7" : "size-8",
        quiet && "opacity-0 group-focus-within/row:opacity-100 group-hover/row:opacity-100 pointer-coarse:opacity-100",
        quiet && "pointer-coarse:order-last",
        quiet && row.shortcuts.length > 0 && "w-0 group-focus-within/row:w-7 group-hover/row:w-7 pointer-coarse:w-9"
      )}
    >
      <Plus className="size-4" aria-hidden="true" />
    </button>
  )

  return (
    <span className="relative flex flex-wrap items-center justify-end gap-1.5">
      {quiet && add}
      {row.shortcuts.map((entry) =>
        recording?.replacing === entry.shortcut
          ? recorder(entry.shortcut)
          : <EditableKey key={entry.shortcut} state={state} row={row} entry={entry} dense={dense} />
      )}
      {!quiet && add}
      {recording && hint === "bubble" && (
        <span
          id={hintId}
          className={cn(
            "absolute top-full right-0 z-20 mt-1.5 w-64 rounded-md border bg-popover px-2.5 py-2 text-left text-xs shadow-md",
            state.feedback ? "text-destructive" : "text-muted-foreground"
          )}
        >
          {state.feedback ?? BROWSER_HINT}
        </span>
      )}
    </span>
  )
}

export function RowNotes({ state, row, hint = true, className }: {
  state: ShortcutsPrototypeState
  row: PrototypeCommandRow
  hint?: boolean
  className?: string
}) {
  const recording = state.recording?.commandId === row.command.id
  const inactive = row.shortcuts.filter((entry) => entry.overriddenBy)
  if (!(recording && hint) && inactive.length === 0) return null
  return (
    <span className={cn("block space-y-1 pb-2 text-xs", className)}>
      {recording && hint && (
        <span className={cn("block", state.feedback ? "text-destructive" : "text-muted-foreground")}>
          {state.feedback ?? BROWSER_HINT}
        </span>
      )}
      {inactive.map((entry) => (
        <span key={entry.shortcut} className="flex flex-wrap items-center gap-x-2 text-warning">
          Not active — {entry.overriddenBy} uses {state.formatKey(entry.press)}
          <button
            type="button"
            data-prototype-move={row.command.id}
            onClick={() => state.requestMove(row.command.id, entry)}
            className={cn("cursor-pointer rounded-sm font-medium text-foreground underline underline-offset-2 hover:text-primary", FOCUS_RING)}
          >
            Move it here
          </button>
        </span>
      ))}
    </span>
  )
}

export function NoMatch({ state }: { state: ShortcutsPrototypeState }) {
  return (
    <p className="flex flex-wrap items-center gap-x-3 gap-y-1 py-6 text-sm text-muted-foreground">
      No command or key matches “{state.query}”.
      <Button type="button" variant="outline" size="xs" onClick={() => state.setQuery("")}>
        Clear search
      </Button>
    </p>
  )
}

export function SubHeading({ children, count, className }: { children: ReactNode; count?: ReactNode; className?: string }) {
  return (
    <h3 className={cn("flex items-baseline gap-2 text-xs font-semibold tracking-wide text-muted-foreground uppercase", className)}>
      {children}
      {count !== undefined && <span className="font-normal tabular-nums normal-case">{count}</span>}
    </h3>
  )
}
