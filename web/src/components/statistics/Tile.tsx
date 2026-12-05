/*
 * Copyright (c) 2025-2026, s0up and the autobrr contributors.
 * SPDX-License-Identifier: GPL-2.0-or-later
 */

import { Card, CardContent } from "@/components/ui/card"
import { Skeleton } from "@/components/ui/skeleton"
import { cn } from "@/lib/utils"
import type { ReactNode } from "react"

export const TILE_GRID = "grid grid-cols-2 max-sm:rounded-xl max-sm:border max-sm:bg-card max-sm:shadow-sm sm:grid-cols-6 sm:gap-4 xl:grid-cols-5 sideways:grid-cols-5 sideways:gap-2 max-sm:sideways:gap-0"

interface TileProps {
  label: ReactNode
  value?: string
  hint?: ReactNode
  wide?: boolean
  loading?: boolean
}

export function Tile({ label, value, hint, wide = false, loading = false }: TileProps) {
  return (
    <Card className={cn(
      "gap-2 py-4 max-sm:gap-0 max-sm:rounded-none max-sm:border-x-0 max-sm:border-b-0 max-sm:bg-transparent max-sm:py-3 max-sm:shadow-none max-sm:nth-[-n+2]:border-t-0 max-sm:even:border-l max-sm:last:col-span-2 xl:col-span-1 sideways:col-span-1 sideways:last:col-span-1 sideways:gap-1 sideways:py-3 max-sm:sideways:border-t-0 max-sm:sideways:border-l max-sm:sideways:first:border-l-0",
      wide ? "sm:col-span-3" : "sm:col-span-2"
    )}>
      <CardContent className="px-4 max-sm:sideways:px-2">
        <div className="text-xs text-muted-foreground sm:text-sm sideways:text-xs">{label}</div>
        <div aria-busy={loading}>
          <div className="mt-0.5 whitespace-nowrap text-lg font-semibold tabular-nums sm:mt-1 sm:text-2xl sideways:mt-0.5 sideways:text-lg max-sm:sideways:text-base">
            {loading ? <><span className="sr-only">–</span><Skeleton className="my-1 h-5 w-24 sm:h-7" /></> : value ?? "–"}
          </div>
          <div className="text-xs text-muted-foreground empty:hidden sm:mt-1 sm:min-h-4 sm:empty:block">{hint}</div>
        </div>
      </CardContent>
    </Card>
  )
}
