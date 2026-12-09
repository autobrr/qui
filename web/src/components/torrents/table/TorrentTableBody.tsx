/*
 * Copyright (c) 2026, s0up and the autobrr contributors.
 * SPDX-License-Identifier: GPL-2.0-or-later
 */

import { prefetchTorrentContextMenu } from "@/hooks/torrent-table/prefetchContextMenu"
import { useRevealRow } from "@/hooks/torrent-table/useRevealRow"
import { useTorrentTableArrowNavigation } from "@/hooks/torrent-table/useTorrentTableArrowNavigation"
import { useTorrentTableVirtualization } from "@/hooks/torrent-table/useTorrentTableVirtualization"
import type { CopyGroupRow } from "@/hooks/useCopyGroupRows"
import { useMediaQuery } from "@/hooks/useMediaQuery"
import type { ViewMode } from "@/hooks/usePersistedCompactViewState"
import { torrentEditKey } from "@/lib/pending-torrent-edits"
import { getTorrentTargetInstanceId } from "@/lib/torrent-action-targets"
import type { ExtendRangeInput, SelectionRangeRun } from "@/lib/torrent-selection"
import { assignRowSlots, createRowSlotPool, resetRowSlotPool } from "@/lib/torrent-table/row-slot-pool"
import { cn } from "@/lib/utils"
import type { Torrent } from "@/types"
import { memo, useCallback, useRef, useState, type ReactNode, type RefObject } from "react"
import { TorrentContextMenu, type TorrentRowMenuProps } from "../TorrentContextMenu"
import type { TableViewMode } from "../TorrentTableColumns"
import type { TorrentRow } from "../tanstackTableFeatures"
import { TorrentTableRow, type CompactRowSharedProps, type PreparedTableLayout } from "./TorrentTableRow"

export interface TorrentTableBodyProps {
  parentRef: RefObject<HTMLDivElement | null>
  rows: TorrentRow[]
  sortedTorrentsLength: number
  totalCount: number
  loadedRows: number
  hasMoreRows: boolean
  reportNearEnd: () => void
  hasLoadedAll: boolean
  isLoading: boolean
  isLoadingMore: boolean
  showsPreviousScope: boolean
  listKey: string
  instanceId: number
  isReadOnly: boolean
  desktopViewMode: ViewMode
  tableViewMode: TableViewMode
  minTableWidth: number
  showRowGutter: boolean
  preparedLayout: PreparedTableLayout
  selectedTorrent?: Torrent | null
  isAllSelected: boolean
  selectedKeys: ReadonlySet<string>
  rangeRun: SelectionRangeRun | null
  lastSelectedIndexRef: RefObject<number | null>
  hasSelection: boolean
  isTorrentSelected: (torrent: Torrent) => boolean
  getSelectionIdentity: (torrent: Torrent) => string
  selectOnly: (torrent: Torrent, index: number) => void
  extendRange: (input: ExtendRangeInput, index: number) => void
  clearSelection: () => void
  onTorrentSelect?: (torrent: Torrent | null) => void
  revealTorrent?: Torrent | null
  onRevealDone?: () => void
  busyKeys: ReadonlySet<string>
  describeCopyGroupRow: (torrent: Torrent) => CopyGroupRow<Torrent>
  sortedColumnId: string
  toggleGroup: (id: string) => void
  menu: TorrentRowMenuProps
  compact: CompactRowSharedProps
  onRowClick: (e: React.MouseEvent, row: TorrentRow, isSelected: boolean, isRowSelected: boolean) => void
  onRowContextMenu: (row: TorrentRow, isRowSelected: boolean) => void
  onRowPointerDown: (e: React.PointerEvent, torrent: Torrent) => void
  onScrolledPastThreshold: (passed: boolean) => void
}

interface ContextMenuState {
  open: boolean
  rowId: string | null
  identity: string | null
  torrent: Torrent | null
  isRowSelected: boolean
}

