/*
 * Copyright (c) 2026, s0up and the autobrr contributors.
 * SPDX-License-Identifier: GPL-2.0-or-later
 */

/* eslint-disable */

import { FilterClearButton } from "@/components/torrents/FilterClearButton"
import {
  formatCompactCount,
  getTriState,
  stateButtonClass,
  STATUS_ITEMS,
  toggleTriState,
  type SectionKey
} from "@/components/torrents/FilterSidebarPrototypeShared"
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip"
import { TrackerIconImage } from "@/components/ui/tracker-icon"
import { useTrackerIcons } from "@/hooks/useTrackerIcons"
import { useIncognito } from "@/lib/incognito"
import { cn } from "@/lib/utils"
import type { Category, TorrentFilters } from "@/types"
import { useMemo, useState, type ReactNode } from "react"
import { useTranslation } from "react-i18next"

interface AdaptiveCompactPanelProps {
  layout: "grid-compact" | "list-compact"
  instanceId: number
  filters: TorrentFilters
  onFilterChange: (filters: TorrentFilters) => void
  torrentCounts?: Record<string, number>
  categories?: Record<string, Category>
  tags?: string[]
  headerActions: ReactNode
  onOpenSectionFlyout: (section: SectionKey) => void
}

export function AdaptiveCompactPanel({
  layout,
  instanceId,
  filters,
  onFilterChange,
  torrentCounts,
  categories,
  tags,
  headerActions,
  onOpenSectionFlyout,
}: AdaptiveCompactPanelProps) {
  const { t } = useTranslation("torrents")
  const incognito = useIncognito()
  const { data: trackerIcons } = useTrackerIcons()
  const [showAllStatuses, setShowAllStatuses] = useState(false)

  const trackerEntries = useMemo(() => {
    const counts = torrentCounts ?? {}
    const set = new Set<string>()
    for (const key of Object.keys(counts)) {
      if (key.startsWith("tracker:")) {
        const domain = key.slice("tracker:".length)
        if (domain && (counts[key] ?? 0) > 0) set.add(domain)
      }
    }
    for (const domain of [...filters.trackers, ...filters.excludeTrackers]) {
      if (domain) set.add(domain)
    }
    return [...set]
      .map(domain => ({ domain, count: counts[`tracker:${domain}`] ?? 0 }))
      .sort((a, b) => b.count - a.count || a.domain.localeCompare(b.domain))
  }, [filters.excludeTrackers, filters.trackers, torrentCounts])

  const categoryEntries = useMemo(() => {
    const counts = torrentCounts ?? {}
    const names = new Set<string>(Object.keys(categories ?? {}))
    for (const name of [...filters.categories, ...filters.excludeCategories]) {
      if (name) names.add(name)
    }
    return [...names]
      .map(name => ({ name, count: counts[`category:${name}`] ?? 0 }))
      .filter(entry => entry.count > 0 || filters.categories.includes(entry.name) || filters.excludeCategories.includes(entry.name))
      .sort((a, b) => a.name.localeCompare(b.name))
  }, [categories, filters.categories, filters.excludeCategories, torrentCounts])

  const tagEntries = useMemo(() => {
    const counts = torrentCounts ?? {}
    const names = new Set<string>(tags ?? [])
    for (const name of [...filters.tags, ...filters.excludeTags]) {
      if (name) names.add(name)
    }
    return [...names]
      .map(name => ({ name, count: counts[`tag:${name}`] ?? 0 }))
      .filter(entry => entry.count > 0 || filters.tags.includes(entry.name) || filters.excludeTags.includes(entry.name))
      .sort((a, b) => b.count - a.count || a.name.localeCompare(b.name))
  }, [filters.excludeTags, filters.tags, tags, torrentCounts])

  const toggleStatus = (value: string, exclude: boolean) => {
    const next = toggleTriState(filters.status, filters.excludeStatus, value, exclude)
    onFilterChange({ ...filters, status: next.included, excludeStatus: next.excluded })
  }
  const toggleCategory = (value: string, exclude: boolean) => {
    const next = toggleTriState(filters.categories, filters.excludeCategories, value, exclude)
    onFilterChange({ ...filters, categories: next.included, excludeCategories: next.excluded })
  }
  const toggleTag = (value: string, exclude: boolean) => {
    const next = toggleTriState(filters.tags, filters.excludeTags, value, exclude)
    onFilterChange({ ...filters, tags: next.included, excludeTags: next.excluded })
  }
  const toggleTracker = (value: string, exclude: boolean) => {
    const next = toggleTriState(filters.trackers, filters.excludeTrackers, value, exclude)
    onFilterChange({ ...filters, trackers: next.included, excludeTrackers: next.excluded })
  }

  const visibleStatuses = useMemo(() => {
    const counts = torrentCounts ?? {}
    return STATUS_ITEMS.filter((item) => {
      if (item.value === "cross-seeds") return filters.status.includes(item.value)
      const count = counts[`status:${item.value}`] ?? 0
      const active = getTriState(filters.status, filters.excludeStatus, item.value) !== "neutral"
      return showAllStatuses || count > 0 || active
    })
  }, [filters.excludeStatus, filters.status, showAllStatuses, torrentCounts])

  const hiddenStatusCount = STATUS_ITEMS.length - 1 - visibleStatuses.filter(s => s.value !== "cross-seeds").length
  const isGrid = layout === "grid-compact"

  return (
    <div className="flex h-full w-full flex-col select-none">
      <div className="flex shrink-0 flex-col gap-1 border-b border-border/60 px-2.5 py-1.5">
        <div className="flex items-center justify-between gap-1">
          <span className="truncate text-sm font-semibold">{t("filterSidebar.title")}</span>
          <div className="flex shrink-0 items-center gap-0.5">{headerActions}</div>
        </div>
        <div className="empty:hidden flex items-center justify-end">
          <FilterClearButton instanceId={instanceId} />
        </div>
      </div>

      <div className="min-h-0 flex-1 overflow-y-auto overflow-x-hidden overscroll-contain">
        <div className="w-full divide-y divide-border/50 px-2 py-1">
          <section className="py-1.5">
            <div className="mb-1 flex items-center justify-between px-1">
              <span className="text-10 font-semibold uppercase tracking-wider text-muted-foreground">{t("filterSidebar.status")}</span>
              {hiddenStatusCount > 0 && (
                <button type="button" onClick={() => setShowAllStatuses(prev => !prev)} className="text-10 text-muted-foreground hover:text-foreground">
                  {showAllStatuses ? "hide 0" : `+${hiddenStatusCount}`}
                </button>
              )}
            </div>
            {isGrid ? (
              <div className="grid grid-cols-2 gap-1">
                {visibleStatuses.map((item) => {
                  const state = getTriState(filters.status, filters.excludeStatus, item.value)
                  const count = torrentCounts?.[`status:${item.value}`] ?? 0
                  const fullLabel = t(item.labelKey)
                  return (
                    <Tooltip key={item.value} delayDuration={200}>
                      <TooltipTrigger asChild>
                        <button
                          type="button"
                          onClick={(e) => toggleStatus(item.value, e.altKey)}
                          onContextMenu={(e) => { e.preventDefault(); toggleStatus(item.value, true) }}
                          className={cn(
                            "flex min-w-0 items-center justify-between gap-1 rounded-md border border-border/40 px-1.5 py-1 text-xs tabular-nums transition-colors",
                            stateButtonClass(state)
                          )}
                          aria-label={fullLabel}
                          aria-pressed={state !== "neutral"}
                        >
                          <span className="flex min-w-0 items-center gap-1">
                            <item.icon className="size-3 shrink-0" />
                            <span className="truncate text-10 font-medium">{item.chipLabel}</span>
                          </span>
                          <span className="shrink-0 text-10 opacity-75">{formatCompactCount(count)}</span>
                        </button>
                      </TooltipTrigger>
                      <TooltipContent side="right" className="text-xs">
                        {fullLabel} · {count}
                        <span className="block opacity-70">Click to include · Right-click to exclude</span>
                      </TooltipContent>
                    </Tooltip>
                  )
                })}
              </div>
            ) : (
              <div className="space-y-0.5">
                {visibleStatuses.map((item) => {
                  const state = getTriState(filters.status, filters.excludeStatus, item.value)
                  const count = torrentCounts?.[`status:${item.value}`] ?? 0
                  return (
                    <button
                      key={item.value}
                      type="button"
                      onClick={(e) => toggleStatus(item.value, e.altKey)}
                      onContextMenu={(e) => { e.preventDefault(); toggleStatus(item.value, true) }}
                      className={cn(
                        "flex w-full items-center justify-between gap-1.5 rounded px-1.5 py-1 text-xs transition-colors",
                        stateButtonClass(state)
                      )}
                      aria-pressed={state !== "neutral"}
                    >
                      <span className="flex min-w-0 items-center gap-1.5">
                        <item.icon className="size-3.5 shrink-0 opacity-80" />
                        <span className="truncate">{item.shortLabel}</span>
                      </span>
                      <span className="shrink-0 text-10 tabular-nums opacity-70">{formatCompactCount(count)}</span>
                    </button>
                  )
                })}
              </div>
            )}
          </section>

          <section className="py-1.5">
            <div className="mb-1 flex items-center justify-between px-1">
              <span className="text-10 font-semibold uppercase tracking-wider text-muted-foreground">{t("filterSidebar.categories")}</span>
              <button type="button" onClick={() => onOpenSectionFlyout("categories")} className="text-10 text-muted-foreground hover:text-foreground">
                manage
              </button>
            </div>
            <div className="space-y-0.5">
              {categoryEntries.map(({ name, count }) => {
                const state = getTriState(filters.categories, filters.excludeCategories, name)
                const depth = Math.max(0, name.split("/").length - 1)
                const display = incognito.on ? incognito.category(name) : (name.split("/").pop() ?? name)
                return (
                  <button
                    key={name}
                    type="button"
                    onClick={(e) => toggleCategory(name, e.altKey)}
                    onContextMenu={(e) => { e.preventDefault(); toggleCategory(name, true) }}
                    className={cn("flex w-full items-center justify-between gap-1.5 rounded px-1.5 py-0.5 text-xs transition-colors", stateButtonClass(state))}
                    style={depth > 0 ? { paddingLeft: `${6 + depth * 10}px` } : undefined}
                    aria-pressed={state !== "neutral"}
                  >
                    <span className="truncate">{display}</span>
                    <span className="shrink-0 text-10 tabular-nums opacity-70">{formatCompactCount(count)}</span>
                  </button>
                )
              })}
            </div>
          </section>

          <section className="py-1.5">
            <div className="mb-1 flex items-center justify-between px-1">
              <span className="text-10 font-semibold uppercase tracking-wider text-muted-foreground">{t("filterSidebar.tags")}</span>
              <button type="button" onClick={() => onOpenSectionFlyout("tags")} className="text-10 text-muted-foreground hover:text-foreground">
                manage
              </button>
            </div>
            {isGrid ? (
              <div className="flex flex-wrap gap-1 px-0.5">
                {tagEntries.map(({ name, count }) => {
                  const state = getTriState(filters.tags, filters.excludeTags, name)
                  return (
                    <button
                      key={name}
                      type="button"
                      onClick={(e) => toggleTag(name, e.altKey)}
                      onContextMenu={(e) => { e.preventDefault(); toggleTag(name, true) }}
                      className={cn(
                        "inline-flex max-w-full items-center gap-1 rounded-full border border-border/50 px-2 py-0.5 text-xs transition-colors",
                        stateButtonClass(state)
                      )}
                      aria-pressed={state !== "neutral"}
                    >
                      <span className="truncate">{incognito.tag(name)}</span>
                      <span className="shrink-0 text-10 tabular-nums opacity-65">{formatCompactCount(count)}</span>
                    </button>
                  )
                })}
              </div>
            ) : (
              <div className="space-y-0.5">
                {tagEntries.map(({ name, count }) => {
                  const state = getTriState(filters.tags, filters.excludeTags, name)
                  return (
                    <button
                      key={name}
                      type="button"
                      onClick={(e) => toggleTag(name, e.altKey)}
                      onContextMenu={(e) => { e.preventDefault(); toggleTag(name, true) }}
                      className={cn("flex w-full items-center justify-between gap-1.5 rounded px-1.5 py-0.5 text-xs transition-colors", stateButtonClass(state))}
                      aria-pressed={state !== "neutral"}
                    >
                      <span className="truncate">{incognito.tag(name)}</span>
                      <span className="shrink-0 text-10 tabular-nums opacity-70">{formatCompactCount(count)}</span>
                    </button>
                  )
                })}
              </div>
            )}
          </section>

          <section className="py-1.5">
            <div className="mb-1 flex items-center justify-between px-1">
              <span className="text-10 font-semibold uppercase tracking-wider text-muted-foreground">{t("filterSidebar.trackers")}</span>
              <button type="button" onClick={() => onOpenSectionFlyout("trackers")} className="text-10 text-muted-foreground hover:text-foreground">
                manage
              </button>
            </div>
            <div className="space-y-0.5">
              {trackerEntries.map(({ domain, count }) => {
                const state = getTriState(filters.trackers, filters.excludeTrackers, domain)
                const label = incognito.tracker(domain)
                return (
                  <button
                    key={domain}
                    type="button"
                    onClick={(e) => toggleTracker(domain, e.altKey)}
                    onContextMenu={(e) => { e.preventDefault(); toggleTracker(domain, true) }}
                    className={cn("flex w-full items-center gap-1.5 rounded px-1.5 py-0.5 text-xs transition-colors", stateButtonClass(state))}
                    aria-pressed={state !== "neutral"}
                  >
                    <TrackerIconImage tracker={label} trackerIcons={trackerIcons} />
                    <span className="min-w-0 flex-1 truncate text-left">{label}</span>
                    <span className="shrink-0 text-10 tabular-nums opacity-70">{formatCompactCount(count)}</span>
                  </button>
                )
              })}
            </div>
          </section>
        </div>
      </div>
    </div>
  )
}
