/*
 * Copyright (c) 2026, s0up and the autobrr contributors.
 * SPDX-License-Identifier: GPL-2.0-or-later
 */

import { cn } from "@/lib/utils"
import { Loader2 } from "lucide-react"

export function BusyMark({ className }: { className?: string }) {
  return (
    <span data-busy-mark className={cn("inline-flex shrink-0 animate-appear", className)}>
      <Loader2 aria-hidden="true" className="size-3.5 animate-spin text-muted-foreground" />
    </span>
  )
}
