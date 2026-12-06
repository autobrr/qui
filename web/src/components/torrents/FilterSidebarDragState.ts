/*
 * Copyright (c) 2026, s0up and the autobrr contributors.
 * SPDX-License-Identifier: GPL-2.0-or-later
 */

/* eslint-disable */

export const MAX_WIDTH = 480
export const FULL_THRESHOLD = 240
export const HYSTERESIS = 8
export const MINI_THRESHOLD = 165
export const DRAG_DEADZONE = 4
export const KEY_STEP = 16
export const COMPACT_DEFAULT_WIDTH = 196
export const LAPTOP_CONTAINER_BREAKPOINT = 1280

export type VariantStyle = "adaptive-tiers" | "live-rail"
export type DockTier = "full" | "compact" | "mini"
export type SnapIntent = "none" | "icons" | "hide" | "expand"

export type DragState =
  | { kind: "idle" }
  | { kind: "armed"; from: "docked" | "icons"; startX: number; startWidth: number; tier: DockTier }
  | { kind: "resizing"; from: "docked" | "icons"; startX: number; startWidth: number; width: number; tier: DockTier; snap: SnapIntent }

export type DragAction =
  | { type: "arm"; from: "docked" | "icons"; startX: number; startWidth: number; tier: DockTier }
  | { type: "update"; width: number; tier: DockTier; snap: SnapIntent }
  | { type: "reset" }

export function dragReducer(state: DragState, action: DragAction): DragState {
  if (action.type === "reset") return { kind: "idle" }
  if (action.type === "arm") return { kind: "armed", from: action.from, startX: action.startX, startWidth: action.startWidth, tier: action.tier }
  if (state.kind === "idle") return state
  if (state.kind === "resizing" && state.width === action.width && state.tier === action.tier && state.snap === action.snap) {
    return state
  }
  return { kind: "resizing", from: state.from, startX: state.startX, startWidth: state.startWidth, width: action.width, tier: action.tier, snap: action.snap }
}

export function nextTierForWidth(width: number, prevTier: DockTier, style: VariantStyle): DockTier {
  if (prevTier === "full") {
    if (width < FULL_THRESHOLD - HYSTERESIS) {
      return style === "adaptive-tiers" && width < MINI_THRESHOLD ? "mini" : "compact"
    }
    return "full"
  }
  if (width >= FULL_THRESHOLD + HYSTERESIS) return "full"
  if (style === "adaptive-tiers") {
    if (prevTier === "mini" && width >= MINI_THRESHOLD + HYSTERESIS) return "compact"
    if (prevTier === "compact" && width < MINI_THRESHOLD - HYSTERESIS) return "mini"
    return prevTier
  }
  return "compact"
}

export function baseTierForWidth(width: number, style: VariantStyle): DockTier {
  if (width >= FULL_THRESHOLD) return "full"
  if (style === "adaptive-tiers" && width < MINI_THRESHOLD) return "mini"
  return "compact"
}

export function tierLabel(tier: DockTier, style: VariantStyle): string {
  if (tier === "full") return "Full"
  if (tier === "mini") return "Mini strip"
  return style === "adaptive-tiers" ? "Compact" : "Smart compact"
}
