/*
 * Copyright (c) 2026, s0up and the autobrr contributors.
 * SPDX-License-Identifier: GPL-2.0-or-later
 */

import { SIDEWAYS_PHONE_QUERY, useIsMobile, useMediaQuery } from "@/hooks/useMediaQuery"
import { createContext, useContext } from "react"

export interface PageHeaderSlotContextValue {
  slot: HTMLElement | null
  setSlot: (node: HTMLElement | null) => void
}

export const PageHeaderSlotContext = createContext<PageHeaderSlotContextValue | null>(null)

export function usePageHeaderSlot(): HTMLElement | null {
  return useContext(PageHeaderSlotContext)?.slot ?? null
}

const noop = () => {}

export function useSetPageHeaderSlot(): (node: HTMLElement | null) => void {
  return useContext(PageHeaderSlotContext)?.setSlot ?? noop
}

export function useIsDesktopHeaderVisible(): boolean {
  const mobile = useIsMobile()
  const sideways = useMediaQuery(SIDEWAYS_PHONE_QUERY)
  return !mobile && !sideways
}
