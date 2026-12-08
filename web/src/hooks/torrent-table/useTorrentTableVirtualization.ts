/*
 * Copyright (c) 2025-2026, s0up and the autobrr contributors.
 * SPDX-License-Identifier: GPL-2.0-or-later
 */

import { useScrollWindowVirtualizer } from "@/hooks/torrent-table/useScrollWindowVirtualizer"
import { useKeyboardNavigation } from "@/hooks/useKeyboardNavigation"
import type { ViewMode } from "@/hooks/usePersistedCompactViewState"
import { viewModeRowHeight } from "@/lib/torrent-table/row-height"
import type { TorrentRow } from "@/components/torrents/tanstackTableFeatures"
import type { VirtualItem, Virtualizer } from "@tanstack/react-virtual"
import { useCallback, useEffect, useMemo, useRef, type RefObject } from "react"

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

  const loadAheadRows = Math.max(MIN_LOAD_AHEAD_ROWS, Math.ceil(LOAD_AHEAD_PX / estimatedRowHeight))

  const { virtualizer, virtualRows, reachTop, reachBottom } = useScrollWindowVirtualizer({
    count: safeLoadedRows,
    rowHeight: estimatedRowHeight,
    getScrollElement: () => parentRef.current,
    getItemKey: useCallback((index: number) => {
      const row = rows[index]
      if (!row) return `loading-${index}`
      return row.id
    }, [rows]),
    onChange: (instance) => {
      const offset = instance.scrollOffset ?? 0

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
