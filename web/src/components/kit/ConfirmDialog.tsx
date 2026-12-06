/*
 * Copyright (c) 2026, s0up and the autobrr contributors.
 * SPDX-License-Identifier: GPL-2.0-or-later
 */

import { useRef, useState, type ReactNode } from "react"
import { useTranslation } from "react-i18next"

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
  reversible?: boolean
  confirmDisabled?: boolean
  closeAtOnce?: boolean
  size?: DesktopDialogSize
  children?: ReactNode
}

export function ConfirmDialog({ open, onOpenChange, title, description, confirmLabel, cancelLabel, onConfirm, reversible = false, confirmDisabled = false, closeAtOnce = false, size = "sm", children }: ConfirmDialogProps) {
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
      onCloseAutoFocus={returnFocus.restore}
      footer={
        <div className="flex gap-2 sm:justify-end">
          <Button ref={cancelRef} type="button" variant="outline" className="max-sm:h-11 max-sm:flex-1" disabled={pending} onClick={() => onOpenChange(false)}>
            {cancelLabel ?? t("actions.cancel")}
          </Button>
          <Button type="button" variant={reversible ? "default" : "destructive"} className="max-sm:h-11 max-sm:flex-1" pending={pending} disabled={confirmDisabled} onClick={() => void confirm()}>
            {confirmLabel}
          </Button>
        </div>
      }
    >
      {children}
    </ResponsiveDialog>
  )
}
