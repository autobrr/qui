/*
 * Copyright (c) 2026, s0up and the autobrr contributors.
 * SPDX-License-Identifier: GPL-2.0-or-later
 */

import { Skeleton } from "@/components/ui/skeleton"
import { useLoadingAge } from "@/lib/loading-handoff"
import { cn } from "@/lib/utils"

export type PlaceholderShape = "list" | "form" | "facts"

const LABEL_WIDTHS = ["w-24", "w-32", "w-20", "w-28", "w-36"] as const
const VALUE_WIDTHS = ["w-40", "w-28", "w-52", "w-36", "w-44"] as const

const pick = (widths: readonly string[], index: number) => widths[index % widths.length]

export function LinePlaceholder({ index, className }: { index?: number; className?: string }) {
  return <Skeleton className={cn("inline-block max-w-full align-middle", index !== undefined && pick(LABEL_WIDTHS, index), className)} />
}

export function TextPlaceholder({ chunks, className }: { chunks: number; className?: string }) {
  return (
    <span aria-hidden="true" className={cn("block", className)}>
      <Skeleton className="inline box-decoration-clone text-xs">
        {Array.from({ length: chunks }, (_, chunk) => <span key={chunk} className="inline-block w-16" />)}
      </Skeleton>
    </span>
  )
}

export function EmptyTilePlaceholder({ chunks }: { chunks: number }) {
  return (
    <div aria-busy="true" className="rounded-lg border border-dashed px-3 py-2.5">
      <div className="flex h-5 items-center"><Skeleton className="h-3.5 w-28" /></div>
      <TextPlaceholder chunks={chunks} className="text-xs" />
    </div>
  )
}

export function ListPlaceholder({ rows = 3, className }: { rows?: number; className?: string }) {
  return (
    <div aria-busy="true" className={cn("animate-appear space-y-1.5", className)} style={useLoadingAge()}>
      {Array.from({ length: rows }, (_, row) => (
        <div key={row} className="flex h-14 items-center gap-3 rounded-lg border border-transparent bg-muted/30 px-4">
          <Skeleton className="h-5 w-9 rounded-full" />
          <div className="min-w-0 flex-1 space-y-1.5">
            <Skeleton className={cn("h-3.5", pick(VALUE_WIDTHS, row))} />
            <Skeleton className={cn("h-2.5", pick(LABEL_WIDTHS, row))} />
          </div>
          <Skeleton className="size-7 shrink-0" />
        </div>
      ))}
    </div>
  )
}

export function FormPlaceholder({ fields = 3, className }: { fields?: number; className?: string }) {
  return (
    <div aria-busy="true" className={cn("space-y-6", className)}>
      {Array.from({ length: fields }, (_, field) => (
        <div key={field} className="space-y-2">
          <Skeleton className={cn("h-3.5", pick(LABEL_WIDTHS, field))} />
          <Skeleton className="h-9 w-full" />
        </div>
      ))}
    </div>
  )
}

export function FactsPlaceholder({ rows = 4, className }: { rows?: number; className?: string }) {
  return (
    <div aria-busy="true" className={cn("space-y-3", className)}>
      {Array.from({ length: rows }, (_, row) => (
        <div key={row} className="flex items-center justify-between gap-6">
          <Skeleton className={cn("h-3.5", pick(LABEL_WIDTHS, row))} />
          <Skeleton className={cn("h-3.5", pick(VALUE_WIDTHS, row))} />
        </div>
      ))}
    </div>
  )
}

export function TablePlaceholder({ rows = 5, columns = 4, className }: { rows?: number; columns?: number; className?: string }) {
  return (
    <div aria-busy="true" className={cn("animate-appear divide-y", className)} style={useLoadingAge()}>
      {Array.from({ length: rows }, (_, row) => (
        <div key={row} className="flex h-11 items-center gap-4 overflow-hidden px-4">
          {Array.from({ length: columns }, (_, column) => (
            <Skeleton key={column} className={cn("h-3.5", column === 0 ? "min-w-0 flex-1" : cn("shrink-0 max-sm:hidden", pick(LABEL_WIDTHS, row + column)))} />
          ))}
        </div>
      ))}
    </div>
  )
}

export function ChartPlaceholder({ className }: { className?: string }) {
  return (
    <div aria-busy="true" className={cn("flex h-48 items-end gap-2", className)}>
      {["h-1/3", "h-1/2", "h-2/5", "h-3/4", "h-3/5", "h-5/6", "h-1/2", "h-2/3", "h-2/5", "h-3/5", "h-1/3", "h-1/2"].map((height, bar) => (
        <Skeleton key={bar} className={cn("min-w-0 flex-1 rounded-sm", height)} />
      ))}
    </div>
  )
}

export function Placeholder({ shape, className }: { shape: PlaceholderShape; className?: string }) {
  if (shape === "form") return <FormPlaceholder className={className} />
  if (shape === "facts") return <FactsPlaceholder className={className} />
  return <ListPlaceholder className={className} />
}
