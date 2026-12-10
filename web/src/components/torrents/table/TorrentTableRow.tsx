/*
 * Copyright (c) 2026, s0up and the autobrr contributors.
 * SPDX-License-Identifier: GPL-2.0-or-later
 */

import type { SpeedUnit } from "@/lib/speedUnits"
import { getBackendSortField } from "@/lib/torrent-table/backend-sort-field"
import { themeArea } from "@/lib/theme-areas"
import { withSortedField } from "@/lib/copy-groups"
import type { IncognitoView } from "@/lib/incognito"
import { getCopyGroupAccentClass, getRowBackgroundClass, type CopyProblem } from "@/lib/torrent-table/row-display"
import type { TrackerCustomizationLookup } from "@/lib/tracker-customizations"
import type { Torrent } from "@/types"
import { memo, useCallback, useRef } from "react"
import type { TableViewMode } from "../TorrentTableColumns"
import type { TorrentCellRenderer, TorrentRow } from "../tanstackTableFeatures"
import { BusyMark } from "./BusyMark"
import { CompactRow } from "./CompactRow"
import { CopyGroupPill, type CopyGroupPillSize } from "./CopyGroupPill"

export type { TorrentRowMenuProps } from "../TorrentContextMenu"

export interface PreparedTableColumn {
  id: string
  width: number
  flexGrow: number
  cellClassName: string
  renderCell: TorrentCellRenderer
}

export interface PreparedTableLayout {
  columns: PreparedTableColumn[]
  pillColId: string | undefined
  busyColId: string | undefined
  stretchedColumnId?: string
}

export interface CompactRowSharedProps {
  showCheckbox: boolean
  incognito: IncognitoView
  speedUnit: SpeedUnit
  supportsTrackerHealth: boolean
  trackerIcons?: Record<string, string>
  trackerCustomizationLookup: TrackerCustomizationLookup
  onCheckboxPointerDown: (event: React.PointerEvent<HTMLDivElement>) => void
  onCheckboxChange: (torrent: Torrent, rowId: string, checked: boolean) => void
}

export interface TorrentTableRowProps {
  row: TorrentRow
  virtualIndex: number
  virtualStart: number
  virtualSize: number
  isSelected: boolean
  isRowSelected: boolean
  isBusy?: boolean
  desktopViewMode: TableViewMode
  minTableWidth: number
  showRowGutter?: boolean
  canHover?: boolean
  preparedLayout: PreparedTableLayout
  compact: CompactRowSharedProps
  onRowClick: (event: React.MouseEvent, row: TorrentRow, isSelected: boolean, isRowSelected: boolean) => void
  onRowContextMenu: (row: TorrentRow, isRowSelected: boolean) => void
  onRowPointerDown: (event: React.PointerEvent, row: TorrentRow) => void
  copyGroupId?: string
  copyGroupOpen?: boolean
  copies?: number
  hiddenCopyProblem?: CopyProblem
  hiddenCopyTicks?: number
  sortedTorrent?: Torrent
  sortedColumnId?: string
  nestedCopy?: boolean
  onToggleCopyGroup: (id: string) => void
}

// eslint-disable-next-line react-refresh/only-export-components
export function torrentTableRowPropsAreEqual(
  prev: Readonly<TorrentTableRowProps>,
  next: Readonly<TorrentTableRowProps>
): boolean {
  if (prev.row.id !== next.row.id || prev.row.original !== next.row.original) {
    return false
  }

  for (const key in next) {
    if (key === "row") {
      continue
    }
    if (!Object.is(Reflect.get(prev, key), Reflect.get(next, key))) {
      return false
    }
  }

  return true
}

