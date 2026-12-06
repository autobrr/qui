/*
 * Copyright (c) 2026, s0up and the autobrr contributors.
 * SPDX-License-Identifier: GPL-2.0-or-later
 */

import { useFilterViews } from "@/hooks/useFilterViews"
import { useInstanceCapabilities } from "@/hooks/useInstanceCapabilities"
import { useInstanceMetadata } from "@/hooks/useInstanceMetadata"
import { instancePreferencesQuery } from "@/hooks/useInstancePreferences"
import { useSubcategoriesEnabled } from "@/hooks/usePreferenceValues"
import { buildTrackerCustomizationMaps, trackerGroupKey, useTrackerCustomizations } from "@/hooks/useTrackerCustomizations"
import { filterViewsEqual, toViewFilters } from "@/lib/filter-views"
import { useIncognito } from "@/lib/incognito"
import { formatBytes } from "@/lib/utils"
import type { Category, FilterView, TorrentFilters } from "@/types"
import { useQuery } from "@tanstack/react-query"
import { useCallback, useMemo, useRef, type MouseEvent, type PointerEvent } from "react"
import { useTranslation } from "react-i18next"
import {
  getTriState,
  STATUS_SHORTCUTS,
  toggleTriState,
  type StatusShortcutMeta,
  type TriState
} from "./metadata"
import { useCategoryExpansion } from "./useCategoryExpansion"

const LONG_PRESS_DURATION = 400

function getTrackerGroupTriState(
  domains: readonly string[],
  included: ReadonlySet<string>,
  excluded: ReadonlySet<string>
): TriState {
  if (domains.some((entry) => included.has(entry))) return "include"
  if (domains.some((entry) => excluded.has(entry))) return "exclude"
  return "neutral"
}

export interface TrackerGroupEntry {
  key: string
  displayName: string
  domains: string[]
  iconDomain: string
  isCustomized: boolean
  count: number
  state: TriState
}

export interface CategoryEntry {
  name: string
  displayName: string
  depth: number
  count: number
  sizeLabel: string | null
  state: TriState
  isEmptyBucket: boolean
}

export interface TagEntry {
  name: string
  displayName: string
  count: number
  sizeLabel: string | null
  state: TriState
  isEmptyBucket: boolean
}

export interface StatusEntry {
  meta: StatusShortcutMeta
  fullLabel: string
  count: number
  state: TriState
}

export interface AdaptiveFilterDataInput {
  instanceId: number
  filters: TorrentFilters
  onFilterChange: (filters: TorrentFilters) => void
  torrentCounts?: Record<string, number>
  categorySizes?: Record<string, number>
  tagSizes?: Record<string, number>
  categories?: Record<string, Category>
  tags?: string[]
  useSubcategories?: boolean
  supportsTrackerHealth?: boolean
  isStaleData?: boolean
}

export interface TriStateGestureBinder {
  ref: (node: HTMLElement | null) => (() => void) | void
  bind: (id: string, onToggle: (exclude: boolean) => void) => {
    onPointerDown: (event: PointerEvent<HTMLElement>) => void
    onPointerUp: () => void
    onPointerLeave: () => void
    onPointerCancel: () => void
    onClick: (event: MouseEvent<HTMLElement>) => void
  }
}

export function useTriStateGesture(): TriStateGestureBinder {
  const timerRef = useRef<number | null>(null)
  const skipClickRef = useRef<string | null>(null)

  const cancel = useCallback(() => {
    if (timerRef.current !== null) {
      window.clearTimeout(timerRef.current)
      timerRef.current = null
    }
  }, [])

  const ref = useCallback((node: HTMLElement | null) => {
    if (!node) return
    return cancel
  }, [cancel])

  const bind = useCallback((id: string, onToggle: (exclude: boolean) => void) => ({
    onPointerDown: (event: PointerEvent<HTMLElement>) => {
      cancel()
      skipClickRef.current = null
      if (event.pointerType === "touch" || event.pointerType === "pen") {
        timerRef.current = window.setTimeout(() => {
          timerRef.current = null
          skipClickRef.current = id
          onToggle(true)
        }, LONG_PRESS_DURATION)
      }
    },
    onPointerUp: cancel,
    onPointerLeave: cancel,
    onPointerCancel: () => {
      cancel()
      skipClickRef.current = null
    },
    onClick: (event: MouseEvent<HTMLElement>) => {
      if (skipClickRef.current === id) {
        skipClickRef.current = null
        event.preventDefault()
        return
      }
      onToggle(event.ctrlKey || event.metaKey || event.altKey)
    },
  }), [cancel])

  return useMemo(() => ({ ref, bind }), [ref, bind])
}

