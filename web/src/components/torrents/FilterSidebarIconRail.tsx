/*
 * Copyright (c) 2026, s0up and the autobrr contributors.
 * SPDX-License-Identifier: GPL-2.0-or-later
 */

/* eslint-disable */

import { useTriStateGesture, type useAdaptiveFilterData } from "@/components/torrents/FilterSidebarAdaptiveData"
import {
  FilterHeaderButton,
  formatCompactCount,
  SECTIONS,
  stateButtonClass,
  type SectionKey
} from "@/components/torrents/FilterSidebarPrototypeShared"
import { Button } from "@/components/ui/button"
import { Separator } from "@/components/ui/separator"
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip"
import { TrackerIconImage } from "@/components/ui/tracker-icon"
import { useTrackerIcons } from "@/hooks/useTrackerIcons"
import { useIncognito } from "@/lib/incognito"
import { themeArea } from "@/lib/theme-areas"
import { cn } from "@/lib/utils"
import type { TorrentFilters } from "@/types"
import { ChevronRight, FilterX, Minus, PanelLeftDashed, PanelLeftOpen } from "lucide-react"
import { useMemo, type Ref } from "react"
import { useTranslation } from "react-i18next"

type AdaptiveData = ReturnType<typeof useAdaptiveFilterData>

interface FilterIconRailProps {
  railRef?: Ref<HTMLDivElement>
  live: boolean
  filters: TorrentFilters
  data: AdaptiveData
  isStaleData?: boolean
  openSection: SectionKey | null
  totalActiveFilters: number
  onExpand: () => void
  onHide: () => void
  onClearAll: () => void
  onToggleSection: (section: SectionKey, opener: HTMLElement | null) => void
}

