/*
 * Copyright (c) 2025-2026, s0up and the autobrr contributors.
 * SPDX-License-Identifier: GPL-2.0-or-later
 */

import { useKeyboardNavigation } from "@/hooks/useKeyboardNavigation"
import type { ViewMode } from "@/hooks/usePersistedCompactViewState"
import { viewModeRowHeight } from "@/lib/torrent-table/row-height"
import {
  computeDirectionalRange,
  createScrollMotionState,
  recordScrollOffset,
  resetScrollMotionState
} from "@/lib/torrent-table/scroll-range"
import type { TorrentRow } from "@/components/torrents/tanstackTableFeatures"
import { useVirtualizer, type Range, type VirtualItem, type Virtualizer } from "@tanstack/react-virtual"
import { useCallback, useEffect, useMemo, useRef, useState, type RefObject } from "react"

const SCROLL_TOP_THRESHOLD = 300
const LOOKAHEAD_PX = 3200
const MIN_LOOKAHEAD_ROWS = 100

export interface UseTorrentTableVirtualizationParams {
  scrollElementRef?: RefObject<HTMLDivElement | null>
  rows: TorrentRow[]
  desktopViewMode: ViewMode
  sortedTorrentsLength: number
  loadedRows: number
  hasMoreRows: boolean
  reportNearEnd: () => void
  hasLoadedAll: boolean
  isLoadingMore: boolean
  listKey?: string
  onScrolledPastThreshold?: (passed: boolean) => void
}

export interface TorrentTableVirtualization {
  parentRef: RefObject<HTMLDivElement | null>
  virtualizer: Virtualizer<HTMLDivElement, Element>
  virtualRows: VirtualItem[]
  safeLoadedRows: number
  estimatedRowHeight: number
}

export function useTorrentTableVirtualization({
  scrollElementRef,
  rows,
  desktopViewMode,
  loadedRows,
  hasMoreRows,
  reportNearEnd,
  hasLoadedAll,
  isLoadingMore,
  listKey,
  onScrolledPastThreshold,
}: UseTorrentTableVirtualizationParams): TorrentTableVirtualization {
  const internalRef = useRef<HTMLDivElement>(null)
  const parentRef = scrollElementRef ?? internalRef

  const safeLoadedRows = Math.min(loadedRows, rows.length)
  const estimatedRowHeight = useMemo(() => viewModeRowHeight(desktopViewMode), [desktopViewMode])

  const rowHeightRef = useRef(estimatedRowHeight)
  rowHeightRef.current = estimatedRowHeight

  const motionRef = useRef(createScrollMotionState())
  const scrolledPastThresholdRef = useRef(false)
  const virtualizerRef = useRef<Virtualizer<HTMLDivElement, Element> | null>(null)
  const prevListKeyRef = useRef(listKey)
  const [restFillEpoch, setRestFillEpoch] = useState(0)

  const rangeExtractor = useCallback((range: Range) => {
    void restFillEpoch
    const v = virtualizerRef.current
    const offset = v?.scrollOffset ?? 0
    const isScrolling = v?.isScrolling ?? false
    const viewportHeight = v?.scrollRect?.height || parentRef.current?.clientHeight || 900
    recordScrollOffset(motionRef.current, offset, isScrolling, performance.now())
    return computeDirectionalRange({
      startIndex: range.startIndex,
      endIndex: range.endIndex,
      count: range.count,
      rowHeight: rowHeightRef.current,
      viewportHeight,
      motion: motionRef.current,
    })
  }, [parentRef, restFillEpoch])

  const lookaheadRows = Math.max(MIN_LOOKAHEAD_ROWS, Math.ceil(LOOKAHEAD_PX / estimatedRowHeight))

  const virtualizer = useVirtualizer({
    count: safeLoadedRows,
    getScrollElement: () => parentRef.current,
    estimateSize: () => estimatedRowHeight,
    overscan: 15,
    rangeExtractor,
    getItemKey: useCallback((index: number) => {
      const row = rows[index]
      if (!row) return `loading-${index}`
      return row.id
    }, [rows]),
    onChange: (instance) => {
      const offset = instance.scrollOffset ?? 0
      if (!instance.isScrolling) {
        const needsRestFill = motionRef.current.lastMode !== "rest"
        recordScrollOffset(motionRef.current, offset, false, performance.now())
        if (needsRestFill) {
          setRestFillEpoch(epoch => epoch + 1)
        }
      }

      if (onScrolledPastThreshold) {
        const passed = offset > SCROLL_TOP_THRESHOLD
        if (passed !== scrolledPastThresholdRef.current) {
          scrolledPastThresholdRef.current = passed
          onScrolledPastThreshold(passed)
        }
      }

      const vRows = instance.getVirtualItems()
      const lastItem = vRows.at(-1)
      const scrolledPastRows = offset > instance.getTotalSize()

      if (!scrolledPastRows && lastItem && lastItem.index >= safeLoadedRows - lookaheadRows && hasMoreRows) {
        reportNearEnd()
      }
    },
  })

  virtualizerRef.current = virtualizer

  useEffect(() => {
    if (prevListKeyRef.current === listKey) {
      return
    }
    prevListKeyRef.current = listKey
    resetScrollMotionState(motionRef.current)
    if (scrolledPastThresholdRef.current) {
      scrolledPastThresholdRef.current = false
      onScrolledPastThreshold?.(false)
    }
    if (parentRef.current) {
      parentRef.current.scrollTop = 0
    }
    virtualizer.scrollToOffset(0)
  }, [listKey, onScrolledPastThreshold, parentRef, virtualizer])

  useEffect(() => {
    virtualizer.measure()
  }, [desktopViewMode, virtualizer])

  const virtualRows = virtualizer.getVirtualItems()

  useKeyboardNavigation({
    parentRef,
    virtualizer,
    safeLoadedRows,
    hasLoadedAll,
    isLoadingMore,
    loadMore: reportNearEnd,
    estimatedRowHeight,
  })

  return {
    parentRef,
    virtualizer,
    virtualRows,
    safeLoadedRows,
    estimatedRowHeight,
  }
}
