/*
 * Copyright (c) 2026, s0up and the autobrr contributors.
 * SPDX-License-Identifier: GPL-2.0-or-later
 */

import { Skeleton } from "@/components/ui/skeleton"

const WIDTHS = ["70%", "55%", "62%"] as const

export function SidebarListPlaceholder({ label }: { label: string }) {
  return (
    <div role="status" aria-label={label} className="space-y-2.5 px-2 py-2">
      {WIDTHS.map(width => (
        <div key={width} className="flex items-center gap-2">
          <Skeleton className="size-4 shrink-0" />
          <Skeleton className="h-3" style={{ width }} />
          <Skeleton className="ml-auto h-3 w-6" />
        </div>
      ))}
    </div>
  )
}
