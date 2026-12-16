/*
 * Copyright (c) 2025-2026, s0up and the autobrr contributors.
 * SPDX-License-Identifier: GPL-2.0-or-later
 */

import { useCallback, useSyncExternalStore } from "react"

const getServerSnapshot = () => false

export function useMediaQuery(query: string): boolean {
  const subscribe = useCallback((callback: () => void) => {
    if (typeof window === "undefined" || typeof window.matchMedia !== "function") {
      return () => {}
    }

    const mediaQuery = window.matchMedia(query)

    if (typeof mediaQuery.addEventListener === "function") {
      mediaQuery.addEventListener("change", callback)
      return () => mediaQuery.removeEventListener("change", callback)
    }

    const legacyQuery = mediaQuery as MediaQueryList & {
      addListener?: (listener: () => void) => void
      removeListener?: (listener: () => void) => void
    }
    legacyQuery.addListener?.(callback)
    return () => legacyQuery.removeListener?.(callback)
  }, [query])

  const getSnapshot = useCallback(() => {
    if (typeof window === "undefined" || typeof window.matchMedia !== "function") {
      return false
    }
    return window.matchMedia(query).matches
  }, [query])

  return useSyncExternalStore(subscribe, getSnapshot, getServerSnapshot)
}

export const NARROW_PHONE_QUERY = "(width < 40rem)"
export const MOBILE_QUERY = "(width < 48rem)"
export const BELOW_LG_QUERY = "(width < 64rem)"
export const SIDEWAYS_PHONE_QUERY = "(pointer: coarse) and (max-height: 499px) and (width < 64rem)"
export const COARSE_POINTER_QUERY = "(pointer: coarse)"

export function focusPanelOnTouch(event: Event) {
  if (!window.matchMedia?.(COARSE_POINTER_QUERY).matches) return
  event.preventDefault()
  if (event.currentTarget instanceof HTMLElement) event.currentTarget.focus()
}

export function useIsPhone(): boolean {
  const narrow = useMediaQuery(NARROW_PHONE_QUERY)
  const sideways = useMediaQuery(SIDEWAYS_PHONE_QUERY)
  return narrow || sideways
}

export function useIsMobile(): boolean {
  return useMediaQuery(MOBILE_QUERY)
}
