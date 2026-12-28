/*
 * Copyright (c) 2026, s0up and the autobrr contributors.
 * SPDX-License-Identifier: GPL-2.0-or-later
 */

import type { TorrentFilters } from "@/types"
import { useEffect } from "react"

export function useStoredExpansion(update: TorrentFilters | null, onFilterChange: (filters: TorrentFilters) => void): void {
  useEffect(() => {
    if (!update) return
    const timer = setTimeout(() => onFilterChange(update))
    return () => {
      clearTimeout(timer)
    }
  }, [update, onFilterChange])
}
