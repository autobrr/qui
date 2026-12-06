/*
 * Copyright (c) 2026, s0up and the autobrr contributors.
 * SPDX-License-Identifier: GPL-2.0-or-later
 */

import { Skeleton } from "@/components/ui/skeleton"
import { useLoadingWait } from "@/lib/loading-handoff"

export function ThemesPlaceholder() {
  return (
    <div {...useLoadingWait()} aria-busy="true" className="animate-appear space-y-4">
      <div className="flex items-center gap-4">
        <Skeleton className="aspect-[16/10] w-24 shrink-0 bg-muted sm:w-48" />
        <div className="w-full max-w-64 space-y-2">
          <Skeleton className="h-3 w-1/4 rounded bg-muted" />
          <Skeleton className="h-5 w-1/2 rounded bg-muted" />
          <Skeleton className="h-3 w-full rounded bg-muted" />
        </div>
      </div>
      <div className="grid grid-cols-3 gap-2 border-t pt-4 sm:grid-cols-5 sm:gap-3">
        {Array.from({ length: 10 }, (_, tile) => (
          <Skeleton key={tile} className="aspect-[16/12] rounded-lg bg-muted max-sm:[&:nth-child(n+7)]:hidden" />
        ))}
      </div>
    </div>
  )
}
