/*
 * Copyright (c) 2025-2026, s0up and the autobrr contributors.
 * SPDX-License-Identifier: GPL-2.0-or-later
 */

import type { ColumnDnd } from "@/hooks/torrent-table/useColumnDnd"
import type { ViewMode } from "@/hooks/usePersistedCompactViewState"
import type { ColumnFilter } from "@/lib/column-filter-utils"
import { closestCenter, DndContext } from "@dnd-kit/core"
import { restrictToHorizontalAxis } from "@dnd-kit/modifiers"
import { horizontalListSortingStrategy, SortableContext } from "@dnd-kit/sortable"
import { memo, useCallback, type Dispatch, type SetStateAction } from "react"
import { DraggableTableHeader } from "../DraggableTableHeader"
import type { TorrentTable } from "../tanstackTableFeatures"

export interface TableColumnHeaderProps {
  table: TorrentTable
  sensors: ColumnDnd["sensors"]
  onDragEnd: ColumnDnd["onDragEnd"]
  columnFilters: ColumnFilter[]
  setColumnFilters: Dispatch<SetStateAction<ColumnFilter[]>>
  minTableWidth: number
  viewMode: ViewMode
  showRowGutter?: boolean
  stretchedColumnId?: string
  isResizingColumn?: string | false
}

function areTableColumnHeaderPropsEqual(prev: TableColumnHeaderProps, next: TableColumnHeaderProps): boolean {
  if (
    prev.sensors !== next.sensors ||
    prev.onDragEnd !== next.onDragEnd ||
    prev.columnFilters !== next.columnFilters ||
    prev.setColumnFilters !== next.setColumnFilters ||
    prev.minTableWidth !== next.minTableWidth ||
    prev.viewMode !== next.viewMode ||
    prev.showRowGutter !== next.showRowGutter ||
    prev.stretchedColumnId !== next.stretchedColumnId ||
    prev.isResizingColumn !== next.isResizingColumn
  ) {
    return false
  }
  if (prev.table === next.table) {
    return true
  }
  const prevState = prev.table.options?.state
  const nextState = next.table.options?.state
  if (!prev.table.options || !next.table.options || !prevState || !nextState) {
    return false
  }
  return (
    prev.table.options.columns === next.table.options.columns &&
    prevState.sorting === nextState.sorting &&
    prevState.columnVisibility === nextState.columnVisibility &&
    prevState.columnOrder === nextState.columnOrder &&
    prevState.columnSizing === nextState.columnSizing
  )
}

export const TableColumnHeader = memo(function TableColumnHeader({
  table,
  sensors,
  onDragEnd,
  columnFilters,
  setColumnFilters,
  minTableWidth,
  viewMode,
  showRowGutter,
  stretchedColumnId,
}: TableColumnHeaderProps) {
  const handleFilterChange = useCallback((columnId: string, filter: ColumnFilter | null) => {
    if (filter === null) {
      setColumnFilters(columnFilters.filter(f => f.columnId !== columnId))
    } else {
      const existing = columnFilters.findIndex(f => f.columnId === columnId)
      if (existing >= 0) {
        const newFilters = [...columnFilters]
        newFilters[existing] = filter
        setColumnFilters(newFilters)
      } else {
        setColumnFilters([...columnFilters, filter])
      }
    }
  }, [columnFilters, setColumnFilters])

  if (viewMode === "compact") {
    return null
  }

  return (
    <div className="sticky top-0 bg-background border-b" style={{ zIndex: 50 }}>
      <DndContext
        sensors={sensors}
        collisionDetection={closestCenter}
        onDragEnd={onDragEnd}
        modifiers={[restrictToHorizontalAxis]}
      >
        {table.getHeaderGroups().map(headerGroup => {
          const headers = headerGroup.headers
          const headerIds = headers.map(h => h.column.id)

          return (
            <SortableContext
              key={headerGroup.id}
              items={headerIds}
              strategy={horizontalListSortingStrategy}
            >
              <div className="flex" style={{ minWidth: `${minTableWidth}px` }}>
                {showRowGutter && <div className="ss-corner" aria-hidden="true" />}
                {headers.map(header => (
                  <DraggableTableHeader
                    key={header.id}
                    header={header}
                    columnFilters={columnFilters}
                    viewMode={viewMode}
                    stretched={header.column.id === stretchedColumnId}
                    onFilterChange={handleFilterChange}
                  />
                ))}
              </div>
            </SortableContext>
          )
        })}
      </DndContext>
    </div>
  )
}, areTableColumnHeaderPropsEqual)
