/*
 * Copyright (c) 2026, s0up and the autobrr contributors.
 * SPDX-License-Identifier: GPL-2.0-or-later
 */

/* eslint-disable */

import {
  FilterHeaderButton,
  formatCompactCount,
  getTriState,
  SECTIONS,
  stateButtonClass,
  STATUS_ITEMS,
  toggleTriState,
  type SectionKey
} from "@/components/torrents/FilterSidebarPrototypeShared"
import { Button } from "@/components/ui/button"
import { Separator } from "@/components/ui/separator"
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip"
import { TrackerIconImage } from "@/components/ui/tracker-icon"
import { useTrackerIcons } from "@/hooks/useTrackerIcons"
import { useIncognito } from "@/lib/incognito"
import { cn } from "@/lib/utils"
import type { TorrentFilters } from "@/types"
import { FilterX, PanelLeftDashed, PanelLeftOpen } from "lucide-react"
import { useMemo } from "react"
import { useTranslation } from "react-i18next"

interface FilterIconRailProps {
  live: boolean
  filters: TorrentFilters
  onFilterChange: (filters: TorrentFilters) => void
  torrentCounts?: Record<string, number>
  openSection: SectionKey | null
  totalActiveFilters: number
  onExpand: () => void
  onHide: () => void
  onClearAll: () => void
  onToggleSection: (section: SectionKey) => void
}

