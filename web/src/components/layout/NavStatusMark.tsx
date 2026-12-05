/*
 * Copyright (c) 2026, s0up and the autobrr contributors.
 * SPDX-License-Identifier: GPL-2.0-or-later
 */

import { cn, formatCount } from "@/lib/utils"
import { Loader2 } from "lucide-react"
import type { NavStatus } from "./nav-status"

export function NavStatusMark({ status, className }: { status: NavStatus; className?: string }) {
  if (status.kind === "count") {
    return (
      <span className={cn("ml-auto min-w-5 rounded-full bg-primary px-1.5 text-center text-xs text-primary-foreground tabular-nums", className)}>
        <span aria-hidden="true">{formatCount(status.count)}</span>
        <span className="sr-only">{status.label}</span>
      </span>
    )
  }

  if (status.kind === "problem") {
    return (
      <span className={cn("ml-auto flex items-center", className)}>
        <span aria-hidden="true" className="size-2 rounded-full bg-destructive" />
        <span className="sr-only">{status.label}</span>
      </span>
    )
  }

  return (
    <span className={cn("ml-auto flex items-center", className)}>
      <Loader2 aria-hidden="true" className="size-3 animate-spin" />
      <span className="sr-only">{status.label}</span>
    </span>
  )
}
