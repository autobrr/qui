/*
 * Copyright (c) 2025-2026, s0up and the autobrr contributors.
 * SPDX-License-Identifier: GPL-2.0-or-later
 */

import {
  Accordion,
  AccordionContent,
  AccordionItem,
  AccordionTrigger
} from "@/components/ui/accordion"
import { Badge } from "@/components/ui/badge"
import { Checkbox } from "@/components/ui/checkbox"
import { LoadingNote } from "@/components/ui/loading-note"
import { ScrollArea } from "@/components/ui/scroll-area"
import { SearchInput } from "@/components/ui/SearchInput"
import {
  Tooltip,
  TooltipContent,
  TooltipTrigger
} from "@/components/ui/tooltip"
import { TrackerIconImage } from "@/components/ui/tracker-icon"
import { TruncatedText } from "@/components/ui/truncated-text"

import { useDebounce } from "@/hooks/useDebounce"
import { useExperimentalFeature } from "@/hooks/useExperimentalFeature"
import { useInstanceCapabilities } from "@/hooks/useInstanceCapabilities"
import { useSubcategoriesEnabled } from "@/hooks/usePreferenceValues"
import { useInstances } from "@/hooks/useInstances"
import { useInstanceMetadata } from "@/hooks/useInstanceMetadata"
import { useItemPartition } from "@/hooks/useItemPartition"
import { usePersistedAccordion } from "@/hooks/usePersistedAccordion"
import { usePersistedCollapsedCategories } from "@/hooks/usePersistedCollapsedCategories"
import { usePersistedCompactViewState } from "@/hooks/usePersistedCompactViewState"
import { usePersistedShowEmptyState } from "@/hooks/usePersistedShowEmptyState"
import { buildTrackerCustomizationMaps, trackerGroupKey, useTrackerCustomizations } from "@/hooks/useTrackerCustomizations"
import { useTrackerIcons } from "@/hooks/useTrackerIcons"
import { hasSidebarFilters } from "@/lib/filter-views"
import type { FilterSidebarSectionKey } from "@/lib/filter-sidebar"
import { useIncognito } from "@/lib/incognito"
import { TRACKER_HEALTH_DISPLAY } from "@/lib/torrent-table/row-display"
import { themeArea } from "@/lib/theme-areas"
import { cn, formatBytes } from "@/lib/utils"
import type { Category, TorrentFilters } from "@/types"
import { useVirtualizer } from "@tanstack/react-virtual"
import {
  AlertCircle,
  CheckCircle2,
  Clock,
  Download,
  GitBranch,
  Info,
  ListChevronsDownUp,
  ListChevronsUpDown,
  MoveRight,
  PlayCircle,
  Plus,
  RotateCw,
  StopCircle,
  Upload,
  X,
  XCircle,
  type LucideIcon
} from "lucide-react"
import { memo, useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from "react"
import { useTranslation } from "react-i18next"
import { CategoryTree } from "./CategoryTree"
import { FilterClearButton } from "./FilterClearButton"
import {
  CategoryItemContextMenu,
  FilterItemDialogs,
  TagItemContextMenu,
  TrackerItemContextMenu
} from "./filter-sidebar/FilterItemContextMenus"
import { SCHEDULED_DELETE_STATUS } from "./filter-sidebar/metadata"
import { useCategoryExpansion } from "./filter-sidebar/useCategoryExpansion"
import { useFilterItemManagement } from "./filter-sidebar/useFilterItemManagement"
import { FilterViewsSection } from "./FilterViewsSection"
import { SidebarListPlaceholder } from "./SidebarListPlaceholder"

interface FilterBadgeProps {
  count: number
  onClick: () => void
}

function FilterBadge({ count, onClick }: FilterBadgeProps) {
  return (
    <Badge
      variant="secondary"
      className="ml-2 h-5 px-1.5 cursor-pointer hover:bg-secondary/80"
      onClick={(e: React.MouseEvent) => {
        e.stopPropagation()
        onClick()
      }}
    >
      <span className="flex items-center gap-1 text-xs text-muted-foreground">
        <X className="size-3"/>
        {count}
      </span>
    </Badge>
  )
}

interface FilterSidebarProps {
  instanceId: number
  instanceIds?: number[]
  readOnly?: boolean
  supportsTrackerHealth?: boolean
  selectedFilters: TorrentFilters
  onFilterChange: (filters: TorrentFilters) => void
  torrentCounts?: Record<string, number>
  categorySizes?: Record<string, number>
  tagSizes?: Record<string, number>
  categories?: Record<string, Category>
  tags?: string[]
  useSubcategories?: boolean
  className?: string
  embedded?: boolean
  headerActions?: ReactNode
  forcedSection?: FilterSidebarSectionKey
  isStaleData?: boolean
  isMobile?: boolean
}

type TriState = "include" | "exclude" | "neutral"

const LONG_PRESS_DURATION = 400


const TORRENT_STATES: Array<{ value: string; labelKey: string; icon: LucideIcon }> = [
  { value: "downloading", labelKey: "filterSidebar.states.downloading", icon: Download },
  { value: "uploading", labelKey: "filterSidebar.states.uploading", icon: Upload },
  { value: "completed", labelKey: "filterSidebar.states.completed", icon: CheckCircle2 },
  { value: "stopped", labelKey: "filterSidebar.states.stopped", icon: StopCircle },
  { value: "active", labelKey: "filterSidebar.states.active", icon: PlayCircle },
  { value: "inactive", labelKey: "filterSidebar.states.inactive", icon: StopCircle },
  { value: "running", labelKey: "filterSidebar.states.running", icon: PlayCircle },
  { value: "stalled", labelKey: "filterSidebar.states.stalled", icon: AlertCircle },
  { value: "stalled_uploading", labelKey: "filterSidebar.states.stalledUp", icon: AlertCircle },
  { value: "stalled_downloading", labelKey: "filterSidebar.states.stalledDown", icon: AlertCircle },
  { value: "errored", labelKey: "filterSidebar.states.errored", icon: XCircle },
  { value: "checking", labelKey: "filterSidebar.states.checking", icon: RotateCw },
  { value: "moving", labelKey: "filterSidebar.states.moving", icon: MoveRight },
  { value: "unregistered", labelKey: "filterSidebar.states.unregistered", icon: TRACKER_HEALTH_DISPLAY.unregistered.icon },
  { value: "tracker_down", labelKey: "filterSidebar.states.trackerDown", icon: TRACKER_HEALTH_DISPLAY.tracker_down.icon },
  { value: "tracker_error", labelKey: "filterSidebar.states.trackerError", icon: TRACKER_HEALTH_DISPLAY.tracker_error.icon },
  { value: SCHEDULED_DELETE_STATUS, labelKey: "filterSidebar.states.scheduledDelete", icon: Clock },
  { value: "cross-seeds", labelKey: "filterSidebar.states.crossSeeds", icon: GitBranch },
]

const FilterSidebarComponent = ({
  instanceId,
  instanceIds,
  readOnly = false,
  supportsTrackerHealth: supportsTrackerHealthProp,
  selectedFilters,
  onFilterChange,
  torrentCounts,
  categorySizes,
  tagSizes,
  categories: propsCategories,
  tags: propsTags,
  useSubcategories = false,
  className = "",
  embedded = false,
  headerActions,
  forcedSection,
  isStaleData = false,
  isMobile = false,
}: FilterSidebarProps) => {
  const { t } = useTranslation("torrents")
  const isReadOnly = readOnly || instanceId <= 0
  const isConcreteInstanceScope = instanceId > 0
  const { instances } = useInstances()
  const instanceMeta = instances?.find(instance => instance.id === instanceId)
  const isInstanceActive = !isConcreteInstanceScope || (instanceMeta?.isActive ?? true)

  const incognito = useIncognito()
  const { data: trackerIcons } = useTrackerIcons()
  const { data: trackerCustomizations } = useTrackerCustomizations()
  const { data: capabilities } = useInstanceCapabilities(
    instanceId,
    { enabled: isConcreteInstanceScope && isInstanceActive }
  )
  const supportsTrackerHealth = supportsTrackerHealthProp ?? capabilities?.supportsTrackerHealth ?? false
  const instanceSubcategoriesEnabled = useSubcategoriesEnabled(
    instanceId,
    capabilities,
    useSubcategories,
    { enabled: isConcreteInstanceScope && isInstanceActive }
  )
  const subcategoriesEnabled = isConcreteInstanceScope? instanceSubcategoriesEnabled: Boolean(useSubcategories)

  const { viewMode, cycleViewMode } = usePersistedCompactViewState(isMobile ? "mobile" : "desktop")

  const getDisplayCount = useCallback((key: string): string => {
    if (!torrentCounts) {
      return "..."
    }

    return (torrentCounts[key] || 0).toString()
  }, [torrentCounts])

  const getCategorySize = useCallback((categoryName: string): string | null => {
    if (!categorySizes) {
      return null
    }
    const size = categorySizes[categoryName]
    if (!size) return null
    return formatBytes(size)
  }, [categorySizes])

  const getTagSize = useCallback((tagName: string): string | null => {
    if (!tagSizes) {
      return null
    }
    const size = tagSizes[tagName]
    if (!size) return null
    return formatBytes(size)
  }, [tagSizes])

  const [expandedItems, setExpandedItems] = usePersistedAccordion()
  const [collapsedCategories, setCollapsedCategories] = usePersistedCollapsedCategories(instanceId)

  const [categorySearch, setCategorySearch] = useState("")
  const [tagSearch, setTagSearch] = useState("")
  const [trackerSearch, setTrackerSearch] = useState("")
  const [showHiddenStatuses, setShowHiddenStatuses] = usePersistedShowEmptyState("statuses", false)
  const [showHiddenCategories, setShowHiddenCategories] = usePersistedShowEmptyState("categories", false)
  const [showHiddenTags, setShowHiddenTags] = usePersistedShowEmptyState("tags", false)

  const scheduledDeleteOn = useExperimentalFeature("scheduledDelete")

  const visibleTorrentStates = useMemo(() => {
    let states = TORRENT_STATES
    if (!supportsTrackerHealth) {
      states = TORRENT_STATES.filter(state => !Object.hasOwn(TRACKER_HEALTH_DISPLAY, state.value))
    }

    if (!scheduledDeleteOn) {
      states = states.filter(state => state.value !== SCHEDULED_DELETE_STATUS)
    }

    if (!selectedFilters.expr) {
      states = states.filter(state => state.value !== "cross-seeds")
    }

    return states
  }, [supportsTrackerHealth, scheduledDeleteOn, selectedFilters.expr])

  const debouncedCategorySearch = useDebounce(categorySearch, 300)
  const debouncedTagSearch = useDebounce(tagSearch, 300)
  const debouncedTrackerSearch = useDebounce(trackerSearch, 300)

  const { data: cachedMetadata } = useInstanceMetadata(isConcreteInstanceScope ? instanceId : 0, {
    fallbackDelayMs: Number.POSITIVE_INFINITY,
  })
  const liveMetadata = cachedMetadata?.placeholder || isStaleData ? undefined : cachedMetadata

  const categories = useMemo(() => liveMetadata?.categories ?? propsCategories ?? {}, [liveMetadata, propsCategories])

  const tags = useMemo(() => liveMetadata?.tags ?? propsTags ?? [], [liveMetadata, propsTags])

  const hasReceivedCategoriesData = propsCategories !== undefined
  const hasReceivedTagsData = propsTags !== undefined
  const hasReceivedCountsData = torrentCounts !== undefined
  const hasReceivedTrackersData = hasReceivedCountsData

  const getRawCount = useCallback((key: string): number => {
    if (!torrentCounts) {
      return 0
    }
    return torrentCounts[key] || 0
  }, [torrentCounts])

  const getTagCountKey = useCallback((tag: string) => tag ? `tag:${tag}` : "tag:", [])

  const tagPartition = useItemPartition(
    tags,
    hasReceivedTagsData && hasReceivedCountsData,
    getTagCountKey,
    getRawCount
  )

  const hiddenTagCount = tagPartition.empty.length

  const realCategoryNames = useMemo(() => new Set(Object.keys(categories)), [categories])

  const categoryEntries = useMemo(() => {
    const baseEntries = Object.entries(categories) as [string, Category][]

    if (!subcategoriesEnabled) {
      return baseEntries
    }

    const merged = new Map<string, Category>()
    for (const [name, category] of baseEntries) {
      merged.set(name, category)
    }

    const counts = torrentCounts ?? {}
    for (const key of Object.keys(counts)) {
      if (!key.startsWith("category:")) {
        continue
      }
      const categoryName = key.slice("category:".length)
      if (!categoryName || merged.has(categoryName)) {
        continue
      }
      merged.set(categoryName, { name: categoryName, savePath: "" })
    }

    return Array.from(merged.entries()).sort((a, b) => a[0].localeCompare(b[0]))
  }, [categories, torrentCounts, subcategoriesEnabled])

  const syntheticCategorySet = useMemo(() => {
    if (!subcategoriesEnabled) {
      return new Set<string>()
    }

    const synthetic = new Set<string>()
    for (const [name] of categoryEntries) {
      if (!realCategoryNames.has(name) && name !== "") {
        synthetic.add(name)
      }
    }
    return synthetic
  }, [categoryEntries, realCategoryNames, subcategoriesEnabled])

  const getCategoryCountKey = useCallback(([name]: [string, unknown]) => name ? `category:${name}` : "category:", [])

  const categoryPartition = useItemPartition(
    categoryEntries,
    hasReceivedCategoriesData && hasReceivedCountsData,
    getCategoryCountKey,
    getRawCount
  )

  const hiddenCategoryCount = categoryPartition.empty.length

  const allowSubcategories = subcategoriesEnabled && !isStaleData

  const getCategoryCountForTree = useCallback((categoryName: string) => {
    const key = categoryName ? `category:${categoryName}` : "category:"
    return getDisplayCount(key)
  }, [getDisplayCount])

  const categoryNames = useMemo(() => categoryEntries.map(([name]) => name), [categoryEntries])

  const { applyFilterChange } = useCategoryExpansion({
    filters: selectedFilters,
    onFilterChange,
    categoryNames,
    allowSubcategories,
    isStaleData,
  })

  const management = useFilterItemManagement({
    instanceId,
    instanceIds,
    readOnly,
    supportsTrackerHealth,
    subcategoriesEnabled,
    categories,
    hasReceivedCategoriesData,
    tags,
    torrentCounts,
  })

  const getStatusCountKey = useCallback((state: { value: string }) => `status:${state.value}`, [])

  const statusPartition = useItemPartition(
    visibleTorrentStates,
    hasReceivedCountsData,
    getStatusCountKey,
    getRawCount
  )

  const hiddenStatusCount = statusPartition.empty.length

  const trackers = useMemo(() => {
    const realTrackers = torrentCounts ? Object.keys(torrentCounts)
      .filter(key => key.startsWith("tracker:"))
      .map(key => key.replace("tracker:", ""))
      .filter(tracker => tracker !== "" && torrentCounts[`tracker:${tracker}`] > 0)
      .sort() : []

    return realTrackers
  }, [torrentCounts])

  const trackerCustomizationMaps = useMemo(
    () => buildTrackerCustomizationMaps(trackerCustomizations),
    [trackerCustomizations]
  )

  const processedTrackers = useMemo(() => {
    const { domainToCustomization } = trackerCustomizationMaps

    const processed: Array<{
      key: string
      displayName: string
      domains: string[]
      iconDomain: string
      isCustomized: boolean
    }> = []

    const seenGroups = new Set<string>()

    for (const tracker of trackers) {
      const groupKey = trackerGroupKey(tracker, domainToCustomization)
      if (seenGroups.has(groupKey)) continue
      seenGroups.add(groupKey)

      const customization = domainToCustomization.get(tracker.toLowerCase())

      if (customization) {

        processed.push({
          key: customization.domains[0],
          displayName: customization.displayName,
          domains: customization.domains,
          iconDomain: customization.domains[0],
          isCustomized: true,
        })
      } else {
        processed.push({
          key: tracker,
          displayName: tracker,
          domains: [tracker],
          iconDomain: tracker,
          isCustomized: false,
        })
      }
    }

    processed.sort((a, b) => a.displayName.localeCompare(b.displayName, undefined, { sensitivity: "base" }))

    return processed
  }, [trackers, trackerCustomizationMaps])

  const getTrackerGroupCount = useCallback((domains: string[]): string => {
    if (!torrentCounts) {
      return "..."
    }

    const maxCount = Math.max(0, ...domains.map(d => torrentCounts[`tracker:${d}`] || 0))
    return maxCount.toString()
  }, [torrentCounts])

  const VIRTUAL_THRESHOLD = 250

  const categoryListRef = useRef<HTMLDivElement>(null)
  const tagListRef = useRef<HTMLDivElement>(null)
  const trackerListRef = useRef<HTMLDivElement>(null)
  const skipNextToggleRef = useRef<string | null>(null)
  const longPressTimeoutRef = useRef<number | null>(null)

  const cancelLongPress = useCallback(() => {
    if (longPressTimeoutRef.current !== null) {
      if (typeof window !== "undefined") {
        window.clearTimeout(longPressTimeoutRef.current)
      }
      longPressTimeoutRef.current = null
    }
  }, [])

  const scheduleLongPressExclude = useCallback((key: string, onLongPress: () => void) => {
    if (typeof window === "undefined") {
      return
    }

    cancelLongPress()
    longPressTimeoutRef.current = window.setTimeout(() => {
      skipNextToggleRef.current = key
      onLongPress()
      cancelLongPress()
    }, LONG_PRESS_DURATION)
  }, [cancelLongPress])

  useEffect(() => {
    if (typeof window === "undefined") {
      return
    }

    const handlePointerEnd = () => {
      cancelLongPress()
    }

    window.addEventListener("pointerup", handlePointerEnd)
    window.addEventListener("pointercancel", handlePointerEnd)
    window.addEventListener("pointerleave", handlePointerEnd)

    return () => {
      window.removeEventListener("pointerup", handlePointerEnd)
      window.removeEventListener("pointercancel", handlePointerEnd)
      window.removeEventListener("pointerleave", handlePointerEnd)
    }
  }, [cancelLongPress])

  useEffect(() => {
    return () => {
      cancelLongPress()
    }
  }, [cancelLongPress])

  const makeToggleKey = useCallback((group: "status" | "category" | "tag" | "tracker", value: string) => {
    return `${group}:${value === "" ? "__empty__" : value}`
  }, [])

  const includeStatusSet = useMemo(() => new Set(selectedFilters.status), [selectedFilters.status])
  const excludeStatusSet = useMemo(() => new Set(selectedFilters.excludeStatus), [selectedFilters.excludeStatus])

  const includeCategorySet = useMemo(() => new Set(selectedFilters.categories), [selectedFilters.categories])
  const excludeCategorySet = useMemo(() => new Set(selectedFilters.excludeCategories), [selectedFilters.excludeCategories])

  const includeTagSet = useMemo(() => new Set(selectedFilters.tags), [selectedFilters.tags])
  const excludeTagSet = useMemo(() => new Set(selectedFilters.excludeTags), [selectedFilters.excludeTags])

  const includeTrackerSet = useMemo(() => new Set(selectedFilters.trackers), [selectedFilters.trackers])
  const excludeTrackerSet = useMemo(() => new Set(selectedFilters.excludeTrackers), [selectedFilters.excludeTrackers])

  const getStatusState = useCallback((status: string): TriState => {
    if (status === "cross-seeds") {
      return selectedFilters.expr ? "include" : "neutral"
    }

    if (includeStatusSet.has(status)) return "include"
    if (excludeStatusSet.has(status)) return "exclude"
    return "neutral"
  }, [includeStatusSet, excludeStatusSet, selectedFilters.expr])

  const setStatusState = useCallback((status: string, state: TriState) => {
    if (status === "cross-seeds") {
      if (state === "neutral") {
        applyFilterChange({
          ...selectedFilters,
          expr: undefined,
        })
      }
      return
    }

    let nextIncluded = selectedFilters.status
    let nextExcluded = selectedFilters.excludeStatus

    const isIncluded = includeStatusSet.has(status)
    const isExcluded = excludeStatusSet.has(status)

    switch (state) {
      case "include":
        if (!isIncluded) {
          nextIncluded = [...selectedFilters.status, status]
        }
        if (isExcluded) {
          nextExcluded = selectedFilters.excludeStatus.filter(s => s !== status)
        }
        break
      case "exclude":
        if (isIncluded) {
          nextIncluded = selectedFilters.status.filter(s => s !== status)
        }
        if (!isExcluded) {
          nextExcluded = [...selectedFilters.excludeStatus, status]
        }
        break
      case "neutral":
        if (isIncluded) {
          nextIncluded = selectedFilters.status.filter(s => s !== status)
        }
        if (isExcluded) {
          nextExcluded = selectedFilters.excludeStatus.filter(s => s !== status)
        }
        break
    }

    if (nextIncluded === selectedFilters.status && nextExcluded === selectedFilters.excludeStatus) {
      return
    }

    applyFilterChange({
      ...selectedFilters,
      status: nextIncluded,
      excludeStatus: nextExcluded,
    })
  }, [applyFilterChange, excludeStatusSet, includeStatusSet, selectedFilters])

  const getCategoryState = useCallback((category: string): TriState => {
    if (includeCategorySet.has(category)) return "include"
    if (excludeCategorySet.has(category)) return "exclude"
    return "neutral"
  }, [excludeCategorySet, includeCategorySet])

  const setCategoryState = useCallback((category: string, state: TriState) => {
    let nextIncluded = selectedFilters.categories
    let nextExcluded = selectedFilters.excludeCategories

    const isIncluded = includeCategorySet.has(category)
    const isExcluded = excludeCategorySet.has(category)

    switch (state) {
      case "include":
        if (!isIncluded) {
          nextIncluded = [...selectedFilters.categories, category]
        }
        if (isExcluded) {
          nextExcluded = selectedFilters.excludeCategories.filter(c => c !== category)
        }
        break
      case "exclude":
        if (isIncluded) {
          nextIncluded = selectedFilters.categories.filter(c => c !== category)
        }
        if (!isExcluded) {
          nextExcluded = [...selectedFilters.excludeCategories, category]
        }
        break
      case "neutral":
        if (isIncluded) {
          nextIncluded = selectedFilters.categories.filter(c => c !== category)
        }
        if (isExcluded) {
          nextExcluded = selectedFilters.excludeCategories.filter(c => c !== category)
        }
        break
    }

    if (nextIncluded === selectedFilters.categories && nextExcluded === selectedFilters.excludeCategories) {
      return
    }

    applyFilterChange({
      ...selectedFilters,
      categories: nextIncluded,
      excludeCategories: nextExcluded,
    })
  }, [applyFilterChange, excludeCategorySet, includeCategorySet, selectedFilters])

  const getTagState = useCallback((tag: string): TriState => {
    if (includeTagSet.has(tag)) return "include"
    if (excludeTagSet.has(tag)) return "exclude"
    return "neutral"
  }, [includeTagSet, excludeTagSet])

  const setTagState = useCallback((tag: string, state: TriState) => {
    let nextIncluded = selectedFilters.tags
    let nextExcluded = selectedFilters.excludeTags

    const isIncluded = includeTagSet.has(tag)
    const isExcluded = excludeTagSet.has(tag)

    switch (state) {
      case "include":
        if (!isIncluded) {
          nextIncluded = [...selectedFilters.tags, tag]
        }
        if (isExcluded) {
          nextExcluded = selectedFilters.excludeTags.filter(t => t !== tag)
        }
        break
      case "exclude":
        if (isIncluded) {
          nextIncluded = selectedFilters.tags.filter(t => t !== tag)
        }
        if (!isExcluded) {
          nextExcluded = [...selectedFilters.excludeTags, tag]
        }
        break
      case "neutral":
        if (isIncluded) {
          nextIncluded = selectedFilters.tags.filter(t => t !== tag)
        }
        if (isExcluded) {
          nextExcluded = selectedFilters.excludeTags.filter(t => t !== tag)
        }
        break
    }

    if (nextIncluded === selectedFilters.tags && nextExcluded === selectedFilters.excludeTags) {
      return
    }

    applyFilterChange({
      ...selectedFilters,
      tags: nextIncluded,
      excludeTags: nextExcluded,
    })
  }, [applyFilterChange, excludeTagSet, includeTagSet, selectedFilters])

  const getTrackerState = useCallback((tracker: string): TriState => {
    if (includeTrackerSet.has(tracker)) return "include"
    if (excludeTrackerSet.has(tracker)) return "exclude"
    return "neutral"
  }, [excludeTrackerSet, includeTrackerSet])

  const setTrackerState = useCallback((tracker: string, state: TriState) => {
    let nextIncluded = selectedFilters.trackers
    let nextExcluded = selectedFilters.excludeTrackers

    const isIncluded = includeTrackerSet.has(tracker)
    const isExcluded = excludeTrackerSet.has(tracker)

    switch (state) {
      case "include":
        if (!isIncluded) {
          nextIncluded = [...selectedFilters.trackers, tracker]
        }
        if (isExcluded) {
          nextExcluded = selectedFilters.excludeTrackers.filter(t => t !== tracker)
        }
        break
      case "exclude":
        if (isIncluded) {
          nextIncluded = selectedFilters.trackers.filter(t => t !== tracker)
        }
        if (!isExcluded) {
          nextExcluded = [...selectedFilters.excludeTrackers, tracker]
        }
        break
      case "neutral":
        if (isIncluded) {
          nextIncluded = selectedFilters.trackers.filter(t => t !== tracker)
        }
        if (isExcluded) {
          nextExcluded = selectedFilters.excludeTrackers.filter(t => t !== tracker)
        }
        break
    }

    if (nextIncluded === selectedFilters.trackers && nextExcluded === selectedFilters.excludeTrackers) {
      return
    }

    applyFilterChange({
      ...selectedFilters,
      trackers: nextIncluded,
      excludeTrackers: nextExcluded,
    })
  }, [applyFilterChange, excludeTrackerSet, includeTrackerSet, selectedFilters])

  const getTrackerGroupState = useCallback((domains: string[]): TriState => {
    if (domains.length === 0) return "neutral"

    const allIncluded = domains.every(d => includeTrackerSet.has(d))
    if (allIncluded) return "include"

    const allExcluded = domains.every(d => excludeTrackerSet.has(d))
    if (allExcluded) return "exclude"

    return "neutral"
  }, [includeTrackerSet, excludeTrackerSet])

  const setTrackerGroupState = useCallback((domains: string[], state: TriState) => {
    if (domains.length === 0) return

    let nextIncluded = selectedFilters.trackers
    let nextExcluded = selectedFilters.excludeTrackers

    const anyIncluded = domains.some(d => includeTrackerSet.has(d))
    const anyExcluded = domains.some(d => excludeTrackerSet.has(d))

    switch (state) {
      case "include": {
        if (anyExcluded) {
          nextExcluded = nextExcluded.filter(t => !domains.includes(t))
        }
        const toAdd = domains.filter(d => !includeTrackerSet.has(d))
        if (toAdd.length > 0) {
          nextIncluded = [...nextIncluded, ...toAdd]
        }
        break
      }
      case "exclude": {
        if (anyIncluded) {
          nextIncluded = nextIncluded.filter(t => !domains.includes(t))
        }
        const toExclude = domains.filter(d => !excludeTrackerSet.has(d))
        if (toExclude.length > 0) {
          nextExcluded = [...nextExcluded, ...toExclude]
        }
        break
      }
      case "neutral": {
        if (anyIncluded) {
          nextIncluded = nextIncluded.filter(t => !domains.includes(t))
        }
        if (anyExcluded) {
          nextExcluded = nextExcluded.filter(t => !domains.includes(t))
        }
        break
      }
    }

    if (nextIncluded === selectedFilters.trackers && nextExcluded === selectedFilters.excludeTrackers) {
      return
    }

    applyFilterChange({
      ...selectedFilters,
      trackers: nextIncluded,
      excludeTrackers: nextExcluded,
    })
  }, [applyFilterChange, excludeTrackerSet, includeTrackerSet, selectedFilters])

  const getCheckboxVisualState = useCallback((state: "include" | "exclude" | "neutral"): boolean | "indeterminate" => {
    if (state === "include") return true
    if (state === "exclude") return "indeterminate"
    return false
  }, [])

  const tagsForDisplay = useMemo(() => {
    if (showHiddenTags) return tags
    const activelyFilteredTags = tags.filter(tag => getTagState(tag) !== "neutral")
    const combined = new Set([...tagPartition.nonEmpty, ...activelyFilteredTags])
    return Array.from(combined)
  }, [showHiddenTags, tags, tagPartition.nonEmpty, getTagState])

  const categoryEntriesForDisplay = useMemo(() => {
    if (showHiddenCategories) return categoryEntries
    const activelyFilteredEntries = categoryEntries.filter(([name]) => getCategoryState(name) !== "neutral")
    const combined = new Map([
      ...categoryPartition.nonEmpty.map(entry => [entry[0], entry] as const),
      ...activelyFilteredEntries.map(entry => [entry[0], entry] as const),
    ])
    return Array.from(combined.values())
  }, [showHiddenCategories, categoryEntries, categoryPartition.nonEmpty, getCategoryState])

  const categoriesForTree = useMemo(() => Object.fromEntries(categoryEntriesForDisplay), [categoryEntriesForDisplay])

  const statusOptionsForDisplay = useMemo(() => {
    if (showHiddenStatuses) return visibleTorrentStates
    const activelyFilteredStates = visibleTorrentStates.filter(state => getStatusState(state.value) !== "neutral")
    const combined = new Map([
      ...statusPartition.nonEmpty.map(state => [state.value, state] as const),
      ...activelyFilteredStates.map(state => [state.value, state] as const),
    ])
    return Array.from(combined.values())
  }, [showHiddenStatuses, visibleTorrentStates, statusPartition.nonEmpty, getStatusState])

  const handleStatusIncludeToggle = useCallback((status: string) => {
    const currentState = getStatusState(status)

    if (currentState === "include" || currentState === "exclude") {
      setStatusState(status, "neutral")
      return
    }

    setStatusState(status, "include")
  }, [getStatusState, setStatusState])

  const handleStatusExcludeToggle = useCallback((status: string) => {
    const currentState = getStatusState(status)
    const nextState = currentState === "exclude" ? "neutral" : "exclude"
    setStatusState(status, nextState)
  }, [getStatusState, setStatusState])

  const handleStatusCheckboxChange = useCallback((status: string) => {
    const key = makeToggleKey("status", status)
    if (skipNextToggleRef.current === key) {
      skipNextToggleRef.current = null
      return
    }

    skipNextToggleRef.current = null
    handleStatusIncludeToggle(status)
  }, [handleStatusIncludeToggle, makeToggleKey])

  const handleStatusPointerDown = useCallback((event: React.PointerEvent<HTMLElement>, status: string) => {
    if (event.button !== 0) {
      skipNextToggleRef.current = null
      cancelLongPress()
      return
    }

    if (event.metaKey || event.ctrlKey) {
      event.preventDefault()
      event.stopPropagation()
      skipNextToggleRef.current = makeToggleKey("status", status)
      handleStatusExcludeToggle(status)
      cancelLongPress()
      return
    }

    skipNextToggleRef.current = null

    const pointerType = event.pointerType
    const isTouchLike =
      pointerType === "touch" ||
      pointerType === "pen" ||
      (pointerType !== "mouse" && isMobile)

    if (isTouchLike) {
      const key = makeToggleKey("status", status)
      scheduleLongPressExclude(key, () => handleStatusExcludeToggle(status))
    } else {
      cancelLongPress()
    }
  }, [cancelLongPress, handleStatusExcludeToggle, isMobile, makeToggleKey, scheduleLongPressExclude])

  const handlePointerLeave = useCallback((event: React.PointerEvent<HTMLElement>) => {
    const pointerType = event.pointerType
    if (pointerType === "mouse") {
      return
    }
    cancelLongPress()
  }, [cancelLongPress])

  const handleCategoryIncludeToggle = useCallback((category: string) => {
    const currentState = getCategoryState(category)

    if (currentState === "include" || currentState === "exclude") {
      setCategoryState(category, "neutral")
      return
    }

    setCategoryState(category, "include")
  }, [getCategoryState, setCategoryState])

  const handleCategoryExcludeToggle = useCallback((category: string) => {
    const currentState = getCategoryState(category)
    const nextState = currentState === "exclude" ? "neutral" : "exclude"
    setCategoryState(category, nextState)
  }, [getCategoryState, setCategoryState])

  const handleCategoryCheckboxChange = useCallback((category: string) => {
    const key = makeToggleKey("category", category)
    if (skipNextToggleRef.current === key) {
      skipNextToggleRef.current = null
      return
    }

    skipNextToggleRef.current = null
    handleCategoryIncludeToggle(category)
  }, [handleCategoryIncludeToggle, makeToggleKey])

  const handleCategoryPointerDown = useCallback((event: React.PointerEvent<HTMLElement>, category: string) => {
    if (event.button !== 0) {
      skipNextToggleRef.current = null
      cancelLongPress()
      return
    }

    if (event.metaKey || event.ctrlKey) {
      event.preventDefault()
      event.stopPropagation()
      skipNextToggleRef.current = makeToggleKey("category", category)
      handleCategoryExcludeToggle(category)
      cancelLongPress()
      return
    }

    skipNextToggleRef.current = null

    const pointerType = event.pointerType
    const isTouchLike =
      pointerType === "touch" ||
      pointerType === "pen" ||
      (pointerType !== "mouse" && isMobile)

    if (isTouchLike) {
      const key = makeToggleKey("category", category)
      scheduleLongPressExclude(key, () => handleCategoryExcludeToggle(category))
    } else {
      cancelLongPress()
    }
  }, [cancelLongPress, handleCategoryExcludeToggle, isMobile, makeToggleKey, scheduleLongPressExclude])

  const handleTagIncludeToggle = useCallback((tag: string) => {
    const currentState = getTagState(tag)

    if (currentState === "include" || currentState === "exclude") {
      setTagState(tag, "neutral")
      return
    }

    setTagState(tag, "include")
  }, [getTagState, setTagState])

  const handleTagExcludeToggle = useCallback((tag: string) => {
    const currentState = getTagState(tag)
    const nextState = currentState === "exclude" ? "neutral" : "exclude"
    setTagState(tag, nextState)
  }, [getTagState, setTagState])

  const handleTagCheckboxChange = useCallback((tag: string) => {
    const key = makeToggleKey("tag", tag)
    if (skipNextToggleRef.current === key) {
      skipNextToggleRef.current = null
      return
    }

    skipNextToggleRef.current = null
    handleTagIncludeToggle(tag)
  }, [handleTagIncludeToggle, makeToggleKey])

  const handleTagPointerDown = useCallback((event: React.PointerEvent<HTMLElement>, tag: string) => {
    if (event.button !== 0) {
      skipNextToggleRef.current = null
      cancelLongPress()
      return
    }

    if (event.metaKey || event.ctrlKey) {
      event.preventDefault()
      event.stopPropagation()
      skipNextToggleRef.current = makeToggleKey("tag", tag)
      handleTagExcludeToggle(tag)
      cancelLongPress()
      return
    }

    skipNextToggleRef.current = null

    const pointerType = event.pointerType
    const isTouchLike =
      pointerType === "touch" ||
      pointerType === "pen" ||
      (pointerType !== "mouse" && isMobile)

    if (isTouchLike) {
      const key = makeToggleKey("tag", tag)
      scheduleLongPressExclude(key, () => handleTagExcludeToggle(tag))
    } else {
      cancelLongPress()
    }
  }, [cancelLongPress, handleTagExcludeToggle, isMobile, makeToggleKey, scheduleLongPressExclude])

  const handleTrackerIncludeToggle = useCallback((tracker: string) => {
    const currentState = getTrackerState(tracker)

    if (currentState === "include" || currentState === "exclude") {
      setTrackerState(tracker, "neutral")
      return
    }

    setTrackerState(tracker, "include")
  }, [getTrackerState, setTrackerState])

  const handleTrackerExcludeToggle = useCallback((tracker: string) => {
    const currentState = getTrackerState(tracker)
    const nextState = currentState === "exclude" ? "neutral" : "exclude"
    setTrackerState(tracker, nextState)
  }, [getTrackerState, setTrackerState])

  const handleTrackerCheckboxChange = useCallback((tracker: string) => {
    const key = makeToggleKey("tracker", tracker)
    if (skipNextToggleRef.current === key) {
      skipNextToggleRef.current = null
      return
    }

    skipNextToggleRef.current = null
    handleTrackerIncludeToggle(tracker)
  }, [handleTrackerIncludeToggle, makeToggleKey])

  const handleTrackerPointerDown = useCallback((event: React.PointerEvent<HTMLElement>, tracker: string) => {
    if (event.button !== 0) {
      skipNextToggleRef.current = null
      cancelLongPress()
      return
    }

    if (event.metaKey || event.ctrlKey) {
      event.preventDefault()
      event.stopPropagation()
      skipNextToggleRef.current = makeToggleKey("tracker", tracker)
      handleTrackerExcludeToggle(tracker)
      cancelLongPress()
      return
    }

    skipNextToggleRef.current = null

    const pointerType = event.pointerType
    const isTouchLike =
      pointerType === "touch" ||
      pointerType === "pen" ||
      (pointerType !== "mouse" && isMobile)

    if (isTouchLike) {
      const key = makeToggleKey("tracker", tracker)
      scheduleLongPressExclude(key, () => handleTrackerExcludeToggle(tracker))
    } else {
      cancelLongPress()
    }
  }, [cancelLongPress, handleTrackerExcludeToggle, isMobile, makeToggleKey, scheduleLongPressExclude])

  const handleTrackerGroupIncludeToggle = useCallback((domains: string[]) => {
    const currentState = getTrackerGroupState(domains)

    if (currentState === "include" || currentState === "exclude") {
      setTrackerGroupState(domains, "neutral")
      return
    }

    setTrackerGroupState(domains, "include")
  }, [getTrackerGroupState, setTrackerGroupState])

  const handleTrackerGroupExcludeToggle = useCallback((domains: string[]) => {
    const currentState = getTrackerGroupState(domains)
    const nextState = currentState === "exclude" ? "neutral" : "exclude"
    setTrackerGroupState(domains, nextState)
  }, [getTrackerGroupState, setTrackerGroupState])

  const handleTrackerGroupCheckboxChange = useCallback((domains: string[], key: string) => {
    const toggleKey = makeToggleKey("tracker", key)
    if (skipNextToggleRef.current === toggleKey) {
      skipNextToggleRef.current = null
      return
    }

    skipNextToggleRef.current = null
    handleTrackerGroupIncludeToggle(domains)
  }, [handleTrackerGroupIncludeToggle, makeToggleKey])

  const handleTrackerGroupPointerDown = useCallback((event: React.PointerEvent<HTMLElement>, domains: string[], key: string) => {
    if (event.button !== 0) {
      skipNextToggleRef.current = null
      cancelLongPress()
      return
    }

    if (event.metaKey || event.ctrlKey) {
      event.preventDefault()
      event.stopPropagation()
      skipNextToggleRef.current = makeToggleKey("tracker", key)
      handleTrackerGroupExcludeToggle(domains)
      cancelLongPress()
      return
    }

    skipNextToggleRef.current = null

    const pointerType = event.pointerType
    const isTouchLike =
      pointerType === "touch" ||
      pointerType === "pen" ||
      (pointerType !== "mouse" && isMobile)

    if (isTouchLike) {
      const toggleKey = makeToggleKey("tracker", key)
      scheduleLongPressExclude(toggleKey, () => handleTrackerGroupExcludeToggle(domains))
    } else {
      cancelLongPress()
    }
  }, [cancelLongPress, handleTrackerGroupExcludeToggle, isMobile, makeToggleKey, scheduleLongPressExclude])

  const untaggedState = getTagState("")
  const uncategorizedState = getCategoryState("")
  const noTrackerState = getTrackerState("")

  const filteredCategories = useMemo(() => {
    if (!debouncedCategorySearch) {
      return categoryEntriesForDisplay
    }

    const searchLower = debouncedCategorySearch.toLowerCase()
    return categoryEntriesForDisplay.filter(([name]) =>
      incognito.category(name).toLowerCase().includes(searchLower)
    )
  }, [categoryEntriesForDisplay, debouncedCategorySearch, incognito])

  const hiddenCategorySearchMatches = useMemo(() => {
    if (showHiddenCategories || !debouncedCategorySearch) {
      return 0
    }

    const searchLower = debouncedCategorySearch.toLowerCase()
    return categoryPartition.empty.filter(([name]) =>
      incognito.category(name).toLowerCase().includes(searchLower)
    ).length
  }, [categoryPartition.empty, debouncedCategorySearch, incognito, showHiddenCategories])

  const filteredTags = useMemo(() => {
    if (!debouncedTagSearch) {
      return tagsForDisplay
    }

    const searchLower = debouncedTagSearch.toLowerCase()
    return tagsForDisplay.filter(tag =>
      incognito.tag(tag).toLowerCase().includes(searchLower)
    )
  }, [tagsForDisplay, debouncedTagSearch, incognito])

  const hiddenTagSearchMatches = useMemo(() => {
    if (showHiddenTags || !debouncedTagSearch) {
      return 0
    }

    const searchLower = debouncedTagSearch.toLowerCase()
    return tagPartition.empty.filter(tag =>
      incognito.tag(tag).toLowerCase().includes(searchLower)
    ).length
  }, [debouncedTagSearch, incognito, showHiddenTags, tagPartition.empty])

  const filteredProcessedTrackers = useMemo(() => {
    if (!debouncedTrackerSearch) {
      return processedTrackers
    }

    const searchLower = debouncedTrackerSearch.toLowerCase()
    return processedTrackers.filter(tracker =>
      incognito.tracker(tracker.displayName).toLowerCase().includes(searchLower) ||
      tracker.domains.some(d => incognito.tracker(d).toLowerCase().includes(searchLower))
    )
  }, [processedTrackers, debouncedTrackerSearch, incognito])

  const nonEmptyFilteredProcessedTrackers = useMemo(() => {
    return filteredProcessedTrackers.filter(tracker => tracker.key !== "")
  }, [filteredProcessedTrackers])

  const denseItemHeight = viewMode === "dense" ? 26 : 36
  const accordionTriggerClass = viewMode === "dense" ? "px-2 py-1" : "px-3 py-2"
  const accordionContentClass = viewMode === "dense" ? "px-2 pb-1" : "px-3 pb-2"
  const filterItemClass = viewMode === "dense" ? "px-1.5 py-0.5" : "px-2 py-1.5"
  const filterRowClass = "grid grid-cols-[auto_minmax(0,1fr)_auto] items-center gap-2"
  const filterRowWithIconClass = "grid grid-cols-[auto_auto_minmax(0,1fr)_auto] items-center gap-2"

  const categoryVirtualizer = useVirtualizer({
    count: filteredCategories.length,
    getScrollElement: () => categoryListRef.current,
    estimateSize: () => denseItemHeight,
    overscan: 10,
  })

  const tagVirtualizer = useVirtualizer({
    count: filteredTags.length,
    getScrollElement: () => tagListRef.current,
    estimateSize: () => denseItemHeight,
    overscan: 10,
  })

  const trackerVirtualizer = useVirtualizer({
    count: nonEmptyFilteredProcessedTrackers.length,
    getScrollElement: () => trackerListRef.current,
    estimateSize: () => denseItemHeight,
    overscan: 10,
  })

  useEffect(() => {
    categoryVirtualizer.measure()
    tagVirtualizer.measure()
    trackerVirtualizer.measure()
    // eslint-disable-next-line react-hooks/exhaustive-deps -- Virtualizers are stable refs, only re-measure on viewMode change
  }, [viewMode])

  const clearStatusFilter = () => {
    applyFilterChange({
      ...selectedFilters,
      status: [],
      excludeStatus: [],
    })
  }

  const clearCategoriesFilter = () => {
    applyFilterChange({
      ...selectedFilters,
      categories: [],
      excludeCategories: [],
    })
  }

  const clearTrackersFilter = () => {
    applyFilterChange({
      ...selectedFilters,
      trackers: [],
      excludeTrackers: [],
    })
  }
  const clearTagsFilter = () => {
    applyFilterChange({
      ...selectedFilters,
      tags: [],
      excludeTags: [],
    })
  }

  const clearCustomFilter = () => {
    applyFilterChange({
      ...selectedFilters,
      expr: undefined,
    })
  }

  const handleToggleCollapse = useCallback((categoryName: string) => {
    setCollapsedCategories((prev) => {
      const next = new Set(prev)
      if (next.has(categoryName)) {
        next.delete(categoryName)
      } else {
        next.add(categoryName)
      }
      return next
    })
  }, [setCollapsedCategories])

  const prevAllowSubcategories = useRef<boolean | null>(null)

  useEffect(() => {
    if (prevAllowSubcategories.current === true && !allowSubcategories) {
      setCollapsedCategories(new Set())
    }
    prevAllowSubcategories.current = allowSubcategories
  }, [allowSubcategories, setCollapsedCategories])

  useEffect(() => {
    if (isStaleData || !subcategoriesEnabled || collapsedCategories.size === 0) return
    if (Object.keys(categories).length === 0) return

    const validCategoryNames = new Set(Object.keys(categories))
    const hasStaleCategories = Array.from(collapsedCategories).some(
      cat => !validCategoryNames.has(cat)
    )

    if (hasStaleCategories) {
      setCollapsedCategories(prev => {
        const filtered = new Set<string>()
        prev.forEach(cat => {
          if (validCategoryNames.has(cat)) {
            filtered.add(cat)
          }
        })
        return filtered
      })
    }
  }, [categories, collapsedCategories, isStaleData, subcategoriesEnabled, setCollapsedCategories])

  const hasActiveFilters = hasSidebarFilters(selectedFilters)

  if (isConcreteInstanceScope && !isInstanceActive) {
    return (
      <div {...themeArea("filter-sidebar")} className={cn("flex h-full items-center justify-center text-center text-sm text-muted-foreground px-4", className)}>
        {t("filterSidebar.instanceDisabled")}
      </div>
    )
  }

  const sidebarMaxWidth = viewMode === "dense" ? "xl:max-w-[260px]" : "xl:max-w-xs"
  const forcedContentClass = forcedSection ? "p-0" : accordionContentClass
  const forcedTriggerClass = cn(accordionTriggerClass, "hover:no-underline", forcedSection && "hidden")

  return (
    <div
      {...themeArea("filter-sidebar")}
      className={cn(
        "flex h-full w-full flex-col",
        !embedded && `${sidebarMaxWidth} xl:flex-shrink-0 xl:border-r xl:bg-muted/10`,
        isStaleData && "opacity-60 animate-stale",
        className
      )}
    >
      {headerActions && !forcedSection && (
        <div
          className={cn(
            "flex shrink-0 flex-col gap-1 border-b border-border/60",
            viewMode === "dense" ? "px-3 py-1.5" : "px-4 py-2.5"
          )}
        >
          <div className="flex items-center justify-between gap-1">
            <div className="flex min-w-0 items-center gap-1.5">
              <h3 className="truncate text-sm font-semibold">{t("filterSidebar.title")}</h3>
              <Tooltip>
                <TooltipTrigger
                  className="shrink-0 text-muted-foreground hover:text-foreground"
                  aria-label={t("filterSidebar.filterSelectionTips")}
                >
                  <Info className="size-3.5" />
                </TooltipTrigger>
                <TooltipContent side="bottom" align="start" className="max-w-[220px]">
                  {t("filterSidebar.filterTips")}
                </TooltipContent>
              </Tooltip>
              {isStaleData && <LoadingNote pulse className="text-xs text-muted-foreground">{t("filterSidebar.loading")}</LoadingNote>}
            </div>
            <div className="flex shrink-0 items-center gap-0.5">{headerActions}</div>
          </div>
          <div className="flex items-center justify-end empty:hidden">
            <FilterClearButton instanceId={instanceId} />
          </div>
        </div>
      )}
      <ScrollArea className={cn("flex-1 overscroll-contain select-none", headerActions || forcedSection ? "min-h-0" : "h-full")}>
        <div className={forcedSection ? "p-2" : viewMode === "dense" ? "px-3 py-2" : "p-4"}>
          {!headerActions && !forcedSection && (
            <div className={cn("flex items-center justify-between", viewMode === "dense" ? "mb-2" : "mb-4")}>
              <div className="flex items-center gap-2 min-w-0">
                <h3 className="font-semibold">{t("filterSidebar.title")}</h3>
                <Tooltip>
                  <TooltipTrigger
                    className="text-muted-foreground hover:text-foreground"
                    aria-label={t("filterSidebar.filterSelectionTips")}
                  >
                    <Info className="h-4 w-4" />
                  </TooltipTrigger>
                  <TooltipContent side="bottom" align="start" className="max-w-[220px]">
                    {t("filterSidebar.filterTips")}
                  </TooltipContent>
                </Tooltip>
                {isStaleData && <LoadingNote pulse className="text-xs text-muted-foreground">{t("filterSidebar.loading")}</LoadingNote>}
              </div>
              <FilterClearButton instanceId={instanceId} />
            </div>
          )}

          {isMobile && (
            <div className="flex items-center justify-between p-3 mb-4 bg-muted/20 rounded-lg">
              <div className="flex flex-col gap-1">
                <span className="text-sm font-medium">{t("filterSidebar.viewMode")}</span>
                <span className="text-xs text-muted-foreground">
                  {viewMode === "normal" ? t("filterSidebar.viewModeFullCards") : viewMode === "compact" ? t("filterSidebar.viewModeCompactCards") : t("filterSidebar.viewModeUltraCompact")}
                </span>
              </div>
              <button
                onClick={cycleViewMode}
                className="px-3 py-1 text-xs font-medium rounded border bg-background hover:bg-muted"
              >
                {viewMode === "normal" ? t("filterSidebar.viewModeNormal") : viewMode === "compact" ? t("filterSidebar.viewModeCompact") : t("filterSidebar.viewModeUltra")}
              </button>
            </div>
          )}

          <Accordion
            type="multiple"
            value={forcedSection ? [forcedSection] : expandedItems}
            onValueChange={forcedSection ? undefined : setExpandedItems}
            className={viewMode === "dense" ? "space-y-1" : "space-y-2"}
          >
            {(!forcedSection || forcedSection === "views") && (
              <FilterViewsSection
                selectedFilters={selectedFilters}
                onApply={applyFilterChange}
                hasActiveFilters={hasActiveFilters}
                accordionItemClassName={forcedSection ? "border-0 rounded-none" : "border rounded-lg"}
                triggerClassName={forcedSection ? "hidden" : accordionTriggerClass}
                contentClassName={forcedContentClass}
                itemClassName={filterItemClass}
              />
            )}

            {selectedFilters.expr && (
              <AccordionItem value="custom" className={cn(forcedSection ? "border-0 rounded-none" : "border rounded-lg", forcedSection && forcedSection !== "custom" && "hidden")}>
                <AccordionTrigger className={forcedTriggerClass}>
                  <div className="flex items-center justify-between w-full">
                    <div className="flex items-center gap-2">
                      <GitBranch className="h-4 w-4" />
                      <span className="text-sm font-medium">{t("filterSidebar.customFilter")}</span>
                    </div>
                    <FilterBadge
                      count={1}
                      onClick={clearCustomFilter}
                    />
                  </div>
                </AccordionTrigger>
                <AccordionContent className={forcedContentClass}>
                  <div className="text-xs text-muted-foreground font-mono bg-muted/50 p-2 rounded break-all">
                    {selectedFilters.expr}
                  </div>
                  <div className="text-xs text-muted-foreground mt-2">
                    {t("filterSidebar.customFilterHelp")}
                  </div>
                </AccordionContent>
              </AccordionItem>
            )}

            <AccordionItem value="status" className={cn(forcedSection ? "border-0 rounded-none" : "border rounded-lg", forcedSection && forcedSection !== "status" && "hidden")}>
              <AccordionTrigger className={forcedTriggerClass}>
                <div className="flex items-center justify-between w-full">
                  <span className="text-sm font-medium">{t("filterSidebar.status")}</span>
                  {selectedFilters.status.length + selectedFilters.excludeStatus.length > 0 && (
                    <FilterBadge
                      count={selectedFilters.status.length + selectedFilters.excludeStatus.length}
                      onClick={clearStatusFilter}
                    />
                  )}
                </div>
              </AccordionTrigger>
              <AccordionContent className={forcedContentClass}>
                <div className="flex flex-col">
                  {hiddenStatusCount > 0 && (
                    <button
                      type="button"
                      className={cn("flex items-center gap-1.5 self-start text-xs text-muted-foreground hover:text-foreground hover:bg-muted/50 rounded mb-1 transition-colors", filterItemClass)}
                      onClick={() => setShowHiddenStatuses((prev) => !prev)}
                    >
                      {showHiddenStatuses ? (
                        <>
                          <ListChevronsDownUp className="h-3.5 w-3.5" />
                          <span>{t("filterSidebar.hideEmpty")}</span>
                        </>
                      ) : (
                        <>
                          <ListChevronsUpDown className="h-3.5 w-3.5" />
                          <span>{t("filterSidebar.showEmptyCount", { count: hiddenStatusCount })}</span>
                        </>
                      )}
                    </button>
                  )}

                  {statusOptionsForDisplay.length === 0 && hiddenStatusCount > 0 && !showHiddenStatuses && (
                    <div className="text-xs text-muted-foreground px-2 py-3 text-center italic">
                      {t("filterSidebar.allStatusesEmpty")}
                    </div>
                  )}

                  {statusOptionsForDisplay.map((state) => {
                    const statusState = getStatusState(state.value)
                    const isCrossSeed = state.value === "cross-seeds"

                    const statusItem = (
                      <label
                        key={state.value}
                        className={cn(
                          filterRowClass,
                          "rounded w-full min-w-0",
                          filterItemClass,
                          isCrossSeed && statusState === "neutral" ? "cursor-default" : "cursor-pointer",
                          statusState === "exclude"? "bg-destructive/10 text-destructive hover:bg-destructive/15": isCrossSeed && statusState === "neutral" ? "" : "hover:bg-muted"
                        )}
                        onPointerDown={isCrossSeed && statusState === "neutral" ? undefined : (event) => handleStatusPointerDown(event, state.value)}
                        onPointerLeave={isCrossSeed && statusState === "neutral" ? undefined : handlePointerLeave}
                      >
                        <Checkbox
                          checked={getCheckboxVisualState(statusState)}
                          onCheckedChange={isCrossSeed && statusState === "neutral" ? undefined : () => handleStatusCheckboxChange(state.value)}
                          disabled={isCrossSeed && statusState === "neutral"}
                        />
                        <span
                          className={cn(
                            "text-sm flex-1 min-w-0 flex items-center gap-2",
                            statusState === "exclude" ? "text-destructive" : undefined,
                            isCrossSeed && statusState === "neutral" ? "text-muted-foreground" : undefined
                          )}
                        >
                          <state.icon className="h-4 w-4 shrink-0" />
                          <span className="truncate">{t(state.labelKey)}</span>
                        </span>
                        <span
                          className={cn(
                            "text-xs tabular-nums shrink-0",
                            statusState === "exclude" ? "text-destructive" : "text-muted-foreground"
                          )}
                        >
                          {isCrossSeed ? (statusState === "include" ? getDisplayCount("filtered") : "") : getDisplayCount(`status:${state.value}`)}
                        </span>
                      </label>
                    )

                    if (isCrossSeed) {
                      return (
                        <Tooltip key={state.value}>
                          <TooltipTrigger asChild>
                            {statusItem}
                          </TooltipTrigger>
                          <TooltipContent side="right" className="max-w-[250px]">
                            {t("filterSidebar.crossSeedFilterActive")}
                          </TooltipContent>
                        </Tooltip>
                      )
                    }

                    return statusItem
                  })}
                </div>
              </AccordionContent>
            </AccordionItem>

            <AccordionItem value="categories" className={cn(forcedSection ? "border-0 rounded-none" : "border rounded-lg", forcedSection && forcedSection !== "categories" && "hidden")}>
              <AccordionTrigger className={forcedTriggerClass}>
                <div className="flex items-center justify-between w-full">
                  <span className="text-sm font-medium">{t("filterSidebar.categories")}</span>
                  {selectedFilters.categories.length + selectedFilters.excludeCategories.length > 0 && (
                    <FilterBadge
                      count={selectedFilters.categories.length + selectedFilters.excludeCategories.length}
                      onClick={clearCategoriesFilter}
                    />
                  )}
                </div>
              </AccordionTrigger>
              <AccordionContent inert={isStaleData} className={forcedContentClass}>
                <div className="flex flex-col gap-0">
                  <div className={cn("flex items-center gap-1.5 text-xs text-muted-foreground", filterItemClass)}>
                    <Tooltip disabled={!isReadOnly}>
                      <TooltipTrigger asChild>
                        <span className={cn("inline-flex", isReadOnly && "cursor-not-allowed")} tabIndex={isReadOnly ? 0 : undefined}>
                          <button
                            className={cn("flex items-center gap-1.5 transition-colors", isReadOnly ? "pointer-events-none opacity-60" : "hover:text-foreground")}
                            disabled={isReadOnly}
                            onClick={management.openCreateCategory}
                          >
                            <Plus className="h-3 w-3" />
                            <span>{t("filterSidebar.createCategory")}</span>
                          </button>
                        </span>
                      </TooltipTrigger>
                      <TooltipContent>{t("filterSidebar.unavailableUnifiedView")}</TooltipContent>
                    </Tooltip>
                    {hiddenCategoryCount > 0 && (
                      <>
                        <span className="text-muted-foreground/40">•</span>
                        <button
                          type="button"
                          className="flex items-center gap-1.5 hover:text-foreground transition-colors"
                          onClick={() => setShowHiddenCategories((prev) => !prev)}
                        >
                          {showHiddenCategories ? (
                            <>
                              <ListChevronsDownUp className="h-3.5 w-3.5" />
                              <span>{t("filterSidebar.hideEmpty")}</span>
                            </>
                          ) : (
                            <>
                              <ListChevronsUpDown className="h-3.5 w-3.5" />
                              <span>{t("filterSidebar.showEmptyCount", { count: hiddenCategoryCount })}</span>
                            </>
                          )}
                        </button>
                      </>
                    )}
                  </div>

                  <div className={viewMode === "dense" ? "mb-1" : "mb-2"}>
                    <SearchInput
                      placeholder={t("filterSidebar.searchCategories")}
                      value={categorySearch}
                      onChange={(e) => setCategorySearch(e.target.value)}
                      onClear={() => setCategorySearch("")}
                      className="h-7 text-xs"
                    />
                  </div>

                  {!allowSubcategories && (getRawCount("category:") > 0 || uncategorizedState !== "neutral") && (
                    <label
                      className={cn(
                        filterRowClass,
                        "rounded cursor-pointer w-full min-w-0",
                        filterItemClass,
                        uncategorizedState === "exclude"? "bg-destructive/10 text-destructive hover:bg-destructive/15": "hover:bg-muted"
                      )}
                      onPointerDown={(event) => handleCategoryPointerDown(event, "")}
                      onPointerLeave={handlePointerLeave}
                    >
                      <Checkbox
                        checked={getCheckboxVisualState(uncategorizedState)}
                        onCheckedChange={() => handleCategoryCheckboxChange("")}
                        className="rounded border-input"
                      />
                      <span
                        className={cn(
                          "text-sm flex-1 min-w-0 italic truncate",
                          uncategorizedState === "exclude" ? "text-destructive" : "text-muted-foreground"
                        )}
                      >
                        {t("filterSidebar.uncategorized")}
                      </span>
                      <Tooltip>
                        <TooltipTrigger asChild openOnTap>
                          <span
                            className={cn(
                              "text-xs tabular-nums shrink-0",
                              uncategorizedState === "exclude" ? "text-destructive" : "text-muted-foreground"
                            )}
                          >
                            {getDisplayCount("category:")}
                          </span>
                        </TooltipTrigger>
                        {getCategorySize("") && (
                          <TooltipContent side="right">
                            {getCategorySize("")}
                          </TooltipContent>
                        )}
                      </Tooltip>
                    </label>
                  )}

                  {!hasReceivedCategoriesData && <SidebarListPlaceholder label={t("filterSidebar.loadingCategories")} />}

                  {hasReceivedCategoriesData && debouncedCategorySearch && filteredCategories.length === 0 && (
                    <div className="text-xs text-muted-foreground px-2 py-3 text-center italic">
                      {!showHiddenCategories && hiddenCategorySearchMatches > 0? t("filterSidebar.allCategoriesEmpty"): t("filterSidebar.noCategoriesFound", { query: debouncedCategorySearch })}
                    </div>
                  )}

                  {hasReceivedCategoriesData && !debouncedCategorySearch && categoryEntries.length === 0 && (
                    <div className="text-xs text-muted-foreground px-2 py-3 text-center italic">
                      {t("filterSidebar.noCategoriesAvailable")}
                    </div>
                  )}

                  {hasReceivedCategoriesData && !debouncedCategorySearch && categoryEntries.length > 0 && filteredCategories.length === 0 && hiddenCategoryCount > 0 && !showHiddenCategories && (
                    <div className="text-xs text-muted-foreground px-2 py-3 text-center italic">
                      {t("filterSidebar.allCategoriesEmpty")}
                    </div>
                  )}

                  {allowSubcategories ? (
                    <CategoryTree
                      categories={categoriesForTree}
                      counts={torrentCounts ?? {}}
                      readOnly={isReadOnly}
                      useSubcategories={allowSubcategories}
                      collapsedCategories={collapsedCategories}
                      onToggleCollapse={handleToggleCollapse}
                      searchTerm={debouncedCategorySearch}
                      getCategoryState={getCategoryState}
                      getCheckboxState={getCheckboxVisualState}
                      onCategoryCheckboxChange={handleCategoryCheckboxChange}
                      onCategoryPointerDown={handleCategoryPointerDown}
                      onCategoryPointerLeave={handlePointerLeave}
                      onCreateSubcategory={management.openCreateSubcategory}
                      onEditCategory={management.openEditCategoryByName}
                      onDeleteCategory={management.openDeleteCategory}
                      onRemoveEmptyCategories={management.openRemoveEmptyCategories}
                      hasEmptyCategories={management.hasEmptyCategories}
                      syntheticCategories={syntheticCategorySet}
                      getCategoryCount={getCategoryCountForTree}
                      getCategorySize={getCategorySize}
                      viewMode={viewMode}
                    />
                  ) : filteredCategories.length > VIRTUAL_THRESHOLD ? (
                    <div ref={categoryListRef} className="max-h-96 overflow-auto">
                      <div
                        className="relative"
                        style={{ height: `${categoryVirtualizer.getTotalSize()}px` }}
                      >
                        {categoryVirtualizer.getVirtualItems().map((virtualRow) => {
                          const [name] = filteredCategories[virtualRow.index] || [""]
                          if (!name) return null
                          const categoryState = getCategoryState(name)
                          const indentLevel = allowSubcategories ? Math.max(0, name.split("/").length - 1) : 0
                          const displayName = incognito.on ? incognito.category(name) : allowSubcategories ? (name.split("/").pop() ?? name) : name
                          const isSynthetic = syntheticCategorySet.has(name)

                          return (
                            <div
                              key={virtualRow.key}
                              data-index={virtualRow.index}
                              ref={categoryVirtualizer.measureElement}
                              style={{
                                position: "absolute",
                                top: 0,
                                left: 0,
                                width: "100%",
                                transform: `translateY(${virtualRow.start}px)`,
                              }}
                            >
                              <CategoryItemContextMenu
                                management={management}
                                name={name}
                                allowSubcategories={allowSubcategories}
                                isSynthetic={isSynthetic}
                              >
                                <label
                                  className={cn(
                                    filterRowClass,
                                    "rounded cursor-pointer w-full min-w-0",
                                    filterItemClass,
                                    categoryState === "exclude"? "bg-destructive/10 text-destructive hover:bg-destructive/15": "hover:bg-muted"
                                  )}
                                  onPointerDown={(event) => handleCategoryPointerDown(event, name)}
                                  onPointerLeave={handlePointerLeave}
                                >
                                  <Checkbox
                                    checked={getCheckboxVisualState(categoryState)}
                                    onCheckedChange={() => handleCategoryCheckboxChange(name)}
                                  />
                                  {allowSubcategories && indentLevel > 0 && (
                                    <span
                                      className="shrink-0"
                                      style={{ width: `${indentLevel * 12}px` }}
                                    />
                                  )}
                                  <TruncatedText
                                    className={cn(
                                      "text-sm flex-1 min-w-0",
                                      categoryState === "exclude" ? "text-destructive" : undefined
                                    )}
                                  >
                                    {displayName}
                                  </TruncatedText>
                                  <Tooltip>
                                    <TooltipTrigger asChild openOnTap>
                                      <span
                                        className={cn(
                                          "text-xs tabular-nums shrink-0",
                                          categoryState === "exclude" ? "text-destructive" : "text-muted-foreground"
                                        )}
                                      >
                                        {getDisplayCount(`category:${name}`)}
                                      </span>
                                    </TooltipTrigger>
                                    {getCategorySize(name) && (
                                      <TooltipContent side="right">
                                        {getCategorySize(name)}
                                      </TooltipContent>
                                    )}
                                  </Tooltip>
                                </label>
                              </CategoryItemContextMenu>
                            </div>
                          )
                        })}
                      </div>
                    </div>
                  ) : (
                    filteredCategories.map(([name]: [string, Category]) => {
                      const categoryState = getCategoryState(name)
                      const indentLevel = allowSubcategories ? Math.max(0, name.split("/").length - 1) : 0
                      const displayName = incognito.on ? incognito.category(name) : allowSubcategories ? (name.split("/").pop() ?? name) : name
                      const isSynthetic = syntheticCategorySet.has(name)
                      return (
                        <CategoryItemContextMenu
                          key={name}
                          management={management}
                          name={name}
                          allowSubcategories={allowSubcategories}
                          isSynthetic={isSynthetic}
                        >
                          <label
                            className={cn(
                              filterRowClass,
                              "rounded cursor-pointer w-full min-w-0",
                              filterItemClass,
                              categoryState === "exclude"? "bg-destructive/10 text-destructive hover:bg-destructive/15": "hover:bg-muted"
                            )}
                            onPointerDown={(event) => handleCategoryPointerDown(event, name)}
                            onPointerLeave={handlePointerLeave}
                          >
                            <Checkbox
                              checked={getCheckboxVisualState(categoryState)}
                              onCheckedChange={() => handleCategoryCheckboxChange(name)}
                            />
                            {allowSubcategories && indentLevel > 0 && (
                              <span
                                className="shrink-0"
                                style={{ width: `${indentLevel * 12}px` }}
                              />
                            )}
                            <TruncatedText
                              className={cn(
                                "text-sm flex-1 min-w-0",
                                categoryState === "exclude" ? "text-destructive" : undefined
                              )}
                            >
                              {displayName}
                            </TruncatedText>
                            <Tooltip>
                              <TooltipTrigger asChild openOnTap>
                                <span
                                  className={cn(
                                    "text-xs tabular-nums shrink-0",
                                    categoryState === "exclude" ? "text-destructive" : "text-muted-foreground"
                                  )}
                                >
                                  {getDisplayCount(`category:${name}`)}
                                </span>
                              </TooltipTrigger>
                              {getCategorySize(name) && (
                                <TooltipContent side="right">
                                  {getCategorySize(name)}
                                </TooltipContent>
                              )}
                            </Tooltip>
                          </label>
                        </CategoryItemContextMenu>
                      )
                    })
                  )}
                </div>
              </AccordionContent>
            </AccordionItem>

            <AccordionItem value="tags" className={cn(forcedSection ? "border-0 rounded-none" : "border rounded-lg", forcedSection && forcedSection !== "tags" && "hidden")}>
              <AccordionTrigger className={forcedTriggerClass}>
                <div className="flex items-center justify-between w-full">
                  <span className="text-sm font-medium">{t("filterSidebar.tags")}</span>
                  {selectedFilters.tags.length + selectedFilters.excludeTags.length > 0 && (
                    <FilterBadge
                      count={selectedFilters.tags.length + selectedFilters.excludeTags.length}
                      onClick={clearTagsFilter}
                    />
                  )}
                </div>
              </AccordionTrigger>
              <AccordionContent inert={isStaleData} className={forcedContentClass}>
                <div className="flex flex-col gap-0">
                  <div className={cn("flex items-center gap-1.5 text-xs text-muted-foreground", filterItemClass)}>
                    <Tooltip disabled={!isReadOnly}>
                      <TooltipTrigger asChild>
                        <span className={cn("inline-flex", isReadOnly && "cursor-not-allowed")} tabIndex={isReadOnly ? 0 : undefined}>
                          <button
                            className={cn("flex items-center gap-1.5 transition-colors", isReadOnly ? "pointer-events-none opacity-60" : "hover:text-foreground")}
                            disabled={isReadOnly}
                            onClick={management.openCreateTag}
                          >
                            <Plus className="h-3 w-3" />
                            <span>{t("filterSidebar.createTag")}</span>
                          </button>
                        </span>
                      </TooltipTrigger>
                      <TooltipContent>{t("filterSidebar.unavailableUnifiedView")}</TooltipContent>
                    </Tooltip>
                    {hiddenTagCount > 0 && (
                      <>
                        <span className="text-muted-foreground/40">•</span>
                        <button
                          type="button"
                          className="flex items-center gap-1.5 hover:text-foreground transition-colors"
                          onClick={() => setShowHiddenTags((prev) => !prev)}
                        >
                          {showHiddenTags ? (
                            <>
                              <ListChevronsDownUp className="h-3.5 w-3.5" />
                              <span>{t("filterSidebar.hideEmpty")}</span>
                            </>
                          ) : (
                            <>
                              <ListChevronsUpDown className="h-3.5 w-3.5" />
                              <span>{t("filterSidebar.showEmptyCount", { count: hiddenTagCount })}</span>
                            </>
                          )}
                        </button>
                      </>
                    )}
                  </div>

                  <div className={viewMode === "dense" ? "mb-1" : "mb-2"}>
                    <SearchInput
                      placeholder={t("filterSidebar.searchTags")}
                      value={tagSearch}
                      onChange={(e) => setTagSearch(e.target.value)}
                      onClear={() => setTagSearch("")}
                      className="h-7 text-xs"
                    />
                  </div>

                  {(getRawCount("tag:") > 0 || untaggedState !== "neutral") && (
                    <label
                      className={cn(
                        filterRowClass,
                        "rounded cursor-pointer w-full min-w-0",
                        filterItemClass,
                        untaggedState === "exclude" ? "bg-destructive/10 text-destructive hover:bg-destructive/15" : "hover:bg-muted"
                      )}
                      onPointerDown={(event) => handleTagPointerDown(event, "")}
                      onPointerLeave={handlePointerLeave}
                    >
                      <Checkbox
                        checked={getCheckboxVisualState(untaggedState)}
                        onCheckedChange={() => handleTagCheckboxChange("")}
                        className="rounded border-input"
                      />
                      <span
                        className={cn(
                          "text-sm flex-1 min-w-0 italic truncate",
                          untaggedState === "exclude" ? "text-destructive" : "text-muted-foreground"
                        )}
                      >
                        {t("filterSidebar.untagged")}
                      </span>
                      <Tooltip>
                        <TooltipTrigger asChild openOnTap>
                          <span
                            className={cn(
                              "text-xs tabular-nums shrink-0",
                              untaggedState === "exclude" ? "text-destructive" : "text-muted-foreground"
                            )}
                          >
                            {getDisplayCount("tag:")}
                          </span>
                        </TooltipTrigger>
                        {getTagSize("") && (
                          <TooltipContent side="right">
                            {getTagSize("")}
                          </TooltipContent>
                        )}
                      </Tooltip>
                    </label>
                  )}

                  {!hasReceivedTagsData && <SidebarListPlaceholder label={t("filterSidebar.loadingTags")} />}

                  {hasReceivedTagsData && debouncedTagSearch && filteredTags.length === 0 && (
                    <div className="text-xs text-muted-foreground px-2 py-3 text-center italic">
                      {!showHiddenTags && hiddenTagSearchMatches > 0? t("filterSidebar.allTagsEmpty"): t("filterSidebar.noTagsFound", { query: debouncedTagSearch })}
                    </div>
                  )}

                  {hasReceivedTagsData && !debouncedTagSearch && tags.length === 0 && (
                    <div className="text-xs text-muted-foreground px-2 py-3 text-center italic">
                      {t("filterSidebar.noTagsAvailable")}
                    </div>
                  )}

                  {hasReceivedTagsData && !debouncedTagSearch && tags.length > 0 && filteredTags.length === 0 && hiddenTagCount > 0 && !showHiddenTags && (
                    <div className="text-xs text-muted-foreground px-2 py-3 text-center italic">
                      {t("filterSidebar.allTagsEmpty")}
                    </div>
                  )}

                  {filteredTags.length > VIRTUAL_THRESHOLD ? (
                    <div ref={tagListRef} className="max-h-96 overflow-auto">
                      <div
                        className="relative"
                        style={{ height: `${tagVirtualizer.getTotalSize()}px` }}
                      >
                        {tagVirtualizer.getVirtualItems().map((virtualRow) => {
                          const tag = filteredTags[virtualRow.index]
                          if (!tag) return null
                          const tagState = getTagState(tag)

                          return (
                            <div
                              key={virtualRow.key}
                              data-index={virtualRow.index}
                              ref={tagVirtualizer.measureElement}
                              style={{
                                position: "absolute",
                                top: 0,
                                left: 0,
                                width: "100%",
                                transform: `translateY(${virtualRow.start}px)`,
                              }}
                            >
                              <TagItemContextMenu management={management} tag={tag}>
                                <label
                                  className={cn(
                                    filterRowClass,
                                    "rounded cursor-pointer w-full min-w-0",
                                    filterItemClass,
                                    tagState === "exclude"? "bg-destructive/10 text-destructive hover:bg-destructive/15": "hover:bg-muted"
                                  )}
                                  onPointerDown={(event) => handleTagPointerDown(event, tag)}
                                  onPointerLeave={handlePointerLeave}
                                >
                                  <Checkbox
                                    checked={getCheckboxVisualState(tagState)}
                                    onCheckedChange={() => handleTagCheckboxChange(tag)}
                                  />
                                  <TruncatedText
                                    className={cn(
                                      "text-sm flex-1 min-w-0",
                                      tagState === "exclude" ? "text-destructive" : undefined
                                    )}
                                  >
                                    {incognito.tag(tag)}
                                  </TruncatedText>
                                  <Tooltip>
                                    <TooltipTrigger asChild openOnTap>
                                      <span
                                        className={cn(
                                          "text-xs tabular-nums shrink-0",
                                          tagState === "exclude" ? "text-destructive" : "text-muted-foreground"
                                        )}
                                      >
                                        {getDisplayCount(`tag:${tag}`)}
                                      </span>
                                    </TooltipTrigger>
                                    {getTagSize(tag) && (
                                      <TooltipContent side="right">
                                        {getTagSize(tag)}
                                      </TooltipContent>
                                    )}
                                  </Tooltip>
                                </label>
                              </TagItemContextMenu>
                            </div>
                          )
                        })}
                      </div>
                    </div>
                  ) : (
                    filteredTags.map((tag: string) => {
                      const tagState = getTagState(tag)
                      return (
                        <TagItemContextMenu key={tag} management={management} tag={tag}>
                          <label
                            className={cn(
                              filterRowClass,
                              "rounded cursor-pointer w-full min-w-0",
                              filterItemClass,
                              tagState === "exclude"? "bg-destructive/10 text-destructive hover:bg-destructive/15": "hover:bg-muted"
                            )}
                            onPointerDown={(event) => handleTagPointerDown(event, tag)}
                            onPointerLeave={handlePointerLeave}
                          >
                            <Checkbox
                              checked={getCheckboxVisualState(tagState)}
                              onCheckedChange={() => handleTagCheckboxChange(tag)}
                            />
                            <TruncatedText
                              className={cn(
                                "text-sm flex-1 min-w-0",
                                tagState === "exclude" ? "text-destructive" : undefined
                              )}
                            >
                              {incognito.tag(tag)}
                            </TruncatedText>
                            <Tooltip>
                              <TooltipTrigger asChild openOnTap>
                                <span
                                  className={cn(
                                    "text-xs tabular-nums shrink-0",
                                    tagState === "exclude" ? "text-destructive" : "text-muted-foreground"
                                  )}
                                >
                                  {getDisplayCount(`tag:${tag}`)}
                                </span>
                              </TooltipTrigger>
                              {getTagSize(tag) && (
                                <TooltipContent side="right">
                                  {getTagSize(tag)}
                                </TooltipContent>
                              )}
                            </Tooltip>
                          </label>
                        </TagItemContextMenu>
                      )
                    })
                  )}
                </div>
              </AccordionContent>
            </AccordionItem>

            <AccordionItem value="trackers" className={cn(forcedSection ? "border-0 rounded-none" : "border rounded-lg last:border-b", forcedSection && forcedSection !== "trackers" && "hidden")}>
              <AccordionTrigger className={forcedTriggerClass}>
                <div className="flex items-center justify-between w-full">
                  <span className="text-sm font-medium">{t("filterSidebar.trackers")}</span>
                  {selectedFilters.trackers.length + selectedFilters.excludeTrackers.length > 0 && (
                    <FilterBadge
                      count={selectedFilters.trackers.length + selectedFilters.excludeTrackers.length}
                      onClick={clearTrackersFilter}
                    />
                  )}
                </div>
              </AccordionTrigger>
              <AccordionContent inert={isStaleData} className={forcedContentClass}>
                <div className="flex flex-col gap-0">
                  <div className={viewMode === "dense" ? "mb-1" : "mb-2"}>
                    <SearchInput
                      placeholder={t("filterSidebar.searchTrackers")}
                      value={trackerSearch}
                      onChange={(e) => setTrackerSearch(e.target.value)}
                      onClear={() => setTrackerSearch("")}
                      className="h-7 text-xs"
                    />
                  </div>

                  <label
                    className={cn(
                      filterRowClass,
                      "rounded cursor-pointer w-full min-w-0",
                      filterItemClass,
                      noTrackerState === "exclude"? "bg-destructive/10 text-destructive hover:bg-destructive/15": "hover:bg-muted"
                    )}
                    onPointerDown={(event) => handleTrackerPointerDown(event, "")}
                    onPointerLeave={handlePointerLeave}
                  >
                    <Checkbox
                      checked={getCheckboxVisualState(noTrackerState)}
                      onCheckedChange={() => handleTrackerCheckboxChange("")}
                      className="rounded border-input"
                    />
                    <span
                      className={cn(
                        "text-sm flex-1 min-w-0 italic truncate",
                        noTrackerState === "exclude" ? "text-destructive" : "text-muted-foreground"
                      )}
                    >
                      {t("filterSidebar.noTracker")}
                    </span>
                    <span
                      className={cn(
                        "text-xs tabular-nums shrink-0",
                        noTrackerState === "exclude" ? "text-destructive" : "text-muted-foreground"
                      )}
                    >
                      {getDisplayCount("tracker:")}
                    </span>
                  </label>

                  {!hasReceivedTrackersData && <SidebarListPlaceholder label={t("filterSidebar.loadingTrackers")} />}

                  {hasReceivedTrackersData && debouncedTrackerSearch && nonEmptyFilteredProcessedTrackers.length === 0 && (
                    <div className="text-xs text-muted-foreground px-2 py-3 text-center italic">
                      {t("filterSidebar.noTrackersFound", { query: debouncedTrackerSearch })}
                    </div>
                  )}

                  {nonEmptyFilteredProcessedTrackers.length > VIRTUAL_THRESHOLD ? (
                    <div ref={trackerListRef} className="max-h-96 overflow-auto">
                      <div
                        className="relative"
                        style={{ height: `${trackerVirtualizer.getTotalSize()}px` }}
                      >
                        {trackerVirtualizer.getVirtualItems().map((virtualRow) => {
                          const trackerGroup = nonEmptyFilteredProcessedTrackers[virtualRow.index]
                          if (!trackerGroup) return null
                          const trackerState = getTrackerGroupState(trackerGroup.domains)

                          return (
                            <div
                              key={virtualRow.key}
                              data-index={virtualRow.index}
                              ref={trackerVirtualizer.measureElement}
                              style={{
                                position: "absolute",
                                top: 0,
                                left: 0,
                                width: "100%",
                                transform: `translateY(${virtualRow.start}px)`,
                              }}
                            >
                              <TrackerItemContextMenu management={management} domains={trackerGroup.domains}>
                                <label
                                  className={cn(
                                    filterRowWithIconClass,
                                    "rounded cursor-pointer w-full min-w-0",
                                    filterItemClass,
                                    trackerState === "exclude"? "bg-destructive/10 text-destructive hover:bg-destructive/15": "hover:bg-muted"
                                  )}
                                  onPointerDown={(event) => handleTrackerGroupPointerDown(event, trackerGroup.domains, trackerGroup.key)}
                                  onPointerLeave={handlePointerLeave}
                                >
                                  <Checkbox
                                    checked={getCheckboxVisualState(trackerState)}
                                    onCheckedChange={() => handleTrackerGroupCheckboxChange(trackerGroup.domains, trackerGroup.key)}
                                  />
                                  <TrackerIconImage tracker={incognito.on ? incognito.tracker(trackerGroup.displayName) : trackerGroup.iconDomain} trackerIcons={trackerIcons} />
                                  <TruncatedText
                                    className={cn(
                                      "text-sm flex-1 min-w-0",
                                      trackerState === "exclude" ? "text-destructive" : undefined
                                    )}
                                    tooltipContent={trackerGroup.isCustomized ? `${incognito.tracker(trackerGroup.displayName)} (${trackerGroup.domains.map(incognito.tracker).join(", ")})` : undefined}
                                  >
                                    {incognito.tracker(trackerGroup.displayName)}
                                  </TruncatedText>
                                  <span
                                    className={cn(
                                      "text-xs tabular-nums shrink-0",
                                      trackerState === "exclude" ? "text-destructive" : "text-muted-foreground"
                                    )}
                                  >
                                    {getTrackerGroupCount(trackerGroup.domains)}
                                  </span>
                                </label>
                              </TrackerItemContextMenu>
                            </div>
                          )
                        })}
                      </div>
                    </div>
                  ) : (
                    nonEmptyFilteredProcessedTrackers.map((trackerGroup) => {
                      const trackerState = getTrackerGroupState(trackerGroup.domains)
                      return (
                        <TrackerItemContextMenu key={trackerGroup.key} management={management} domains={trackerGroup.domains}>
                          <label
                            className={cn(
                              filterRowWithIconClass,
                              "rounded cursor-pointer w-full min-w-0",
                              filterItemClass,
                              trackerState === "exclude"? "bg-destructive/10 text-destructive hover:bg-destructive/15": "hover:bg-muted"
                            )}
                            onPointerDown={(event) => handleTrackerGroupPointerDown(event, trackerGroup.domains, trackerGroup.key)}
                            onPointerLeave={handlePointerLeave}
                          >
                            <Checkbox
                              checked={getCheckboxVisualState(trackerState)}
                              onCheckedChange={() => handleTrackerGroupCheckboxChange(trackerGroup.domains, trackerGroup.key)}
                            />
                            <TrackerIconImage tracker={incognito.on ? incognito.tracker(trackerGroup.displayName) : trackerGroup.iconDomain} trackerIcons={trackerIcons} />
                            <TruncatedText
                              className={cn(
                                "text-sm flex-1 min-w-0",
                                trackerState === "exclude" ? "text-destructive" : undefined
                              )}
                              tooltipContent={trackerGroup.isCustomized ? `${incognito.tracker(trackerGroup.displayName)} (${trackerGroup.domains.map(incognito.tracker).join(", ")})` : undefined}
                            >
                              {incognito.tracker(trackerGroup.displayName)}
                            </TruncatedText>
                            <span
                              className={cn(
                                "text-xs tabular-nums shrink-0",
                                trackerState === "exclude" ? "text-destructive" : "text-muted-foreground"
                              )}
                            >
                              {getTrackerGroupCount(trackerGroup.domains)}
                            </span>
                          </label>
                        </TrackerItemContextMenu>
                      )
                    })
                  )}
                </div>
              </AccordionContent>
            </AccordionItem>
          </Accordion>
        </div>
      </ScrollArea>

      <FilterItemDialogs {...management.dialogsProps} />
    </div>
  )
}

export const FilterSidebar = memo(FilterSidebarComponent, (prevProps, nextProps) => {
  if (prevProps.instanceId !== nextProps.instanceId) return false
  if (prevProps.instanceIds !== nextProps.instanceIds) return false
  if (prevProps.className !== nextProps.className) return false
  if ((prevProps.embedded ?? false) !== (nextProps.embedded ?? false)) return false
  if (prevProps.headerActions !== nextProps.headerActions) return false
  if (prevProps.forcedSection !== nextProps.forcedSection) return false
  if (prevProps.isStaleData !== nextProps.isStaleData) return false
  if (prevProps.isMobile !== nextProps.isMobile) return false
  if ((prevProps.readOnly ?? false) !== (nextProps.readOnly ?? false)) return false
  if ((prevProps.supportsTrackerHealth ?? false) !== (nextProps.supportsTrackerHealth ?? false)) return false
  if (prevProps.onFilterChange !== nextProps.onFilterChange) return false
  if ((prevProps.useSubcategories ?? false) !== (nextProps.useSubcategories ?? false)) return false

  return (
    prevProps.selectedFilters === nextProps.selectedFilters &&
    prevProps.torrentCounts === nextProps.torrentCounts &&
    prevProps.categories === nextProps.categories &&
    prevProps.tags === nextProps.tags
  )
})
