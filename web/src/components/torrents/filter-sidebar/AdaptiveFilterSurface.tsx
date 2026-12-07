/*
 * Copyright (c) 2026, s0up and the autobrr contributors.
 * SPDX-License-Identifier: GPL-2.0-or-later
 */

import type { FilterSidebarSectionKey } from "@/lib/filter-sidebar"
import type { Category, TorrentFilters } from "@/types"
import type { ReactNode, RefObject } from "react"
import { FilterCompactPanel } from "./FilterCompactPanel"
import { FilterLiveRail } from "./FilterLiveRail"
import { useAdaptiveFilterData } from "./useAdaptiveFilterData"

export interface AdaptiveFilterSurfaceProps {
  variant: "compact" | "rail"
  instanceId: number
  instanceIds?: number[]
  readOnly?: boolean
  filters: TorrentFilters
  onFilterChange: (filters: TorrentFilters) => void
  torrentCounts?: Record<string, number>
  categorySizes?: Record<string, number>
  tagSizes?: Record<string, number>
  categories?: Record<string, Category>
  tags?: string[]
  useSubcategories?: boolean
  supportsTrackerHealth?: boolean
  isStaleData: boolean
  headerActions: ReactNode
  railRef: RefObject<HTMLDivElement | null>
  settingsSettled: boolean
  openSection: FilterSidebarSectionKey | null
  onExpand: () => void
  onHide: () => void
  onClearAll: () => void
  onClearSection: (section: FilterSidebarSectionKey) => void
  onToggleSection: (section: FilterSidebarSectionKey, opener?: HTMLElement | null) => void
}

export function AdaptiveFilterSurface({
  variant,
  instanceId,
  instanceIds,
  readOnly = false,
  filters,
  onFilterChange,
  torrentCounts,
  categorySizes,
  tagSizes,
  categories,
  tags,
  useSubcategories,
  supportsTrackerHealth,
  isStaleData,
  headerActions,
  railRef,
  settingsSettled,
  openSection,
  onExpand,
  onHide,
  onClearAll,
  onClearSection,
  onToggleSection,
}: AdaptiveFilterSurfaceProps) {
  const adaptiveData = useAdaptiveFilterData({
    instanceId,
    filters,
    onFilterChange,
    torrentCounts,
    categorySizes,
    tagSizes,
    categories,
    tags,
    useSubcategories,
    supportsTrackerHealth,
    isStaleData,
  })

  if (variant === "compact") {
    return (
      <FilterCompactPanel
        instanceId={instanceId}
        instanceIds={instanceIds}
        readOnly={readOnly}
        torrentCounts={torrentCounts}
        data={adaptiveData}
        isStaleData={isStaleData}
        settingsSettled={settingsSettled}
        headerActions={headerActions}
        onClearAll={onClearAll}
        onClearSection={onClearSection}
        onOpenSectionFlyout={onToggleSection}
      />
    )
  }

  return (
    <FilterLiveRail
      railRef={railRef}
      filters={filters}
      data={adaptiveData}
      isStaleData={isStaleData}
      settingsSettled={settingsSettled}
      openSection={openSection}
      onExpand={onExpand}
      onHide={onHide}
      onClearAll={onClearAll}
      onToggleSection={onToggleSection}
    />
  )
}
