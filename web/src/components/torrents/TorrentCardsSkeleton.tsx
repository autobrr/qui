/*
 * Copyright (c) 2026, s0up and the autobrr contributors.
 * SPDX-License-Identifier: GPL-2.0-or-later
 */

import { Skeleton } from "@/components/ui/skeleton"
import type { ViewMode } from "@/hooks/usePersistedCompactViewState"
import { cn } from "@/lib/utils"

const CARDS = 8
const FILLS = ["75%", "50%", "66%", "83%"] as const

const fill = (index: number) => ({ width: FILLS[index % FILLS.length] })

export function TorrentCardsSkeleton({ viewMode }: { viewMode: ViewMode }) {
  const ultraCompact = viewMode === "ultra-compact"

  return (
    <div aria-hidden="true" className={cn("flex flex-col", ultraCompact ? "gap-1" : "gap-2")}>
      {Array.from({ length: CARDS }, (_, card) => (
        <div
          key={card}
          className={cn(
            "rounded-lg border bg-card",
            ultraCompact ? "flex h-7 items-center px-3" : viewMode === "compact" ? "h-[82px] space-y-2.5 p-2" : "h-[172px] space-y-4 p-4"
          )}
        >
          {ultraCompact ? <Skeleton className="h-3" style={fill(card)} /> : <Skeleton className="h-3.5" style={fill(card)} />}
          {!ultraCompact && (
            <>
              <Skeleton className="h-2.5" style={fill(card + 1)} />
              <Skeleton className="h-2.5" style={fill(card + 2)} />
            </>
          )}
          {viewMode === "normal" && (
            <>
              <Skeleton className="h-1.5 w-full" />
              <Skeleton className="h-2.5" style={fill(card + 3)} />
            </>
          )}
        </div>
      ))}
    </div>
  )
}
