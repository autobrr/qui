/*
 * Copyright (c) 2026, s0up and the autobrr contributors.
 * SPDX-License-Identifier: GPL-2.0-or-later
 */

import { ContextMenuItem } from "@/components/ui/context-menu"
import { DropdownMenuItem } from "@/components/ui/dropdown-menu"
import type { ExternalProgram } from "@/types"
import type { ReactNode } from "react"

interface UserData {
  category: string
  tag: string
  "external-program": ExternalProgram
}

interface UserDataEntryProps<Kind extends keyof UserData> {
  kind: Kind
  value: UserData[Kind]
  onPick: (value: UserData[Kind]) => void
  type?: "context" | "dropdown"
  children: ReactNode
  disabled?: boolean
  className?: string
}

export function UserDataEntry<Kind extends keyof UserData>({ type, value, onPick, disabled, className, children }: UserDataEntryProps<Kind>) {
  const MenuItem = type === "dropdown" ? DropdownMenuItem : ContextMenuItem
  return (
    <MenuItem onClick={() => onPick(value)} disabled={disabled} className={className}>
      {children}
    </MenuItem>
  )
}