export const TorrentTableRow = memo(function TorrentTableRow({
  row,
  virtualIndex,
  virtualStart,
  virtualSize,
  isSelected,
  isRowSelected,
  isBusy = false,
  desktopViewMode,
  minTableWidth,
  showRowGutter,
  canHover = true,
  preparedLayout,
  compact,
  onRowClick,
  onRowContextMenu,
  onRowPointerDown,
  copyGroupId,
  copyGroupOpen = false,
  copies = 0,
  hiddenCopyProblem,
  hiddenCopyTicks = 0,
  sortedTorrent,
  sortedColumnId,
  nestedCopy = false,
  onToggleCopyGroup,
}: TorrentTableRowProps) {
  const torrent = row.original
  const rowId = row.id
  const mountedRowIdRef = useRef(rowId)
  const rowRef = useCallback((node: HTMLDivElement | null) => {
    if (!node) {
      return
    }
    if (mountedRowIdRef.current !== rowId) {
      mountedRowIdRef.current = rowId
      const active = document.activeElement
      if (active instanceof HTMLElement && active !== document.body && node.contains(active)) {
        active.blur()
      }
    }
  }, [rowId])
  const pill = (size: CopyGroupPillSize, shownTorrent: Torrent) => copyGroupId !== undefined && (
    <CopyGroupPill
      id={copyGroupId}
      open={copyGroupOpen}
      copies={copies}
      hiddenProblem={hiddenCopyProblem}
      hiddenTicks={hiddenCopyTicks}
      name={compact.incognito.torrentName(shownTorrent)}
      size={size}
      canHover={canHover}
      onToggle={onToggleCopyGroup}
    />
  )
  const groupAccent = (copyGroupOpen || nestedCopy) ? getCopyGroupAccentClass(copyGroupOpen) : ""

  if (desktopViewMode === "compact") {
    const displayTorrent = withSortedField(torrent, sortedTorrent, sortedColumnId && getBackendSortField(sortedColumnId))
    return (
      <CompactRow
        ref={rowRef}
        torrent={torrent}
        displayTorrent={displayTorrent}
        groupPill={pill("stacked", displayTorrent)}
        groupAccentClass={groupAccent || undefined}
        rowId={rowId}
        rowIndex={virtualIndex}
        isSelected={isSelected}
        isRowSelected={isRowSelected}
        isBusy={isBusy}
        showCheckbox={compact.showCheckbox}
        onClick={(e) => onRowClick(e, row, isSelected, isRowSelected)}
        onContextMenu={() => onRowContextMenu(row, isRowSelected)}
        onPointerDown={(e) => onRowPointerDown(e, row)}
        incognito={compact.incognito}
        speedUnit={compact.speedUnit}
        supportsTrackerHealth={compact.supportsTrackerHealth}
        trackerIcons={compact.trackerIcons}
        trackerCustomizationLookup={compact.trackerCustomizationLookup}
        onCheckboxPointerDown={compact.onCheckboxPointerDown}
        onCheckboxChange={compact.onCheckboxChange}
        style={{
          position: "absolute",
          top: 0,
          left: 0,
          width: "100%",
          height: `${virtualSize}px`,
          transform: `translateY(${virtualStart}px)`,
          contain: "layout style paint",
        }}
      />
    )
  }

  const isDense = desktopViewMode === "dense"
  const pillColId = copyGroupId === undefined ? undefined : preparedLayout.pillColId
  const busyColId = isBusy ? preparedLayout.busyColId : undefined
  const bgClass = getRowBackgroundClass(isRowSelected, isSelected, virtualIndex)
  const rowClassName = `flex cursor-pointer hover:bg-accent/40${bgClass ? ` ${bgClass}` : ""}${groupAccent ? ` ${groupAccent}` : ""}`
  const visibleColumns = preparedLayout.columns

  return (
    <div
      ref={rowRef}
      {...themeArea("torrent-row")}
      aria-rowindex={virtualIndex + 2}
      className={rowClassName}
      style={{
        position: "absolute",
        top: 0,
        left: 0,
        width: preparedLayout.stretchedColumnId ? "100%" : undefined,
        minWidth: `${minTableWidth}px`,
        height: `${virtualSize}px`,
        transform: `translateY(${virtualStart}px)`,
        contain: "layout style paint",
      }}
      aria-busy={isBusy || undefined}
      onClick={(e) => onRowClick(e, row, isSelected, isRowSelected)}
      onContextMenu={() => onRowContextMenu(row, isRowSelected)}
      onPointerDown={(e) => onRowPointerDown(e, row)}
    >
      {showRowGutter && (
        <div className="ss-row-gutter" aria-hidden="true">{virtualIndex + 1}</div>
      )}
      {visibleColumns.map(col => {
        const colId = col.id
        const cellTorrent = sortedTorrent && colId === sortedColumnId ? sortedTorrent : torrent
        return (
          <div
            key={colId}
            data-torrent-column-measure={colId}
            style={{
              width: col.width,
              flexGrow: col.flexGrow,
              flexShrink: 0,
            }}
            className={col.cellClassName}
          >
            {col.renderCell(cellTorrent, rowId, torrent)}
            {colId === busyColId && <BusyMark className="ml-1.5" />}
            {colId === pillColId && pill(isDense ? "dense" : "normal", sortedTorrent && sortedColumnId === "name" ? sortedTorrent : torrent)}
          </div>
        )
      })}
    </div>
  )
}, torrentTableRowPropsAreEqual)
