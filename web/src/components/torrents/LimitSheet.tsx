/*
 * Copyright (c) 2025-2026, s0up and the autobrr contributors.
 * SPDX-License-Identifier: GPL-2.0-or-later
 */

import { BottomSheet } from "@/components/kit/ResponsiveDialog"
import { Button } from "@/components/ui/button"
import type { ReactNode } from "react"

interface LimitSheetProps {
  open: boolean
  onOpenChange: (open: boolean) => void
  title: string
  description: string
  headerAction?: ReactNode
  unresolvedMessage?: string
  cancelLabel: string
  confirmLabel: string
  confirmDisabled: boolean
  onConfirm: () => void
  children: ReactNode
}

export function LimitSheet({ open, onOpenChange, title, description, headerAction, unresolvedMessage, cancelLabel, confirmLabel, confirmDisabled, onConfirm, children }: LimitSheetProps) {
  return (
    <BottomSheet
      open={open}
      onOpenChange={onOpenChange}
      title={title}
      description={description}
      headerAction={headerAction}
      footer={
        <div className="space-y-2">
          {unresolvedMessage && <p className="text-xs text-warning">{unresolvedMessage}</p>}
          <div className="grid grid-cols-2 gap-2">
            <Button variant="outline" className="h-11" onClick={() => onOpenChange(false)}>{cancelLabel}</Button>
            <Button className="h-11" disabled={confirmDisabled} onClick={onConfirm}>{confirmLabel}</Button>
          </div>
        </div>
      }
    >
      <div className="divide-y">{children}</div>
    </BottomSheet>
  )
}
