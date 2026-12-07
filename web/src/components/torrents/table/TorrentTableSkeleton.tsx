/*
 * Copyright (c) 2026, s0up and the autobrr contributors.
 * SPDX-License-Identifier: GPL-2.0-or-later
 */

import { Skeleton } from "@/components/ui/skeleton"
import type { ViewMode } from "@/hooks/usePersistedCompactViewState"
import { useLoadingWait } from "@/lib/loading-handoff"
import { viewModeRowHeight } from "@/lib/torrent-table/row-height"
import { memo } from "react"

const ROWS = 14
const ICON_COLUMNS = new Set(["select", "status_icon", "tracker_icon"])
const FILLS = [0.75, 0.5, 0.66, 0.83, 0.4] as const
const ICON_SIZE = 14

export interface SkeletonColumn {
  id: string
  size: number
}

interface TorrentTableSkeletonProps {
  columns: SkeletonColumn[]
  viewMode: ViewMode
  minWidth: number
  stretchedColumnId?: string
}

const fill = (index: number) => FILLS[index % FILLS.length]

function barBox(column: SkeletonColumn, padding: number, seed: number) {
  const icon = ICON_COLUMNS.has(column.id)
  const width = icon ? Math.min(ICON_SIZE, column.size) : Math.max(0, column.size - padding * 2) * fill(seed)
  const marginLeft = icon ? (column.size - width) / 2 : Math.min(padding, column.size)
  return { width, marginLeft, marginRight: Math.max(0, column.size - marginLeft - width) }
}

function sameSkeleton(prev: TorrentTableSkeletonProps, next: TorrentTableSkeletonProps): boolean {
  return prev.viewMode === next.viewMode
    && prev.minWidth === next.minWidth
    && prev.stretchedColumnId === next.stretchedColumnId
    && prev.columns.length === next.columns.length
    && prev.columns.every((column, index) => column.id === next.columns[index].id && column.size === next.columns[index].size)
}

export const TorrentTableSkeleton = memo(function TorrentTableSkeleton({ columns, viewMode, minWidth, stretchedColumnId }: TorrentTableSkeletonProps) {
  const height = viewModeRowHeight(viewMode)
  const padding = viewMode === "dense" ? 8 : 12
  const loadingWait = useLoadingWait()

  return (
    <div ref={loadingWait.ref} aria-hidden="true" style={{ minWidth: viewMode === "compact" ? undefined : `${minWidth}px` }}>
      {Array.from({ length: ROWS }, (_, row) => (
        <div key={row} className="border-b border-border/40" style={{ height: `${height}px` }}>
          {viewMode === "compact" ? (
            <div className="flex h-full min-w-0 animate-skeleton flex-col justify-center gap-2 px-3" style={loadingWait.style}>
              <Skeleton still className="h-3.5" style={{ width: `${fill(row) * 100}%` }} />
              <Skeleton still className="h-2.5" style={{ width: `${fill(row + 2) * 100}%` }} />
              <Skeleton still className="h-2.5" style={{ width: `${fill(row + 3) * 100}%` }} />
            </div>
          ) : (
            <div className="flex h-full animate-skeleton items-center" style={loadingWait.style}>
              {columns.map((column, index) => {
                if (column.id === stretchedColumnId) {
                  return (
                    <div key={column.id} className="shrink-0 grow" style={{ flexBasis: column.size, paddingInline: padding }}>
                      <Skeleton still className="h-3" style={{ width: `${fill(row + index) * 100}%` }} />
                    </div>
                  )
                }
                return ICON_COLUMNS.has(column.id)
                  ? <Skeleton still key={column.id} className="h-3.5 shrink-0" style={barBox(column, padding, row + index)} />
                  : <Skeleton still key={column.id} className="h-3 shrink-0" style={barBox(column, padding, row + index)} />
              })}
            </div>
          )}
        </div>
      ))}
    </div>
  )
}, sameSkeleton)