export function FilterIconRail({
  live,
  filters,
  onFilterChange,
  torrentCounts,
  openSection,
  totalActiveFilters,
  onExpand,
  onHide,
  onClearAll,
  onToggleSection,
}: FilterIconRailProps) {
  const { t } = useTranslation("torrents")
  const incognito = useIncognito()
  const { data: trackerIcons } = useTrackerIcons()
  const visibleSections = SECTIONS.filter(section => !section.visible || section.visible(filters))

  const liveStatuses = useMemo(() => {
    if (!live) return []
    const counts = torrentCounts ?? {}
    return STATUS_ITEMS
      .filter((item) => {
        const active = getTriState(filters.status, filters.excludeStatus, item.value) !== "neutral"
        if (active) return true
        return item.railPriority !== undefined && (counts[`status:${item.value}`] ?? 0) > 0
      })
      .sort((a, b) => (a.railPriority ?? 99) - (b.railPriority ?? 99))
      .slice(0, 5)
  }, [filters.excludeStatus, filters.status, live, torrentCounts])

  const liveTrackers = useMemo(() => {
    if (!live) return []
    const counts = torrentCounts ?? {}
    const domains = new Set<string>()
    for (const key of Object.keys(counts)) {
      if (key.startsWith("tracker:")) {
        const domain = key.slice("tracker:".length)
        if (domain && (counts[key] ?? 0) > 0) domains.add(domain)
      }
    }
    for (const domain of [...filters.trackers, ...filters.excludeTrackers]) {
      if (domain) domains.add(domain)
    }
    return [...domains]
      .map(domain => ({
        domain,
        count: counts[`tracker:${domain}`] ?? 0,
        active: getTriState(filters.trackers, filters.excludeTrackers, domain) !== "neutral",
      }))
      .sort((a, b) => Number(b.active) - Number(a.active) || b.count - a.count)
      .slice(0, 4)
  }, [filters.excludeTrackers, filters.trackers, live, torrentCounts])

  const toggleStatus = (value: string, exclude: boolean) => {
    const next = toggleTriState(filters.status, filters.excludeStatus, value, exclude)
    onFilterChange({ ...filters, status: next.included, excludeStatus: next.excluded })
  }
  const toggleTracker = (value: string, exclude: boolean) => {
    const next = toggleTriState(filters.trackers, filters.excludeTrackers, value, exclude)
    onFilterChange({ ...filters, trackers: next.included, excludeTrackers: next.excluded })
  }

  return (
    <div className="relative z-40 flex h-full w-full flex-col items-center py-1.5 select-none">
      <FilterHeaderButton
        label="Expand filters"
        tooltipSide="right"
        onClick={(event) => { if (event.detail <= 1) onExpand() }}
      >
        <PanelLeftOpen className="size-4" />
      </FilterHeaderButton>
      <Separator className="my-1.5 w-6" />

      <div className="flex min-h-0 flex-1 flex-col items-center gap-1 overflow-y-auto px-1 [scrollbar-width:none]">
        {live && liveStatuses.length > 0 && (
          <>
            {liveStatuses.map((item) => {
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
                      aria-label={fullLabel}
                      aria-pressed={state !== "neutral"}
                      className={cn(
                        "flex w-10 flex-col items-center justify-center gap-0.5 rounded-md py-1 transition-colors",
                        stateButtonClass(state)
                      )}
                    >
                      <item.icon className="size-3.5 shrink-0" />
                      <span className="text-10 font-medium leading-none tabular-nums opacity-75">
                        {formatCompactCount(count)}
                      </span>
                    </button>
                  </TooltipTrigger>
                  <TooltipContent side="right" className="text-xs">
                    {fullLabel} · {count}
                    <span className="block opacity-70">Click to filter · Right-click to exclude</span>
                  </TooltipContent>
                </Tooltip>
              )
            })}
            <Separator className="my-1 w-6" />
          </>
        )}

        {visibleSections.map((section) => {
          const count = section.count(filters)
          const label = t(section.labelKey)
          const isOpen = openSection === section.key
          return (
            <Tooltip key={section.key} delayDuration={150}>
              <TooltipTrigger asChild>
                <Button
                  variant={isOpen ? "secondary" : "ghost"}
                  size="icon"
                  className={cn("relative size-8 shrink-0", count > 0 && "text-primary")}
                  aria-label={label}
                  aria-pressed={isOpen}
                  onClick={() => onToggleSection(section.key)}
                >
                  <section.icon className="size-4" />
                  {count > 0 && (
                    <span className="absolute -right-0.5 -top-0.5 flex h-3.5 min-w-3.5 items-center justify-center rounded-full bg-primary px-0.5 text-10 font-medium leading-none text-primary-foreground">
                      {count}
                    </span>
                  )}
                </Button>
              </TooltipTrigger>
              <TooltipContent side="right" className="text-xs">
                {label}
                {count > 0 && <span className="block opacity-70">{count} active</span>}
              </TooltipContent>
            </Tooltip>
          )
        })}

        {live && liveTrackers.length > 0 && (
          <>
            <Separator className="my-1 w-6" />
            {liveTrackers.map(({ domain, count }) => {
              const state = getTriState(filters.trackers, filters.excludeTrackers, domain)
              const label = incognito.tracker(domain)
              return (
                <Tooltip key={domain} delayDuration={150}>
                  <TooltipTrigger asChild>
                    <button
                      type="button"
                      onClick={(e) => toggleTracker(domain, e.altKey)}
                      onContextMenu={(e) => { e.preventDefault(); toggleTracker(domain, true) }}
                      aria-label={label}
                      aria-pressed={state !== "neutral"}
                      className={cn(
                        "flex size-8 shrink-0 items-center justify-center rounded-md transition-colors",
                        stateButtonClass(state)
                      )}
                    >
                      <TrackerIconImage tracker={label} trackerIcons={trackerIcons} />
                    </button>
                  </TooltipTrigger>
                  <TooltipContent side="right" className="text-xs">{label} · {count}</TooltipContent>
                </Tooltip>
              )
            })}
          </>
        )}
      </div>

      <div className="mt-auto flex flex-col items-center gap-1 pt-1.5">
        {totalActiveFilters > 0 && (
          <Tooltip delayDuration={150}>
            <TooltipTrigger asChild>
              <Button
                variant="ghost"
                size="icon"
                className="h-7 w-7 text-muted-foreground hover:text-destructive"
                aria-label="Clear sidebar filters"
                onClick={onClearAll}
              >
                <FilterX className="size-4" />
              </Button>
            </TooltipTrigger>
            <TooltipContent side="right" className="text-xs">Clear sidebar filters</TooltipContent>
          </Tooltip>
        )}
        <Separator className="my-0.5 w-6" />
        <FilterHeaderButton label="Hide filters" tooltipSide="right" onClick={onHide}>
          <PanelLeftDashed className="size-4" />
        </FilterHeaderButton>
      </div>
    </div>
  )
}