const CLOSED_MENU: ContextMenuState = {
  open: false,
  rowId: null,
  identity: null,
  torrent: null,
  isRowSelected: false,
}

const ROW_LAYER_FILL = "color-mix(in srgb, var(--background) 1%, transparent)"

interface RowWindowProps {
  top: number
  bottom: number
  listTop: number
  listHeight: number
  children: ReactNode
}

function RowWindow({ top, bottom, listTop, listHeight, children }: RowWindowProps) {
  const boxTop = Math.max(0, top - listTop)
  const height = bottom - boxTop
  return (
    <>
      <div style={{ height: `${boxTop}px` }} />
      <div
        style={{
          position: "sticky",
          height: `${height}px`,
          insetBlock: `min(0px, calc(100% - ${height}px))`,
        }}
      >
        <div
          style={{
            position: "absolute",
            top: 0,
            left: 0,
            right: 0,
            height: `${listHeight}px`,
            transform: `translateY(${-boxTop}px)`,
            willChange: "transform",
            backgroundColor: ROW_LAYER_FILL,
          }}
        >
          {children}
        </div>
      </div>
    </>
  )
}

export const TorrentTableBody = memo(function TorrentTableBody({
  parentRef,
  rows,
  sortedTorrentsLength,
  totalCount,
  loadedRows,
  hasMoreRows,
  reportNearEnd,
  hasLoadedAll,
  isLoading,
  isLoadingMore,
  showsPreviousScope,
  listKey,
  instanceId,
  isReadOnly,
  desktopViewMode,
  tableViewMode,
  minTableWidth,
  showRowGutter,
  preparedLayout,
  selectedTorrent,
  isAllSelected,
  selectedKeys,
  rangeRun,
  lastSelectedIndexRef,
  hasSelection,
  isTorrentSelected,
  getSelectionIdentity,
  selectOnly,
  extendRange,
  clearSelection,
  onTorrentSelect,
  revealTorrent,
  onRevealDone,
  busyKeys,
  describeCopyGroupRow,
  sortedColumnId,
  toggleGroup,
  menu,
  compact,
  onRowClick,
  onRowContextMenu,
  onRowPointerDown,
  onScrolledPastThreshold,
}: TorrentTableBodyProps) {
  const canHover = useMediaQuery("(hover: hover)")
  const [listTop, setListTop] = useState(0)
  const measureListTop = useCallback((list: HTMLDivElement | null) => {
    const content = list?.offsetParent
    if (list && content) {
      setListTop(Math.ceil(list.getBoundingClientRect().top - content.getBoundingClientRect().top))
    }
  }, [])

  const {
    virtualizer,
    virtualRows,
    reachTop,
    reachBottom,
    safeLoadedRows,
  } = useTorrentTableVirtualization({
    scrollElementRef: parentRef,
    rows,
    desktopViewMode,
    sortedTorrentsLength,
    loadedRows,
    hasMoreRows,
    reportNearEnd,
    hasLoadedAll,
    isLoadingMore,
    listKey,
    onScrolledPastThreshold,
  })

  useRevealRow({
    target: revealTorrent,
    rows,
    totalCount,
    safeLoadedRows,
    isLoading,
    loadMore: reportNearEnd,
    virtualizer,
    getSelectionIdentity,
    onDone: onRevealDone,
  })

  useTorrentTableArrowNavigation({
    rows,
    virtualizer,
    safeLoadedRows,
    loadMore: reportNearEnd,
    isReadOnly: isReadOnly || showsPreviousScope,
    isAllSelected,
    selectedTorrent,
    selectedKeys,
    rangeRun,
    lastSelectedIndexRef,
    getSelectionIdentity,
    selectOnly,
    extendRange,
    onTorrentSelect,
  })

  const slotPoolRef = useRef(createRowSlotPool())
  const prevPoolKeyRef = useRef(`${listKey}|${tableViewMode}`)
  const poolKey = `${listKey}|${tableViewMode}`
  if (prevPoolKeyRef.current !== poolKey) {
    prevPoolKeyRef.current = poolKey
    resetRowSlotPool(slotPoolRef.current)
  }

  const virtualIndices = virtualRows.map(item => item.index)
  const slotAssignments = assignRowSlots(slotPoolRef.current, virtualIndices)

  const contextTargetRef = useRef<{ rowId: string; identity: string; torrent: Torrent; isRowSelected: boolean } | null>(null)
  const longPressTargetRef = useRef<{ rowId: string; identity: string; listKey: string } | null>(null)
  const [contextMenu, setContextMenu] = useState<ContextMenuState>(CLOSED_MENU)

  const liveContextLookup = {
    rows,
    listKey,
    isTorrentSelected,
    getSelectionIdentity,
    onRowContextMenu,
  }
  const liveContextLookupRef = useRef(liveContextLookup)
  liveContextLookupRef.current = liveContextLookup

  const handleRowContextMenu = useCallback((row: TorrentRow, isRowSelected: boolean) => {
    longPressTargetRef.current = null
    contextTargetRef.current = {
      rowId: row.id,
      identity: getSelectionIdentity(row.original),
      torrent: row.original,
      isRowSelected,
    }
    onRowContextMenu(row, isRowSelected)
  }, [getSelectionIdentity, onRowContextMenu])

  const handleRowPointerDown = useCallback((event: React.PointerEvent, row: TorrentRow) => {
    if (event.pointerType !== "mouse") {
      longPressTargetRef.current = event.defaultPrevented
        ? null
        : {
          rowId: row.id,
          identity: getSelectionIdentity(row.original),
          listKey: liveContextLookupRef.current.listKey,
        }
    }
    onRowPointerDown(event, row.original)
  }, [getSelectionIdentity, onRowPointerDown])

  const clearLongPressTarget = useCallback((event: React.PointerEvent) => {
    if (event.pointerType !== "mouse") {
      longPressTargetRef.current = null
    }
  }, [])

  const handleContextMenuOpenChange = useCallback((nextOpen: boolean) => {
    if (nextOpen) {
      let target = contextTargetRef.current
      contextTargetRef.current = null

      if (!target) {
        const longPress = longPressTargetRef.current
        longPressTargetRef.current = null
        if (!longPress) {
          return
        }
        const latest = liveContextLookupRef.current
        if (longPress.listKey !== latest.listKey) {
          return
        }
        const liveRow = latest.rows.find(row => row.id === longPress.rowId)
          ?? latest.rows.find(row => latest.getSelectionIdentity(row.original) === longPress.identity)
        if (!liveRow) {
          return
        }
        const isRowSelected = latest.isTorrentSelected(liveRow.original)
        latest.onRowContextMenu(liveRow, isRowSelected)
        target = {
          rowId: liveRow.id,
          identity: latest.getSelectionIdentity(liveRow.original),
          torrent: liveRow.original,
          isRowSelected,
        }
      } else {
        longPressTargetRef.current = null
      }

      prefetchTorrentContextMenu(
        menu.instanceId,
        menu.readOnly ?? false,
        target.torrent,
        target.isRowSelected,
        menu.actionTarget
      )
      setContextMenu({
        open: true,
        rowId: target.rowId,
        identity: target.identity,
        torrent: target.torrent,
        isRowSelected: target.isRowSelected,
      })
      return
    }
    contextTargetRef.current = null
    setContextMenu(prev => (prev.open ? { ...prev, open: false } : prev))
  }, [menu.actionTarget, menu.instanceId, menu.readOnly])

  const selectedInstanceID = selectedTorrent ? getTorrentTargetInstanceId(selectedTorrent, instanceId) : instanceId
  const liveMenuRow = contextMenu.open && contextMenu.rowId !== null
    ? rows.find(row => row.id === contextMenu.rowId)
      ?? (contextMenu.identity !== null
        ? rows.find(row => getSelectionIdentity(row.original) === contextMenu.identity)
        : undefined)
    : undefined
  const activeMenuTorrent = liveMenuRow?.original ?? contextMenu.torrent
  const activeMenuSelected = activeMenuTorrent ? isTorrentSelected(activeMenuTorrent) || contextMenu.isRowSelected : false

  return (
    <TorrentContextMenu
      {...menu}
      torrent={activeMenuTorrent}
      isSelected={activeMenuSelected}
      open={contextMenu.open}
      onOpenChange={handleContextMenuOpenChange}
    >
      <div
        key={desktopViewMode}
        ref={measureListTop}
        className={cn(showsPreviousScope && "pointer-events-none opacity-60 transition-opacity")}
        onContextMenu={(e) => {
          longPressTargetRef.current = null
          if (!(e.target instanceof Element) || !e.target.closest("[data-qui-area=\"torrent-row\"]")) {
            contextTargetRef.current = null
          }
        }}
        onPointerDown={(e) => {
          if (e.pointerType !== "mouse" && (!(e.target instanceof Element) || !e.target.closest("[data-qui-area=\"torrent-row\"]"))) {
            longPressTargetRef.current = null
          }
        }}
        onPointerMove={clearLongPressTarget}
        onPointerCancel={clearLongPressTarget}
        onPointerUp={clearLongPressTarget}
        onClick={(e) => {
          if (e.target instanceof Element && e.target.closest("[data-qui-area=\"torrent-row\"]")) {
            return
          }

          if (!hasSelection) {
            return
          }

          clearSelection()
          onTorrentSelect?.(null)
        }}
        style={{
          height: `${virtualizer.getTotalSize()}px`,
          width: "100%",
          position: "relative",
        }}
      >
        <RowWindow top={reachTop} bottom={reachBottom} listTop={listTop} listHeight={virtualizer.getTotalSize()}>
          {slotAssignments.map(({ slot, virtualPos }) => {
            const virtualRow = virtualRows[virtualPos]
            if (!virtualRow) return null
            const row = rows[virtualRow.index]
            if (!row || !row.original) return null
            const torrent = row.original
            const rowInstanceID = getTorrentTargetInstanceId(torrent, instanceId)
            const isSelected = selectedTorrent?.hash === torrent.hash && selectedInstanceID === rowInstanceID
            const isRowSelected = isTorrentSelected(torrent)
            const copyGroup = describeCopyGroupRow(torrent)

            return (
              <TorrentTableRow
                key={`slot-${slot}`}
                row={row}
                virtualIndex={virtualRow.index}
                virtualStart={virtualRow.start}
                virtualSize={virtualRow.size}
                isSelected={isSelected}
                isRowSelected={isRowSelected}
                isBusy={busyKeys.size > 0 && busyKeys.has(torrentEditKey(rowInstanceID, torrent.hash))}
                desktopViewMode={tableViewMode}
                minTableWidth={minTableWidth}
                showRowGutter={showRowGutter}
                canHover={canHover}
                preparedLayout={preparedLayout}
                compact={compact}
                onRowClick={onRowClick}
                onRowContextMenu={handleRowContextMenu}
                onRowPointerDown={handleRowPointerDown}
                copyGroupId={copyGroup.groupId}
                copyGroupOpen={copyGroup.open}
                copies={copyGroup.copies}
                hiddenCopyProblem={copyGroup.hiddenProblem}
                hiddenCopyTicks={copyGroup.hiddenTicks}
                sortedTorrent={copyGroup.sortedTorrent}
                sortedColumnId={copyGroup.sortedTorrent ? sortedColumnId : undefined}
                nestedCopy={copyGroup.nestedCopy}
                onToggleCopyGroup={toggleGroup}
              />
            )
          })}
        </RowWindow>
      </div>
    </TorrentContextMenu>
  )
})
