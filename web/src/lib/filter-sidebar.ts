/*
 * Copyright (c) 2026, s0up and the autobrr contributors.
 * SPDX-License-Identifier: GPL-2.0-or-later
 */

import { useSyncExternalStore } from "react"

export const FILTER_SIDEBAR_RAIL_WIDTH = 56
export const FILTER_SIDEBAR_MIN_WIDTH = 168
export const FILTER_SIDEBAR_MAX_WIDTH = 480
export const FILTER_SIDEBAR_FULL_THRESHOLD = 240
export const FILTER_SIDEBAR_HYSTERESIS = 8
export const FILTER_SIDEBAR_SNAP_TO_RAIL = 126
export const FILTER_SIDEBAR_SNAP_TO_HIDE = 44
export const FILTER_SIDEBAR_RAIL_EXPAND_THRESHOLD = 112
export const FILTER_SIDEBAR_RAIL_HIDE_THRESHOLD = 22
export const FILTER_SIDEBAR_DRAG_DEADZONE = 4
export const FILTER_SIDEBAR_KEY_STEP = 16
export const FILTER_SIDEBAR_DENSE_DEFAULT_WIDTH = 260
export const FILTER_SIDEBAR_NORMAL_DEFAULT_WIDTH = 320

export type FilterSidebarMode = "full" | "compact" | "rail" | "hidden"
export type FilterSidebarDockTier = "full" | "compact"
export type FilterSidebarSnapIntent = "none" | "rail" | "hide" | "expand"
export type FilterSidebarSectionKey = "views" | "status" | "categories" | "tags" | "trackers" | "custom"

export function defaultFilterSidebarWidth(viewMode: string): number {
  return viewMode === "dense" ? FILTER_SIDEBAR_DENSE_DEFAULT_WIDTH : FILTER_SIDEBAR_NORMAL_DEFAULT_WIDTH
}

export function clampFilterSidebarWidth(width: number, maxWidth: number = FILTER_SIDEBAR_MAX_WIDTH): number {
  const upper = Math.max(FILTER_SIDEBAR_MIN_WIDTH, Math.min(FILTER_SIDEBAR_MAX_WIDTH, Math.round(maxWidth)))
  return Math.min(upper, Math.max(FILTER_SIDEBAR_MIN_WIDTH, Math.round(width)))
}

export function parseFilterSidebarWidth(raw: string): number | null {
  if (raw === "" || raw === "null") return null
  const parsed = Number(raw)
  if (!Number.isFinite(parsed) || parsed <= 0) {
    throw new Error("invalid filter sidebar width")
  }
  return clampFilterSidebarWidth(parsed)
}

export function serializeFilterSidebarWidth(value: number | null): string {
  return value === null ? "" : String(clampFilterSidebarWidth(value))
}

export function baseTierForWidth(width: number): FilterSidebarDockTier {
  return width >= FILTER_SIDEBAR_FULL_THRESHOLD ? "full" : "compact"
}

export function nextTierForWidth(width: number, prevTier: FilterSidebarDockTier): FilterSidebarDockTier {
  if (prevTier === "full") {
    return width < FILTER_SIDEBAR_FULL_THRESHOLD - FILTER_SIDEBAR_HYSTERESIS ? "compact" : "full"
  }
  return width >= FILTER_SIDEBAR_FULL_THRESHOLD + FILTER_SIDEBAR_HYSTERESIS ? "full" : "compact"
}

export function resolveFilterSidebarMode({
  collapsed,
  rail,
  width,
  defaultWidth,
}: {
  collapsed: boolean
  rail: boolean
  width: number | null
  defaultWidth: number
}): FilterSidebarMode {
  if (collapsed) return "hidden"
  if (rail) return "rail"
  return baseTierForWidth(width ?? defaultWidth)
}

export type FilterSidebarDragState =
  | { kind: "idle" }
  | { kind: "armed"; from: "docked" | "rail"; startX: number; startWidth: number; tier: FilterSidebarDockTier; profileId: string }
  | {
    kind: "resizing"
    from: "docked" | "rail"
    startX: number
    startWidth: number
    width: number
    tier: FilterSidebarDockTier
    snap: FilterSidebarSnapIntent
    profileId: string
  }

export type FilterSidebarDragAction =
  | { type: "arm"; from: "docked" | "rail"; startX: number; startWidth: number; tier: FilterSidebarDockTier; profileId: string }
  | { type: "update"; width: number; tier: FilterSidebarDockTier; snap: FilterSidebarSnapIntent }
  | { type: "reset" }

export function filterSidebarDragReducer(
  state: FilterSidebarDragState,
  action: FilterSidebarDragAction
): FilterSidebarDragState {
  switch (action.type) {
    case "reset":
      return { kind: "idle" }
    case "arm":
      return {
        kind: "armed",
        from: action.from,
        startX: action.startX,
        startWidth: action.startWidth,
        tier: action.tier,
        profileId: action.profileId,
      }
    case "update":
      if (state.kind === "idle") return state
      if (
        state.kind === "resizing" &&
        state.width === action.width &&
        state.tier === action.tier &&
        state.snap === action.snap
      ) {
        return state
      }
      return {
        kind: "resizing",
        from: state.from,
        startX: state.startX,
        startWidth: state.startWidth,
        width: action.width,
        tier: action.tier,
        snap: action.snap,
        profileId: state.profileId,
      }
    default:
      return action satisfies never
  }
}

type HiddenFlyoutToggleHandler = (opener: HTMLElement | null) => void

let hiddenFlyoutOpen = false
let hiddenFlyoutHandler: HiddenFlyoutToggleHandler | null = null
const hiddenFlyoutListeners = new Set<() => void>()

function emitHiddenFlyoutChange(): void {
  for (const listener of hiddenFlyoutListeners) listener()
}

export function setHiddenFilterFlyoutOpen(open: boolean): void {
  if (hiddenFlyoutOpen === open) return
  hiddenFlyoutOpen = open
  emitHiddenFlyoutChange()
}

function subscribeHiddenFilterFlyoutOpen(listener: () => void): () => void {
  hiddenFlyoutListeners.add(listener)
  return () => {
    hiddenFlyoutListeners.delete(listener)
  }
}

export function useHiddenFilterFlyoutOpen(): boolean {
  return useSyncExternalStore(
    subscribeHiddenFilterFlyoutOpen,
    () => hiddenFlyoutOpen,
    () => false
  )
}

export function registerHiddenFilterFlyoutHandler(handler: HiddenFlyoutToggleHandler): () => void {
  hiddenFlyoutHandler = handler
  return () => {
    if (hiddenFlyoutHandler === handler) {
      hiddenFlyoutHandler = null
    }
  }
}

export function requestHiddenFilterFlyoutToggle(opener: HTMLElement | null): boolean {
  if (!hiddenFlyoutHandler) return false
  hiddenFlyoutHandler(opener)
  return true
}

export function _resetFilterSidebarFlyoutForTests(): void {
  hiddenFlyoutOpen = false
  hiddenFlyoutHandler = null
  emitHiddenFlyoutChange()
}
