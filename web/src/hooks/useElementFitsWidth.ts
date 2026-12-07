/*
 * Copyright (c) 2026, s0up and the autobrr contributors.
 * SPDX-License-Identifier: GPL-2.0-or-later
 */

import { useCallback, useSyncExternalStore } from "react"

export function useElementFitsWidth(element: HTMLElement | null, requiredWidth: number, enabled: boolean): boolean {
  const observed = enabled ? element : null

  const subscribe = useCallback((onChange: () => void) => {
    if (!observed) return () => {}
    const observer = new ResizeObserver(onChange)
    observer.observe(observed)
    return () => observer.disconnect()
  }, [observed])

  const getSnapshot = useCallback(() => observed !== null && observed.clientWidth >= requiredWidth, [observed, requiredWidth])

  return useSyncExternalStore(subscribe, getSnapshot, () => false)
}
