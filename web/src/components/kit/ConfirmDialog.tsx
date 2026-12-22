/*
 * Copyright (c) 2026, s0up and the autobrr contributors.
 * SPDX-License-Identifier: GPL-2.0-or-later
 */

import { useRef, useState, type ReactNode } from "react"
import { useTranslation } from "react-i18next"

import { DialogActions } from "@/components/kit/DialogActions"
import { ResponsiveDialog, type DesktopDialogSize } from "@/components/kit/ResponsiveDialog"
import { useReturnFocus } from "@/components/kit/use-return-focus"
import { Button } from "@/components/ui/button"

interface ConfirmDialogProps {
  open: boolean
  onOpenChange: (open: boolean) => void
  title: ReactNode
  description: ReactNode
  confirmLabel: string
  cancelLabel?: string
  onConfirm: () => void | Promise<unknown>
  onCloseAutoFocus?: (event: Event) => void
  reversible?: boolean
  confirmDisabled?: boolean
  closeAtOnce?: boolean
  size?: DesktopDialogSize
  secondary?: ReactNode
  children?: ReactNode
}

export function ConfirmDialog({ open, onOpenChange, title, description, confirmLabel, cancelLabel, onConfirm, onCloseAutoFocus, reversible = false, confirmDisabled = false, closeAtOnce = false, size = "sm", secondary, children }: ConfirmDialogProps) {
  const { t } = useTranslation("common")
  const [pending, setPending] = useState(false)
  const returnFocus = useReturnFocus()
  const cancelRef = useRef<HTMLButtonElement>(null)

  const confirm = async () => {
    const result = onConfirm()
    if (closeAtOnce) {
      onOpenChange(false)
      if (result instanceof Promise) await result.catch(() => undefined)
      return
    }
    if (!(result instanceof Promise)) {
      onOpenChange(false)
      return
    }
    setPending(true)
    try {
      await result
      onOpenChange(false)
    } catch {
      return
    } finally {
      setPending(false)
    }
  }

  const focusCancel = (event: Event) => {
    event.preventDefault()
    returnFocus.remember()
    cancelRef.current?.focus()
  }

  return (
    <ResponsiveDialog
      kind="quick"
      role="alertdialog"
      size={size}
      open={open}
      onOpenChange={onOpenChange}
      dismissible={!pending}
      title={title}
      description={description}
      onOpenAutoFocus={focusCancel}
      onCloseAutoFocus={(event) => {
        onCloseAutoFocus?.(event)
        if (!event.defaultPrevented) returnFocus.restore(event)
      }}
      footer={
        <DialogActions secondary={secondary}>
          <Button ref={cancelRef} type="button" variant="outline" disabled={pending} onClick={() => onOpenChange(false)}>
            {cancelLabel ?? t("actions.cancel")}
          </Button>
          <Button type="button" variant={reversible ? "default" : "destructive"} pending={pending} disabled={confirmDisabled} onClick={() => void confirm()}>
            {confirmLabel}
          </Button>
        </DialogActions>
      }
    >
      {children}
    </ResponsiveDialog>
  )
}
