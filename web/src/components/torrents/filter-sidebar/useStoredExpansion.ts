/*
 * Copyright (c) 2026, s0up and the autobrr contributors.
 * SPDX-License-Identifier: GPL-2.0-or-later
 */

import type { TorrentFilters } from "@/types"
import { useEffect } from "react"

export function useStoredExpansion(update: TorrentFilters | null, onFilterChange: (filters: TorrentFilters) => void): void {
  // eslint-disable-next-line qui/effect-hook-shape -- A write to the stored filters has nothing to undo, and a delayed write is lost when the page closes or overwrites the change of another tab.
  useEffect(() => {
    if (update) onFilterChange(update)
  }, [update, onFilterChange])
}