export function selectVisibleCategories(
  entries: readonly CategoryEntry[],
  allowSubcategories: boolean,
  limit: number
): CategoryEntry[] {
  if (entries.length <= limit) return [...entries]
  if (!allowSubcategories) {
    const active = entries.filter((entry) => entry.state !== "neutral")
    const rest = entries.filter((entry) => entry.state === "neutral")
    return [...active, ...rest].slice(0, limit)
  }

  const rootOrder: string[] = []
  const groups = new Map<string, { hasActive: boolean; items: CategoryEntry[] }>()
  for (const entry of entries) {
    const rootKey = entry.name === "" ? "" : (entry.name.split("/")[0] ?? entry.name)
    let group = groups.get(rootKey)
    if (!group) {
      group = { hasActive: false, items: [] }
      groups.set(rootKey, group)
      rootOrder.push(rootKey)
    }
    if (entry.state !== "neutral") group.hasActive = true
    group.items.push(entry)
  }

  const activeGroups: CategoryEntry[] = []
  const inactiveGroups: CategoryEntry[] = []
  for (const rootKey of rootOrder) {
    const group = groups.get(rootKey)
    if (!group) continue
    if (group.hasActive) activeGroups.push(...group.items)
    else inactiveGroups.push(...group.items)
  }
  return [...activeGroups, ...inactiveGroups].slice(0, limit)
}

