/*
 * Copyright (c) 2026, s0up and the autobrr contributors.
 * SPDX-License-Identifier: GPL-2.0-or-later
 */

import { useCallback, useRef, type KeyboardEvent } from "react"
import { useTranslation } from "react-i18next"

import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import {
  COMMANDS,
  type CommandDefinition,
  type CommandId,
  type CommandOwner
} from "@/lib/shortcuts/commands"
import type { EffectiveCommandShortcut, EffectiveShortcuts } from "@/lib/shortcuts/effective-set"
import { findFixedKey, fixedKeyDisplay } from "@/lib/shortcuts/fixed-keys"
import { formatShortcutLabel } from "@/lib/shortcuts/label"
import { setShortcutRecording } from "@/lib/shortcuts/listener"
import { readKeyPress, type KeyPress, type Platform } from "@/lib/shortcuts/press"
import { findClashingCommand, findHeldShortcutOnCommand } from "@/lib/shortcuts/store"

export interface ShortcutRecorderProps {
  readonly command: CommandDefinition<CommandId, CommandOwner>
  readonly commandName: string
  readonly getCommandName: (id: CommandId) => string
  readonly entries: readonly EffectiveCommandShortcut<CommandId>[]
  readonly effectiveSet: EffectiveShortcuts<CommandId, CommandOwner>
  readonly platform: Platform
  readonly hintId: string
  readonly onCommit: (press: KeyPress) => void
  readonly onUnchanged: (heldShortcut: string) => void
  readonly onCancel: () => void
  readonly onBlurCancel: () => void
  readonly onFeedback: (message: string) => void
}

export function ShortcutRecorder({
  command,
  commandName,
  getCommandName,
  entries,
  effectiveSet,
  platform,
  hintId,
  onCommit,
  onUnchanged,
  onCancel,
  onBlurCancel,
  onFeedback,
}: ShortcutRecorderProps) {
  const { t } = useTranslation("settings")
  const { t: tCommon } = useTranslation("common")
  const closedRef = useRef(false)

  const inputRefCallback = useCallback((node: HTMLInputElement | null) => {
    if (!node) return
    setShortcutRecording(true)
    node.focus()
    return () => {
      setShortcutRecording(false)
    }
  }, [])

  const handleKeyDown = (event: KeyboardEvent<HTMLInputElement>) => {
    if (event.key === "Tab" && !event.ctrlKey && !event.altKey && !event.metaKey) {
      return
    }

    if (
      event.key === "Escape" &&
      !event.ctrlKey &&
      !event.altKey &&
      !event.metaKey &&
      !event.shiftKey
    ) {
      event.preventDefault()
      event.stopPropagation()
      closedRef.current = true
      onCancel()
      return
    }

    if (event.repeat) {
      event.preventDefault()
      event.stopPropagation()
      return
    }

    const read = readKeyPress(event.nativeEvent, platform, false)

    if (read.kind !== "press") {
      if (read.kind === "not-a-press") {
        return
      }
      if (read.kind === "ime") {
        onFeedback(t("shortcuts.errors.ime"))
        return
      }
      event.preventDefault()
      event.stopPropagation()
      if (read.kind === "dead") {
        onFeedback(t("shortcuts.errors.dead"))
        return
      }
      onFeedback(t("shortcuts.errors.altgr"))
      return
    }

    event.preventDefault()
    event.stopPropagation()

    const fixed = findFixedKey(read.press)
    if (fixed) {
      const display = fixedKeyDisplay(fixed.id)
      const keyLabel = formatShortcutLabel(display.press, platform, tCommon)
      onFeedback(t("shortcuts.errors.fixedKey", { key: keyLabel, action: t(display.actionKey) }))
      return
    }

    const clashing = findClashingCommand(effectiveSet, COMMANDS, command.id, read.press)
    if (clashing) {
      const keyLabel = formatShortcutLabel(read.press, platform, tCommon)
      onFeedback(t("shortcuts.errors.takenBy", { key: keyLabel, command: getCommandName(clashing.id) }))
      return
    }

    const held = findHeldShortcutOnCommand(entries, read.press, platform)
    if (held) {
      closedRef.current = true
      onUnchanged(held.shortcut)
      return
    }

    closedRef.current = true
    onCommit(read.press)
  }

  const handleBlur = () => {
    if (closedRef.current) return
    closedRef.current = true
    onBlurCancel()
  }

  const handleCancelClick = () => {
    if (closedRef.current) return
    closedRef.current = true
    onCancel()
  }

  return (
    <div className="flex items-center gap-1.5">
      <Input
        ref={inputRefCallback}
        type="text"
        inputMode="none"
        value=""
        onChange={() => {}}
        onCompositionStart={() => onFeedback(t("shortcuts.errors.ime"))}
        onKeyDown={handleKeyDown}
        onBlur={handleBlur}
        placeholder={t("shortcuts.pressAKey")}
        aria-label={t("shortcuts.recorderLabel", { command: commandName })}
        aria-describedby={hintId}
        className="h-8 w-36 text-xs max-sm:h-9 max-sm:w-32"
      />
      <Button
        type="button"
        variant="outline"
        size="sm"
        tabIndex={-1}
        onMouseDown={(event) => event.preventDefault()}
        onClick={handleCancelClick}
        className="max-sm:h-9"
      >
        {tCommon("actions.cancel")}
      </Button>
    </div>
  )
}
