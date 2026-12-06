/*
 * Copyright (c) 2026, s0up and the autobrr contributors.
 * SPDX-License-Identifier: GPL-2.0-or-later
 */

/* eslint-disable */

import {
  formatCompactCount,
  getTriState,
  stateButtonClass,
  STATUS_ITEMS,
  toggleTriState,
  type SectionKey
} from "@/components/torrents/FilterSidebarPrototypeShared"
import { Badge } from "@/components/ui/badge"
import { Separator } from "@/components/ui/separator"
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip"
import { TrackerIconImage } from "@/components/ui/tracker-icon"
import { useTrackerIcons } from "@/hooks/useTrackerIcons"
import { useIncognito } from "@/lib/incognito"
import { cn } from "@/lib/utils"
import type { TorrentFilters } from "@/types"
import { Bookmark, ChevronRight, Folder, Tag } from "lucide-react"
import { useMemo, type ReactNode } from "react"
import { useTranslation } from "react-i18next"

interface FilterSidebarMiniStripProps {
  filters: TorrentFilters
  onFilterChange: (filters: TorrentFilters) => void
  torrentCounts?: Record<string, number>
  headerActions: ReactNode
  onOpenSectionFlyout: (section: SectionKey) => void
}

export function FilterSidebarMiniStrip({
  filters,
  onFilterChange,
  torrentCounts,
  headerActions,
  onOpenSectionFlyout,
}: FilterSidebarMiniStripProps) {
  const { t } = useTranslation("torrents")
  const incognito = useIncognito()
  const { data: trackerIcons } = useTrackerIcons()

  const visibleStatuses = useMemo(() => {
    const counts = torrentCounts ?? {}
    return STATUS_ITEMS.filter((item) => {
      if (item.value === "cross-seeds") return filters.status.includes(item.value)
      return (counts[`status:${item.value}`] ?? 0) > 0 || getTriState(filters.status, filters.excludeStatus, item.value) !== "neutral"
    }).slice(0, 10)
  }, [filters.excludeStatus, filters.status, torrentCounts])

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
      .slice(0, 9)
  }, [filters.excludeTrackers, filters.trackers, torrentCounts])

  const toggleStatus = (value: string, exclude: boolean) => {
    const next = toggleTriState(filters.status, filters.excludeStatus, value, exclude)
    onFilterChange({ ...filters, status: next.included, excludeStatus: next.excluded })
  }
  const toggleTracker = (value: string, exclude: boolean) => {
    const next = toggleTriState(filters.trackers, filters.excludeTrackers, value, exclude)
    onFilterChange({ ...filters, trackers: next.included, excludeTrackers: next.excluded })
  }

  const quickFlyouts: Array<{ key: SectionKey; label: string; icon: typeof Folder; count: number }> = [
    { key: "views", label: t("filterSidebar.views.title"), icon: Bookmark, count: 0 },
    { key: "categories", label: t("filterSidebar.categories"), icon: Folder, count: filters.categories.length + filters.excludeCategories.length },
    { key: "tags", label: t("filterSidebar.tags"), icon: Tag, count: filters.tags.length + filters.excludeTags.length },
  ]

  return (
    <div className="flex h-full w-full flex-col select-none">
      <div className="flex shrink-0 items-center justify-between gap-1 border-b border-border/60 px-2 py-1.5">
        <span className="text-10 font-semibold uppercase tracking-wider text-muted-foreground">Filters</span>
        <div className="flex shrink-0 items-center gap-0.5">{headerActions}</div>
      </div>
      <div className="min-h-0 flex-1 overflow-y-auto overflow-x-hidden overscroll-contain">
        <div className="w-full space-y-2.5 p-1.5">
          <div>
            <div className="mb-1 flex items-center justify-between px-0.5">
              <span className="text-10 font-semibold uppercase tracking-wider text-muted-foreground">{t("filterSidebar.status")}</span>
              {filters.status.length + filters.excludeStatus.length > 0 && (
                <span className="text-10 font-medium text-primary">{filters.status.length + filters.excludeStatus.length}</span>
              )}
            </div>
            <div className="grid grid-cols-2 gap-1">
              {visibleStatuses.map((item) => {
                const state = getTriState(filters.status, filters.excludeStatus, item.value)
                const count = torrentCounts?.[`status:${item.value}`] ?? 0
                const fullLabel = t(item.labelKey)
                return (
                  <Tooltip key={item.value} delayDuration={150}>
                    <TooltipTrigger asChild>
                      <button
                        type="button"
                        onClick={(e) => toggleStatus(item.value, e.altKey)}
                        onContextMenu={(e) => { e.preventDefault(); toggleStatus(item.value, true) }}
                        className={cn(
                          "flex items-center justify-between gap-1 rounded-md border border-border/50 px-1.5 py-1 text-10 tabular-nums transition-colors",
                          stateButtonClass(state)
                        )}
                        aria-label={fullLabel}
                        aria-pressed={state !== "neutral"}
                      >
                        <item.icon className="size-3.5 shrink-0" />
                        <span className="truncate">{formatCompactCount(count)}</span>
                      </button>
                    </TooltipTrigger>
                    <TooltipContent side="right" className="text-xs">
                      {fullLabel} ({count})
                      <span className="block opacity-70">Right-click to exclude</span>
                    </TooltipContent>
                  </Tooltip>
                )
              })}
            </div>
          </div>

          {trackerEntries.length > 0 && (
            <div>
              <div className="mb-1 flex items-center justify-between px-0.5">
                <span className="text-10 font-semibold uppercase tracking-wider text-muted-foreground">{t("filterSidebar.trackers")}</span>
                <button type="button" className="text-10 text-muted-foreground hover:text-foreground" onClick={() => onOpenSectionFlyout("trackers")}>
                  all
                </button>
              </div>
              <div className="grid grid-cols-3 gap-1">
                {trackerEntries.map(({ domain, count }) => {
                  const state = getTriState(filters.trackers, filters.excludeTrackers, domain)
                  const label = incognito.tracker(domain)
                  return (
                    <Tooltip key={domain} delayDuration={150}>
                      <TooltipTrigger asChild>
                        <button
                          type="button"
                          onClick={(e) => toggleTracker(domain, e.altKey)}
                          onContextMenu={(e) => { e.preventDefault(); toggleTracker(domain, true) }}
                          className={cn(
                            "flex flex-col items-center justify-center gap-0.5 rounded-md border border-border/50 py-1 text-10 tabular-nums transition-colors",
                            stateButtonClass(state)
                          )}
                          aria-label={label}
                          aria-pressed={state !== "neutral"}
                        >
                          <TrackerIconImage tracker={label} trackerIcons={trackerIcons} />
                          <span className="leading-none opacity-75">{formatCompactCount(count)}</span>
                        </button>
                      </TooltipTrigger>
                      <TooltipContent side="right" className="text-xs">{label} ({count})</TooltipContent>
                    </Tooltip>
                  )
                })}
              </div>
            </div>
          )}

          <Separator />

          <div className="space-y-1">
            {quickFlyouts.map((item) => (
              <button
                key={item.key}
                type="button"
                onClick={() => onOpenSectionFlyout(item.key)}
                className={cn(
                  "flex w-full items-center justify-between gap-1 rounded-md px-1.5 py-1.5 text-xs font-medium transition-colors hover:bg-muted/80",
                  item.count > 0 ? "text-primary" : "text-foreground/85"
                )}
              >
                <span className="flex min-w-0 items-center gap-1.5">
                  <item.icon className="size-3.5 shrink-0" />
                  <span className="truncate">{item.label}</span>
                </span>
                <span className="flex shrink-0 items-center gap-0.5">
                  {item.count > 0 && <Badge variant="secondary" size="sm">{item.count}</Badge>}
                  <ChevronRight className="size-3 opacity-50" />
                </span>
              </button>
            ))}
          </div>
        </div>
      </div>
    </div>
  )
}