export function useAdaptiveFilterData({
  instanceId,
  filters,
  onFilterChange,
  torrentCounts,
  categorySizes,
  tagSizes,
  categories,
  tags,
  useSubcategories = false,
  supportsTrackerHealth: supportsTrackerHealthProp,
  isStaleData = false,
}: AdaptiveFilterDataInput) {
  const { t } = useTranslation("torrents")
  const incognito = useIncognito()
  const isConcreteInstance = instanceId > 0
  const { data: capabilities, isPending: capabilitiesPending } = useInstanceCapabilities(instanceId, { enabled: isConcreteInstance })
  const { isPending: preferencesPending } = useQuery({ ...instancePreferencesQuery(instanceId), enabled: isConcreteInstance })
  const supportsTrackerHealth = supportsTrackerHealthProp ?? capabilities?.supportsTrackerHealth ?? false
  const instanceSubcategories = useSubcategoriesEnabled(instanceId, capabilities, useSubcategories, { enabled: isConcreteInstance })
  const subcategoriesEnabled = isConcreteInstance ? instanceSubcategories : Boolean(useSubcategories)
  const allowSubcategories = subcategoriesEnabled && !isStaleData
  const subcategoriesSettled = !isConcreteInstance || (
    !capabilitiesPending &&
    (!capabilities?.supportsSubcategories || Boolean(capabilities.subcategoriesAlwaysEnabled) || !preferencesPending)
  )
  const { data: cachedMetadata } = useInstanceMetadata(isConcreteInstance ? instanceId : 0, {
    fallbackDelayMs: Number.POSITIVE_INFINITY,
  })
  const effectiveCategories = useMemo(
    () => (cachedMetadata?.placeholder || isStaleData ? undefined : cachedMetadata)?.categories ?? categories ?? {},
    [cachedMetadata, categories, isStaleData]
  )
  const { data: trackerCustomizations } = useTrackerCustomizations()
  const { data: filterViews } = useFilterViews()

  const activeView: FilterView | null = useMemo(() => {
    if (!filterViews?.length) return null
    const current = toViewFilters(filters)
    return filterViews.find((view) => filterViewsEqual(view.filters, current)) ?? null
  }, [filterViews, filters])

  const allCategoryNames = useMemo(() => {
    const merged = new Set<string>(Object.keys(effectiveCategories))
    if (torrentCounts) {
      for (const key of Object.keys(torrentCounts)) {
        if (!key.startsWith("category:")) continue
        const name = key.slice("category:".length)
        if (!name) continue
        if (!allowSubcategories && !merged.has(name)) continue
        merged.add(name)
      }
    }
    return [...merged].sort((a, b) => a.localeCompare(b))
  }, [allowSubcategories, effectiveCategories, torrentCounts])

  const { applyFilterChange: applyExpandedFilterChange } = useCategoryExpansion({
    filters,
    onFilterChange,
    categoryNames: allCategoryNames,
    allowSubcategories,
    subcategoriesSettled,
    isStaleData,
  })

  const applyFilterChange = useCallback((next: TorrentFilters) => {
    if (isStaleData) return
    applyExpandedFilterChange(next)
  }, [applyExpandedFilterChange, isStaleData])

  const statusEntries: StatusEntry[] = useMemo(() => {
    const counts = torrentCounts ?? {}
    return STATUS_SHORTCUTS
      .filter((meta) => {
        if (!meta.requiresTrackerHealth) return true
        const state = getTriState(filters.status, filters.excludeStatus, meta.value)
        return supportsTrackerHealth || state !== "neutral"
      })
      .map((meta) => ({
        meta,
        fullLabel: t(meta.labelKey),
        count: counts[`status:${meta.value}`] ?? 0,
        state: getTriState(filters.status, filters.excludeStatus, meta.value),
      }))
  }, [filters.excludeStatus, filters.status, supportsTrackerHealth, t, torrentCounts])

  const categoryEntries: CategoryEntry[] = useMemo(() => {
    const counts = torrentCounts ?? {}
    const list: CategoryEntry[] = []
    const uncatState = getTriState(filters.categories, filters.excludeCategories, "")
    const uncatCount = counts["category:"] ?? 0
    if (uncatCount > 0 || uncatState !== "neutral") {
      list.push({
        name: "",
        displayName: t("filterSidebar.uncategorized"),
        depth: 0,
        count: uncatCount,
        sizeLabel: categorySizes?.[""] ? formatBytes(categorySizes[""]) : null,
        state: uncatState,
        isEmptyBucket: true,
      })
    }
    const names = new Set(allCategoryNames)
    for (const name of [...filters.categories, ...filters.excludeCategories]) {
      if (name) names.add(name)
    }
    for (const name of [...names].sort((a, b) => a.localeCompare(b))) {
      const state = getTriState(filters.categories, filters.excludeCategories, name)
      const count = counts[`category:${name}`] ?? 0
      if (count === 0 && state === "neutral") continue
      const depth = allowSubcategories ? Math.max(0, name.split("/").length - 1) : 0
      const leaf = allowSubcategories ? (name.split("/").pop() ?? name) : name
      const displayName = incognito.on ? incognito.category(name) : leaf
      list.push({
        name,
        displayName,
        depth,
        count,
        sizeLabel: categorySizes?.[name] ? formatBytes(categorySizes[name]) : null,
        state,
        isEmptyBucket: false,
      })
    }
    return list
  }, [allCategoryNames, allowSubcategories, categorySizes, filters.categories, filters.excludeCategories, incognito, t, torrentCounts])

  const tagEntries: TagEntry[] = useMemo(() => {
    const counts = torrentCounts ?? {}
    const list: TagEntry[] = []
    const untaggedState = getTriState(filters.tags, filters.excludeTags, "")
    const untaggedCount = counts["tag:"] ?? 0
    if (untaggedCount > 0 || untaggedState !== "neutral") {
      list.push({
        name: "",
        displayName: t("filterSidebar.untagged"),
        count: untaggedCount,
        sizeLabel: tagSizes?.[""] ? formatBytes(tagSizes[""]) : null,
        state: untaggedState,
        isEmptyBucket: true,
      })
    }
    const names = new Set<string>(tags ?? [])
    for (const name of [...filters.tags, ...filters.excludeTags]) {
      if (name) names.add(name)
    }
    for (const name of [...names].sort((a, b) => a.localeCompare(b))) {
      const state = getTriState(filters.tags, filters.excludeTags, name)
      const count = counts[`tag:${name}`] ?? 0
      if (count === 0 && state === "neutral") continue
      list.push({
        name,
        displayName: incognito.tag(name),
        count,
        sizeLabel: tagSizes?.[name] ? formatBytes(tagSizes[name]) : null,
        state,
        isEmptyBucket: false,
      })
    }
    return list
  }, [filters.excludeTags, filters.tags, incognito, t, tagSizes, tags, torrentCounts])

  const trackerGroups: TrackerGroupEntry[] = useMemo(() => {
    const counts = torrentCounts ?? {}
    const { domainToCustomization } = buildTrackerCustomizationMaps(trackerCustomizations)
    const includeSet = new Set(filters.trackers)
    const excludeSet = new Set(filters.excludeTrackers)
    const rawDomains = new Set<string>()
    for (const key of Object.keys(counts)) {
      if (key.startsWith("tracker:")) {
        const domain = key.slice("tracker:".length)
        if (domain && (counts[key] ?? 0) > 0) rawDomains.add(domain)
      }
    }
    for (const domain of [...filters.trackers, ...filters.excludeTrackers]) {
      if (domain) rawDomains.add(domain)
    }

    const groups: TrackerGroupEntry[] = []
    const noTrackerState = getTriState(filters.trackers, filters.excludeTrackers, "")
    const noTrackerCount = counts["tracker:"] ?? 0
    if (noTrackerCount > 0 || noTrackerState !== "neutral") {
      groups.push({
        key: "",
        displayName: t("filterSidebar.noTracker"),
        domains: [""],
        iconDomain: "",
        isCustomized: false,
        count: noTrackerCount,
        state: noTrackerState,
      })
    }

    const seen = new Set<string>()
    for (const domain of [...rawDomains].sort()) {
      const gKey = trackerGroupKey(domain, domainToCustomization)
      if (seen.has(gKey)) continue
      seen.add(gKey)
      const custom = domainToCustomization.get(domain.toLowerCase())
      const domains = custom ? custom.domains : [domain]
      const count = Math.max(0, ...domains.map((entry) => counts[`tracker:${entry}`] ?? 0))
      const state = getTrackerGroupTriState(domains, includeSet, excludeSet)
      const primaryDomain = domains[0] ?? domain
      groups.push({
        key: primaryDomain,
        displayName: custom ? custom.displayName : domain,
        domains,
        iconDomain: primaryDomain,
        isCustomized: Boolean(custom),
        count,
        state,
      })
    }

    return groups.sort((a, b) => {
      if (a.key === "") return -1
      if (b.key === "") return 1
      return b.count - a.count || a.displayName.localeCompare(b.displayName, undefined, { sensitivity: "base" })
    })
  }, [filters.excludeTrackers, filters.trackers, t, torrentCounts, trackerCustomizations])

  const toggleStatus = useCallback((value: string, exclude: boolean) => {
    const next = toggleTriState(filters.status, filters.excludeStatus, value, exclude)
    applyFilterChange({ ...filters, status: next.included, excludeStatus: next.excluded })
  }, [applyFilterChange, filters])

  const toggleCategory = useCallback((value: string, exclude: boolean) => {
    const next = toggleTriState(filters.categories, filters.excludeCategories, value, exclude)
    applyFilterChange({ ...filters, categories: next.included, excludeCategories: next.excluded })
  }, [applyFilterChange, filters])

  const toggleTag = useCallback((value: string, exclude: boolean) => {
    const next = toggleTriState(filters.tags, filters.excludeTags, value, exclude)
    applyFilterChange({ ...filters, tags: next.included, excludeTags: next.excluded })
  }, [applyFilterChange, filters])

  const toggleTrackerGroup = useCallback((domains: string[], exclude: boolean) => {
    if (domains.length === 0) return
    const includeSet = new Set(filters.trackers)
    const excludeSet = new Set(filters.excludeTrackers)
    const current = getTrackerGroupTriState(domains, includeSet, excludeSet)
    const target: TriState = exclude
      ? (current === "exclude" ? "neutral" : "exclude")
      : (current === "neutral" ? "include" : "neutral")
    let nextIncluded = filters.trackers.filter((entry) => !domains.includes(entry))
    let nextExcluded = filters.excludeTrackers.filter((entry) => !domains.includes(entry))
    if (target === "include") nextIncluded = [...nextIncluded, ...domains]
    else if (target === "exclude") nextExcluded = [...nextExcluded, ...domains]
    applyFilterChange({ ...filters, trackers: nextIncluded, excludeTrackers: nextExcluded })
  }, [applyFilterChange, filters])

  const activeFilterCount = useMemo(() => (
    (filters.expr ? 1 : 0)
    + statusEntries.filter((entry) => entry.state !== "neutral").length
    + categoryEntries.filter((entry) => entry.state !== "neutral").length
    + tagEntries.filter((entry) => entry.state !== "neutral").length
    + trackerGroups.filter((entry) => entry.state !== "neutral").length
  ), [categoryEntries, filters.expr, statusEntries, tagEntries, trackerGroups])

  return {
    activeView,
    activeFilterCount,
    customExpr: filters.expr ?? null,
    allowSubcategories,
    supportsTrackerHealth,
    statusEntries,
    categoryEntries,
    tagEntries,
    trackerGroups,
    toggleStatus,
    toggleCategory,
    toggleTag,
    toggleTrackerGroup,
  }
}

export type AdaptiveFilterData = ReturnType<typeof useAdaptiveFilterData>
