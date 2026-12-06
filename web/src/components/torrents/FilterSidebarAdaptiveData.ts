/*
 * Copyright (c) 2026, s0up and the autobrr contributors.
 * SPDX-License-Identifier: GPL-2.0-or-later
 */

/* eslint-disable */

import {
  getTriState,
  STATUS_ITEMS,
  toggleTriState,
  type SectionKey,
  type StatusMeta,
  type TriState
} from "@/components/torrents/FilterSidebarPrototypeShared"
import { useFilterViews } from "@/hooks/useFilterViews"
import { useInstanceCapabilities } from "@/hooks/useInstanceCapabilities"
import { useSubcategoriesEnabled } from "@/hooks/usePreferenceValues"
import { buildTrackerCustomizationMaps, trackerGroupKey, useTrackerCustomizations } from "@/hooks/useTrackerCustomizations"
import { filterViewsEqual, toViewFilters } from "@/lib/filter-views"
import { useIncognito } from "@/lib/incognito"
import { formatBytes } from "@/lib/utils"
import type { Category, FilterView, TorrentFilters } from "@/types"
import { useCallback, useMemo, useRef, type MouseEvent, type PointerEvent } from "react"
import { useTranslation } from "react-i18next"

const LONG_PRESS_DURATION = 400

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
  meta: StatusMeta
  fullLabel: string
  count: number
  state: TriState
}

export interface ActiveChip {
  key: string
  label: string
  kind: "include" | "exclude" | "expr"
  onRemove: () => void
}