export function FilterIconRail({
  railRef,
  live,
  filters,
  data,
  isStaleData = false,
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
  const gesture = useTriStateGesture()
  const visibleSections = SECTIONS.filter(section => !section.visible || section.visible(filters))

  const liveStatuses = useMemo(() => {
    if (!live) return []
    return data.statusEntries
      .filter(entry => entry.state !== "neutral" || (entry.meta.railPriority !== undefined && entry.count > 0))
      .sort((a, b) => Number(b.state !== "neutral") - Number(a.state !== "neutral") || (a.meta.railPriority ?? 99) - (b.meta.railPriority ?? 99))
      .slice(0, 5)
  }, [data.statusEntries, live])

  const liveTrackers = useMemo(() => {
    if (!live) return []
    return data.trackerGroups
      .filter(group => group.key !== "")
      .sort((a, b) => Number(b.state !== "neutral") - Number(a.state !== "neutral") || b.count - a.count)
      .slice(0, 4)
  }, [data.trackerGroups, live])

  return (
    <div
      ref={railRef}
      {...themeArea("filter-sidebar")}
      className={cn("relative z-40 flex h-full w-full flex-col items-center py-1.5 select-none", isStaleData && "opacity-60 animate-stale")}
    >
      <FilterHeaderButton
        label="Expand filters"
        tooltipSide="right"
        onClick={(event) => { if (event.detail <= 1) onExpand() }}
      >
        <PanelLeftOpen className="size-4" />
      </FilterHeaderButton>
      <Separator className="my-1.5 w-6" />

      <div
        inert={isStaleData}
        className="flex min-h-0 w-full flex-1 flex-col items-center gap-1 overflow-y-auto px-1 pb-2 [mask-image:linear-gradient(to_bottom,black_calc(100%-14px),transparent)] [scrollbar-width:none]"
      >
        {live && liveStatuses.length > 0 && (
          <div className="flex flex-col items-center gap-1">
            {liveStatuses.map(({ meta, fullLabel, count, state }) => (
              <Tooltip key={meta.value}>
                <TooltipTrigger asChild>
                  <button
                    type="button"
                    {...gesture.bind(`rail-status:${meta.value}`, (exclude) => data.toggleStatus(meta.value, exclude))}
                    aria-label={state === "exclude" ? `${fullLabel} (${count}, excluded)` : state === "include" ? `${fullLabel} (${count}, included)` : `${fullLabel} (${count})`}
                    aria-pressed={state !== "neutral"}
                    className={cn(
                      "relative flex w-10 flex-col items-center justify-center gap-0.5 rounded-md py-1 transition-colors",
                      stateButtonClass(state)
                    )}
                  >
                    <meta.icon className={cn("size-3.5 shrink-0", state === "neutral" && meta.toneClass)} />
                    <span className="text-10 font-medium leading-none tabular-nums opacity-75">
                      {formatCompactCount(count)}
                    </span>
                    {state === "exclude" && (
                      <span aria-hidden="true" className="absolute -right-0.5 -top-0.5 flex size-3 items-center justify-center rounded-full bg-destructive text-destructive-foreground">
                        <Minus className="size-2" />
                      </span>
                    )}
                  </button>
                </TooltipTrigger>
                <TooltipContent side="right" className="text-xs">
                  {fullLabel} · {count}
                  <span className="block opacity-70">Click to include · Ctrl/Cmd+click to exclude</span>
                </TooltipContent>
              </Tooltip>
            ))}
          </div>
        )}

        <div className={cn("flex flex-col items-center gap-0.5", live && "my-1 rounded-lg bg-muted/45 p-0.5 ring-1 ring-inset ring-border/40")}>
          {visibleSections.map((section) => {
            const count = section.count(filters)
            const isActiveView = section.key === "views" && Boolean(data.activeView)
            const label = t(section.labelKey)
            const isOpen = openSection === section.key
            return (
              <Tooltip key={section.key}>
                <TooltipTrigger asChild>
                  <Button
                    variant={isOpen ? "secondary" : "ghost"}
                    size="icon"
                    className={cn("group relative size-8 shrink-0", (count > 0 || isActiveView) && "text-primary")}
                    aria-label={isActiveView ? `${label}: ${data.activeView!.name}` : count > 0 ? `${label} (${count} active)` : label}
                    aria-expanded={isOpen}
                    aria-haspopup="dialog"
                    onClick={(event) => onToggleSection(section.key, event.currentTarget)}
                  >
                    <section.icon className="size-4" />
                    <ChevronRight
                      aria-hidden="true"
                      className={cn(
                        "absolute right-0.5 size-2.5 opacity-0 transition-opacity group-hover:opacity-60",
                        isOpen && "opacity-75"
                      )}
                    />
                    {count > 0 && (
                      <span className="absolute -right-0.5 -top-0.5 flex h-3.5 min-w-3.5 items-center justify-center rounded-full bg-primary px-0.5 text-10 font-medium leading-none text-primary-foreground">
                        {count}
                      </span>
                    )}
                    {isActiveView && (
                      <span aria-hidden="true" className="absolute right-1 top-1 size-1.5 rounded-full bg-primary" />
                    )}
                  </Button>
                </TooltipTrigger>
                <TooltipContent side="right" className="text-xs">
                  {label}
                  {isActiveView && <span className="block opacity-70">{data.activeView!.name}</span>}
                  {count > 0 && <span className="block opacity-70">{count} active</span>}
                </TooltipContent>
              </Tooltip>
            )
          })}
        </div>

        {live && liveTrackers.length > 0 && (
          <div className="flex flex-col items-center gap-1 short:hidden">
            {liveTrackers.map((group) => {
              const display = incognito.tracker(group.displayName)
              const iconName = incognito.on ? display : group.iconDomain
              return (
                <Tooltip key={group.key}>
                  <TooltipTrigger asChild>
                    <button
                      type="button"
                      {...gesture.bind(`rail-tracker:${group.key}`, (exclude) => data.toggleTrackerGroup(group.domains, exclude))}
                      aria-label={group.state === "exclude" ? `${display} (${group.count}, excluded)` : group.state === "include" ? `${display} (${group.count}, included)` : `${display} (${group.count})`}
                      aria-pressed={group.state !== "neutral"}
                      className={cn(
                        "relative flex w-10 flex-col items-center justify-center gap-0.5 rounded-md py-1 transition-colors",
                        stateButtonClass(group.state)
                      )}
                    >
                      <TrackerIconImage tracker={iconName} trackerIcons={trackerIcons} />
                      <span className="text-10 leading-none tabular-nums opacity-70">
                        {formatCompactCount(group.count)}
                      </span>
                      {group.state === "exclude" && (
                        <span aria-hidden="true" className="absolute -right-0.5 -top-0.5 flex size-3 items-center justify-center rounded-full bg-destructive text-destructive-foreground">
                          <Minus className="size-2" />
                        </span>
                      )}
                    </button>
                  </TooltipTrigger>
                  <TooltipContent side="right" className="text-xs">
                    {display} · {group.count}
                    <span className="block opacity-70">Click to include · Ctrl/Cmd+click to exclude</span>
                  </TooltipContent>
                </Tooltip>
              )
            })}
          </div>
        )}
      </div>

      <div className="mt-auto flex flex-col items-center gap-1 pt-1">
        {totalActiveFilters > 0 && (
          <Tooltip>
            <TooltipTrigger asChild>
              <Button
                variant="ghost"
                size="icon"
                className="h-7 w-7 text-muted-foreground hover:text-destructive"
                aria-label={`Clear ${totalActiveFilters} sidebar filters`}
                onClick={onClearAll}
              >
                <FilterX className="size-4" />
              </Button>
            </TooltipTrigger>
            <TooltipContent side="right" className="text-xs">Clear {totalActiveFilters} sidebar filters</TooltipContent>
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
