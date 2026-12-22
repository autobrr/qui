/*
 * Copyright (c) 2025-2026, s0up and the autobrr contributors.
 * SPDX-License-Identifier: GPL-2.0-or-later
 */

import { useCallback, useLayoutEffect, useRef, useState } from "react"
import { useTranslation } from "react-i18next"
import { toast } from "sonner"

import { api } from "@/lib/api"
import type { Torrent, TorrentFilters } from "@/types"

interface UseCrossSeedFilterOptions {
  instanceId: number
  onFilterChange?: (filters: TorrentFilters) => void
}

export function useCrossSeedFilter({ instanceId, onFilterChange }: UseCrossSeedFilterOptions) {
  const { t } = useTranslation("crossseed")
  const [isFilteringCrossSeeds, setIsFilteringCrossSeeds] = useState(false)
  const pending = useRef<symbol | null>(null)

  useLayoutEffect(() => {
    return () => {
      pending.current = null
      setIsFilteringCrossSeeds(false)
    }
  }, [instanceId])

  const filterCrossSeeds = useCallback(async (torrents: Torrent[]) => {
    if (!onFilterChange) {
      toast.error(t("hooks.filter.unavailable"))
      return
    }

    if (pending.current) {
      return
    }

    if (torrents.length !== 1) {
      toast.info(t("hooks.filter.singleSelectionOnly"))
      return
    }

    const selectedTorrent = torrents[0]
    const request = Symbol()
    pending.current = request
    setIsFilteringCrossSeeds(true)
    toast.info(t("hooks.filter.identifying"))

    try {
      const matches = await api.getLocalCrossSeedMatches(instanceId, selectedTorrent.hash)
      if (pending.current !== request) return

      if (matches.length === 0) {
        toast.info(t("hooks.filter.noResults"))
        return
      }

      const hashConditions = matches.map(match => `Hash == "${match.hash}"`)
      hashConditions.push(`Hash == "${selectedTorrent.hash}"`)
      const uniqueConditions = [...new Set(hashConditions)]

      const newFilters: TorrentFilters = {
        status: [],
        excludeStatus: [],
        categories: [],
        excludeCategories: [],
        tags: [],
        excludeTags: [],
        trackers: [],
        excludeTrackers: [],
        expr: uniqueConditions.join(" || "),
      }

      onFilterChange(newFilters)
      toast.success(t("hooks.filter.found", { matches: matches.length, total: uniqueConditions.length }))
    } catch (error) {
      if (pending.current !== request) return
      console.error("Failed to identify cross-seeded torrents:", error)
      toast.error(t("hooks.filter.failed"))
    } finally {
      if (pending.current === request) {
        pending.current = null
        setIsFilteringCrossSeeds(false)
      }
    }
  }, [instanceId, onFilterChange, t])

  return { isFilteringCrossSeeds, filterCrossSeeds }
}
