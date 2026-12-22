/*
 * Copyright (c) 2026, s0up and the autobrr contributors.
 * SPDX-License-Identifier: GPL-2.0-or-later
 */

export type StatusBarTier = "wide" | "medium" | "narrow" | "floor"

export const STATUS_BAR_FALLBACK_WIDTH = 1280
export const STATUS_BAR_WIDE_MIN = 1120
export const STATUS_BAR_MEDIUM_MIN = 820
export const STATUS_BAR_NARROW_MIN = 480

export function resolveStatusBarTier(width: number): StatusBarTier {
  if (width >= STATUS_BAR_WIDE_MIN) return "wide"
  if (width >= STATUS_BAR_MEDIUM_MIN) return "medium"
  if (width >= STATUS_BAR_NARROW_MIN) return "narrow"
  return "floor"
}
