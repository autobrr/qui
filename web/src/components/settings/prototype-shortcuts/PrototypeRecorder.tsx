/*
 * Copyright (c) 2026, s0up and the autobrr contributors.
 * SPDX-License-Identifier: GPL-2.0-or-later
 */

import { useCallback, useRef, type KeyboardEvent } from "react"
import { useTranslation } from "react-i18next"

import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { findFixedKey, fixedKeyDisplay } from "@/lib/shortcuts/fixed-keys"
import { formatShortcutLabel } from "@/lib/shortcuts/label"
import { setShortcutRecording } from "@/lib/shortcuts/listener"
import { readKeyPress, type KeyPress, type Platform } from "@/lib/shortcuts/press"
import { cn } from "@/lib/utils"

interface PrototypeRecorderProps {
  readonly commandName: string
  readonly platform: Platform
  readonly hintId: string
  readonly compact?: boolean
  readonly holdOpen?: boolean
  readonly onCommit: (press: KeyPress) => void
  readonly onCancel: () => void
  readonly onFeedback: (message: string) => void
}

export function PrototypeRecorder({
  commandName,
  platform,
  hintId,
  compact = false,
  holdOpen = false,
  onCommit,
  onCancel,
  onFeedback,
}: PrototypeRecorderProps) {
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
      if (read.kind === "not-a-press") return
      if (read.kind === "ime") {
        onFeedback(t("shortcuts.errors.ime"))
        return
      }
      event.preventDefault()
      event.stopPropagation()
      onFeedback(read.kind === "dead" ? t("shortcuts.errors.dead") : t("shortcuts.errors.altgr"))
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

    closedRef.current = true
    onCommit(read.press)
  }

  const handleBlur = () => {
    if (closedRef.current || holdOpen) return
    closedRef.current = true
    onCancel()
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
        className={cn(
          "border-primary/60 text-xs ring-2 ring-primary/20",
          compact ? "h-7 w-28 sm:w-32" : "h-8 w-32 sm:w-36"
        )}
      />
      <Button
        type="button"
        variant="outline"
        size="sm"
        tabIndex={-1}
        onMouseDown={(event) => event.preventDefault()}
        onClick={handleCancelClick}
        className={cn(compact ? "h-7 px-2 text-xs" : "h-8 px-2.5 text-xs")}
      >
        {tCommon("actions.cancel")}
      </Button>
    </div>
  )
}
