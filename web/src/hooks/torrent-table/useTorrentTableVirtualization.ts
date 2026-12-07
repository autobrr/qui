/*
 * Copyright (c) 2025-2026, s0up and the autobrr contributors.
 * SPDX-License-Identifier: GPL-2.0-or-later
 */

import { useKeyboardNavigation } from "@/hooks/useKeyboardNavigation"
import type { ViewMode } from "@/hooks/usePersistedCompactViewState"
import { viewModeRowHeight } from "@/lib/torrent-table/row-height"
import { nextScrollWindow, type ScrollWindow } from "@/lib/torrent-table/scroll-window"
import type { TorrentRow } from "@/components/torrents/tanstackTableFeatures"
import { useVirtualizer, type Range, type VirtualItem, type Virtualizer } from "@tanstack/react-virtual"
import { useCallback, useEffect, useMemo, useRef, useState, type RefObject } from "react"

const SCROLL_TOP_THRESHOLD = 300
const LOAD_AHEAD_PX = 6000
const MIN_LOAD_AHEAD_ROWS = 100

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
  reachTop: number
  reachBottom: number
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

  const scrolledPastThresholdRef = useRef(false)
  const prevListKeyRef = useRef(listKey)
  const virtualizerRef = useRef<Virtualizer<HTMLDivElement, Element> | null>(null)
  const windowRef = useRef<ScrollWindow | null>(null)
  const [restEpoch, setRestEpoch] = useState(0)

  const rangeExtractor = useCallback((range: Range) => {
    void restEpoch
    const instance = virtualizerRef.current
    const next = nextScrollWindow(windowRef.current, {
      startIndex: range.startIndex,
      endIndex: range.endIndex,
      count: range.count,
      rowHeight: estimatedRowHeight,
      offset: instance?.scrollOffset ?? 0,
      time: performance.now(),
      isScrolling: instance?.isScrolling ?? false,
    })
    windowRef.current = next
    return Array.from({ length: next.end - next.start + 1 }, (_, i) => next.start + i)
  }, [estimatedRowHeight, restEpoch])

  const loadAheadRows = Math.max(MIN_LOAD_AHEAD_ROWS, Math.ceil(LOAD_AHEAD_PX / estimatedRowHeight))

  const virtualizer = useVirtualizer({
    count: safeLoadedRows,
    getScrollElement: () => parentRef.current,
    estimateSize: () => estimatedRowHeight,
    rangeExtractor,
    getItemKey: useCallback((index: number) => {
      const row = rows[index]
      if (!row) return `loading-${index}`
      return row.id
    }, [rows]),
    onChange: (instance) => {
      const offset = instance.scrollOffset ?? 0

      if (!instance.isScrolling && windowRef.current && windowRef.current.velocity !== 0) {
        setRestEpoch(epoch => epoch + 1)
      }

      if (onScrolledPastThreshold) {
        const passed = offset > SCROLL_TOP_THRESHOLD
        if (passed !== scrolledPastThresholdRef.current) {
          scrolledPastThresholdRef.current = passed
          onScrolledPastThreshold(passed)
        }
      }

      const lastVisibleIndex = instance.range?.endIndex
      const scrolledPastRows = offset > instance.getTotalSize()

      if (!scrolledPastRows && lastVisibleIndex !== undefined && lastVisibleIndex >= safeLoadedRows - loadAheadRows && hasMoreRows) {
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
  const reach = windowRef.current
  const reachTop = (reach && virtualRows[reach.reachStart - reach.start]?.start) ?? 0
  const reachBottom = (reach && virtualRows[reach.reachEnd - reach.start]?.end) ?? 0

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
    reachTop,
    reachBottom,
    safeLoadedRows,
    estimatedRowHeight,
  }
}