interface AdaptiveDataInput {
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

export function useTriStateGesture() {
  const timerRef = useRef<number | null>(null)
  const skipClickRef = useRef<string | null>(null)

  const cancel = useCallback(() => {
    if (timerRef.current !== null) {
      window.clearTimeout(timerRef.current)
      timerRef.current = null
    }
  }, [])

  const bind = useCallback((id: string, onToggle: (exclude: boolean) => void) => ({
    onPointerDown: (event: PointerEvent<HTMLElement>) => {
      cancel()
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
    onPointerCancel: cancel,
    onClick: (event: MouseEvent<HTMLElement>) => {
      if (skipClickRef.current === id) {
        skipClickRef.current = null
        event.preventDefault()
        return
      }
      onToggle(event.ctrlKey || event.metaKey || event.altKey)
    },
  }), [cancel])

  return { bind }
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
}: AdaptiveDataInput) {
  const { t } = useTranslation("torrents")
  const incognito = useIncognito()
  const isConcreteInstance = instanceId > 0
  const { data: capabilities } = useInstanceCapabilities(instanceId, { enabled: isConcreteInstance })
  const supportsTrackerHealth = supportsTrackerHealthProp ?? capabilities?.supportsTrackerHealth ?? false
  const instanceSubcategories = useSubcategoriesEnabled(instanceId, capabilities, useSubcategories, { enabled: isConcreteInstance })
  const subcategoriesEnabled = isConcreteInstance ? instanceSubcategories : Boolean(useSubcategories)
  const allowSubcategories = subcategoriesEnabled && !isStaleData
  const { data: trackerCustomizations } = useTrackerCustomizations()
  const { data: filterViews } = useFilterViews()

  const activeView: FilterView | null = useMemo(() => {
    if (!filterViews?.length) return null
    const current = toViewFilters(filters)
    return filterViews.find(view => filterViewsEqual(view.filters, current)) ?? null
  }, [filterViews, filters])

  const allCategoryNames = useMemo(() => {
    const merged = new Set<string>(Object.keys(categories ?? {}))
    if (torrentCounts) {
      for (const key of Object.keys(torrentCounts)) {
        if (!key.startsWith("category:")) continue
        const name = key.slice("category:".length)
        if (!name) continue
        if (!allowSubcategories && !merged.has(name)) continue
        merged.add(name)
      }
    }
    if (allowSubcategories) {
      for (const name of [...merged]) {
        const parts = name.split("/")
        for (let i = 1; i < parts.length; i++) {
          merged.add(parts.slice(0, i).join("/"))
        }
      }
    }
    return [...merged].sort((a, b) => a.localeCompare(b))
  }, [allowSubcategories, categories, torrentCounts])

  const expandCategoryList = useCallback((list: string[]) => {
    if (!allowSubcategories || list.length === 0) return list
    const uniqueBase = Array.from(new Set(list))
    const parents = uniqueBase.filter(name => name.length > 0)
    if (parents.length === 0) return uniqueBase
    const existing = new Set(uniqueBase)
    for (const name of allCategoryNames) {
      if (!name || existing.has(name)) continue
      if (parents.some(parent => name.startsWith(`${parent}/`))) {
        existing.add(name)
        uniqueBase.push(name)
      }
    }
    return uniqueBase
  }, [allCategoryNames, allowSubcategories])

  const applyFilterChange = useCallback((next: TorrentFilters) => {
    if (isStaleData) return
    const updated: TorrentFilters = { ...next }
    if (allowSubcategories) {
      updated.expandedCategories = expandCategoryList(next.categories)
      updated.expandedExcludeCategories = expandCategoryList(next.excludeCategories)
    } else {
      updated.expandedCategories = undefined
      updated.expandedExcludeCategories = undefined
    }
    onFilterChange(updated)
  }, [allowSubcategories, expandCategoryList, isStaleData, onFilterChange])

  const statusEntries: StatusEntry[] = useMemo(() => {
    const counts = torrentCounts ?? {}
    return STATUS_ITEMS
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
      const displayName = incognito.on
        ? incognito.category(name)
        : allowSubcategories
          ? (name.split("/").pop() ?? name)
          : name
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
      const count = Math.max(0, ...domains.map(d => counts[`tracker:${d}`] ?? 0))
      const state: TriState = domains.every(d => includeSet.has(d))
        ? "include"
        : domains.every(d => excludeSet.has(d))
          ? "exclude"
          : "neutral"
      groups.push({
        key: domains[0],
        displayName: custom ? custom.displayName : domain,
        domains,
        iconDomain: domains[0],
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
    const current: TriState = domains.every(d => includeSet.has(d))
      ? "include"
      : domains.every(d => excludeSet.has(d))
        ? "exclude"
        : "neutral"
    const target: TriState = exclude
      ? (current === "exclude" ? "neutral" : "exclude")
      : (current === "neutral" ? "include" : "neutral")
    let nextIncluded = filters.trackers.filter(d => !domains.includes(d))
    let nextExcluded = filters.excludeTrackers.filter(d => !domains.includes(d))
    if (target === "include") nextIncluded = [...nextIncluded, ...domains]
    else if (target === "exclude") nextExcluded = [...nextExcluded, ...domains]
    applyFilterChange({ ...filters, trackers: nextIncluded, excludeTrackers: nextExcluded })
  }, [applyFilterChange, filters])

  const clearSection = useCallback((section: SectionKey) => {
    if (section === "status") applyFilterChange({ ...filters, status: [], excludeStatus: [] })
    else if (section === "categories") applyFilterChange({ ...filters, categories: [], excludeCategories: [] })
    else if (section === "tags") applyFilterChange({ ...filters, tags: [], excludeTags: [] })
    else if (section === "trackers") applyFilterChange({ ...filters, trackers: [], excludeTrackers: [] })
    else if (section === "custom") applyFilterChange({ ...filters, expr: undefined })
  }, [applyFilterChange, filters])

  const activeChips: ActiveChip[] = useMemo(() => {
    const chips: ActiveChip[] = []
    if (filters.expr) {
      chips.push({
        key: "expr",
        label: t("filterSidebar.customFilter"),
        kind: "expr",
        onRemove: () => clearSection("custom"),
      })
    }
    for (const s of statusEntries) {
      if (s.state !== "neutral") {
        chips.push({
          key: `status:${s.meta.value}`,
          label: s.meta.shortLabel,
          kind: s.state,
          onRemove: () => toggleStatus(s.meta.value, s.state === "exclude"),
        })
      }
    }
    for (const c of categoryEntries) {
      if (c.state !== "neutral") {
        chips.push({
          key: `cat:${c.name}`,
          label: c.displayName,
          kind: c.state,
          onRemove: () => toggleCategory(c.name, c.state === "exclude"),
        })
      }
    }
    for (const tag of tagEntries) {
      if (tag.state !== "neutral") {
        chips.push({
          key: `tag:${tag.name}`,
          label: tag.displayName,
          kind: tag.state,
          onRemove: () => toggleTag(tag.name, tag.state === "exclude"),
        })
      }
    }
    for (const g of trackerGroups) {
      if (g.state !== "neutral") {
        chips.push({
          key: `tracker:${g.key}`,
          label: g.key === "" ? g.displayName : incognito.tracker(g.displayName),
          kind: g.state,
          onRemove: () => toggleTrackerGroup(g.domains, g.state === "exclude"),
        })
      }
    }
    return chips
  }, [categoryEntries, clearSection, filters.expr, incognito, statusEntries, t, tagEntries, toggleCategory, toggleStatus, toggleTag, toggleTrackerGroup, trackerGroups])

  return {
    activeView,
    activeChips,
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
    clearSection,
  }
}
