/*
 * Copyright (c) 2026, s0up and the autobrr contributors.
 * SPDX-License-Identifier: GPL-2.0-or-later
 */

import type { ReactNode } from "react"

import { useIsPhone } from "@/hooks/useMediaQuery"
import { cn } from "@/lib/utils"

type DialogActionsProps = {
  note?: ReactNode
  secondary?: ReactNode
  children: ReactNode
}

export function DialogActions({ note, secondary, children }: DialogActionsProps) {
  const phone = useIsPhone()
  return (
    <div className="space-y-2">
      {note}
      <div className={cn("flex gap-2", phone ? "flex-col" : "items-center")}>
        {secondary && <div className={cn("flex gap-2", phone && "*:h-11 *:flex-1")}>{secondary}</div>}
        <div className={cn("flex gap-2", phone ? "*:h-11 *:flex-1" : "ml-auto")}>{children}</div>
      </div>
    </div>
  )
}
