/*
 * Copyright (c) 2026, s0up and the autobrr contributors.
 * SPDX-License-Identifier: GPL-2.0-or-later
 */

import { nextScrollWindow, type ScrollWindow } from "@/lib/torrent-table/scroll-window"
import { useVirtualizer, type Range, type VirtualItem, type Virtualizer } from "@tanstack/react-virtual"
import { useCallback, useRef, useState } from "react"

export interface ScrollWindowVirtualizerParams {
  count: number
  rowHeight: number
  getScrollElement: () => HTMLDivElement | null
  getItemKey: (index: number) => string | number
  onChange?: (instance: Virtualizer<HTMLDivElement, Element>, sync: boolean) => void
}

export interface ScrollWindowVirtualizer {
  virtualizer: Virtualizer<HTMLDivElement, Element>
  virtualRows: VirtualItem[]
  reachTop: number
  reachBottom: number
}

export function useScrollWindowVirtualizer({
  count,
  rowHeight,
  getScrollElement,
  getItemKey,
  onChange,
}: ScrollWindowVirtualizerParams): ScrollWindowVirtualizer {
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
      rowHeight,
      offset: instance?.scrollOffset ?? 0,
      time: performance.now(),
      isScrolling: instance?.isScrolling ?? false,
    })
    windowRef.current = next
    return Array.from({ length: next.end - next.start + 1 }, (_, i) => next.start + i)
  }, [rowHeight, restEpoch])

  const virtualizer = useVirtualizer({
    count,
    getScrollElement,
    estimateSize: () => rowHeight,
    rangeExtractor,
    getItemKey,
    onChange: (instance, sync) => {
      if (!instance.isScrolling && windowRef.current && windowRef.current.velocity !== 0) {
        setRestEpoch(epoch => epoch + 1)
      }
      onChange?.(instance, sync)
    },
  })

  virtualizerRef.current = virtualizer

  const virtualRows = virtualizer.getVirtualItems()
  const reach = windowRef.current
  const reachTop = (reach && virtualRows[reach.reachStart - reach.start]?.start) ?? 0
  const reachBottom = (reach && virtualRows[reach.reachEnd - reach.start]?.end) ?? 0

  return { virtualizer, virtualRows, reachTop, reachBottom }
}
