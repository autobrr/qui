/*
 * Copyright (c) 2026, s0up and the autobrr contributors.
 * SPDX-License-Identifier: GPL-2.0-or-later
 */

import { useCallback, useSyncExternalStore } from "react"

export function useElementWidth(element: HTMLElement | null, fallback: number): number {
  const subscribe = useCallback((onChange: () => void) => {
    if (!element || typeof ResizeObserver === "undefined") return () => {}
    const observer = new ResizeObserver(onChange)
    observer.observe(element)
    return () => observer.disconnect()
  }, [element])

  const getSnapshot = useCallback(() => {
    if (!element) return fallback
    const width = Math.round(element.getBoundingClientRect().width)
    return width > 0 ? width : fallback
  }, [element, fallback])

  return useSyncExternalStore(subscribe, getSnapshot, () => fallback)
}
