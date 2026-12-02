/*
 * Copyright (c) 2026, s0up and the autobrr contributors.
 * SPDX-License-Identifier: GPL-2.0-or-later
 */

import { useCallback, useSyncExternalStore } from "react"

export function useFitsWidth(content: HTMLElement | null, box: HTMLElement | null): boolean {
  const subscribe = useCallback((onChange: () => void) => {
    if (!content || !box) return () => {}
    const observer = new ResizeObserver(onChange)
    observer.observe(content)
    observer.observe(box)
    return () => observer.disconnect()
  }, [content, box])
  return useSyncExternalStore(subscribe, () => !content || !box || content.offsetWidth <= box.clientWidth)
}
