/*
 * Copyright (c) 2026, s0up and the autobrr contributors.
 * SPDX-License-Identifier: GPL-2.0-or-later
 */

import { useId, type FormEvent, type ReactNode, type RefObject } from "react"
import { useTranslation } from "react-i18next"

import { ResponsiveDialog, type DesktopDialogSize } from "@/components/kit/ResponsiveDialog"
import { useReturnFocus } from "@/components/kit/use-return-focus"
import { Button } from "@/components/ui/button"
import { useIsPhone } from "@/hooks/useMediaQuery"
import { cn } from "@/lib/utils"

type EditorSubmit =
  | {
    submitLabel: string
    pendingLabel?: string
    onSubmit: () => void
  }
  | { submitLabel?: never; pendingLabel?: never; onSubmit?: never }

type EditorProps = EditorSubmit & {
  open: boolean
  onOpenChange: (open: boolean) => void
  title: ReactNode
  description?: ReactNode
  pending?: boolean
  submitDisabled?: boolean
  error?: ReactNode
  secondaryActions?: ReactNode
  size?: DesktopDialogSize
  returnFocusTo?: RefObject<HTMLElement | null>
  initialFocus?: string
  pinned?: ReactNode
  children: ReactNode
}

export function Editor({ open, onOpenChange, title, description, submitLabel, pendingLabel, onSubmit, pending = false, submitDisabled = false, error, secondaryActions, size = "default", returnFocusTo, initialFocus, pinned, children }: EditorProps) {
  const { t } = useTranslation("common")
  const phone = useIsPhone()
  const returnFocus = useReturnFocus(returnFocusTo)
  const formId = useId()
  const handleSubmit = (event: FormEvent) => {
    event.preventDefault()
    if (!pending && !submitDisabled) onSubmit?.()
  }

  const handleOpenAutoFocus = (event: Event) => {
    event.preventDefault()
    returnFocus.remember()
    const content = event.currentTarget as HTMLElement
    const touch = window.matchMedia?.("(pointer: coarse)").matches ?? false
    const field = phone || touch ? null : content.querySelector<HTMLElement>(initialFocus ?? "input:not([type=hidden]):not(:disabled), textarea:not(:disabled), [role=combobox]:not(:disabled)")
    field?.focus()
    if (!content.contains(document.activeElement)) content.focus()
  }

  const footer = (
    <div className={cn("flex gap-2", phone ? (onSubmit ? "flex-col" : "flex-wrap *:grow") : "items-center")}>
      {secondaryActions && <div className={cn("flex gap-2", phone && "flex-wrap *:h-11 *:flex-1")}>{secondaryActions}</div>}
      <div className={cn("flex gap-2", phone ? "*:h-11 *:flex-1" : "ml-auto")}>
        <Button type="button" variant="outline" disabled={pending} onClick={() => onOpenChange(false)}>
          {onSubmit ? t("actions.cancel") : t("actions.close")}
        </Button>
        {onSubmit && (
          <Button type="submit" form={formId} pending={pending} disabled={submitDisabled}>
            {pending && pendingLabel ? pendingLabel : submitLabel}
          </Button>
        )}
      </div>
    </div>
  )
  const fields = <div className="space-y-5 pt-1">{children}</div>

  return (
    <ResponsiveDialog
      open={open}
      onOpenChange={onOpenChange}
      kind="form"
      dismissible={!pending}
      size={size}
      title={title}
      description={description}
      pinned={pinned}
      error={error}
      footer={footer}
      onOpenAutoFocus={handleOpenAutoFocus}
      onCloseAutoFocus={returnFocus.restore}
    >
      {onSubmit ? <form id={formId} onSubmit={handleSubmit}>{fields}</form> : fields}
    </ResponsiveDialog>
  )
}
