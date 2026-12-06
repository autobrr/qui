/*
 * Copyright (c) 2026, s0up and the autobrr contributors.
 * SPDX-License-Identifier: GPL-2.0-or-later
 */

import { Separator } from "@/components/ui/separator"
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip"
import { TrackerIconImage } from "@/components/ui/tracker-icon"
import { useTrackerIcons } from "@/hooks/useTrackerIcons"
import type { FilterSidebarSectionKey } from "@/lib/filter-sidebar"
import { useIncognito } from "@/lib/incognito"
import { themeArea } from "@/lib/theme-areas"
import { cn } from "@/lib/utils"
import type { TorrentFilters } from "@/types"
import { ChevronRight, FilterX, Minus, PanelLeftDashed, PanelLeftOpen } from "lucide-react"
import { useMemo, type CSSProperties, type Ref } from "react"
import { useTranslation } from "react-i18next"
import { FilterHeaderButton } from "./FilterHeaderButton"
import { compactRowAriaLabel, FILTER_SECTIONS, formatCompactCount, stateRowClassName } from "./metadata"
import { useTriStateGesture, type AdaptiveFilterData } from "./useAdaptiveFilterData"

const RAIL_SCROLL_STYLE: CSSProperties = {
  scrollbarWidth: "none",
  maskImage: "linear-gradient(to bottom, black calc(100% - 14px), transparent)",
}

interface FilterLiveRailProps {
  railRef?: Ref<HTMLDivElement>
  filters: TorrentFilters
  data: AdaptiveFilterData
  isStaleData?: boolean
  settingsSettled: boolean
  openSection: FilterSidebarSectionKey | null
  onExpand: () => void
  onHide: () => void
  onClearAll: () => void
  onToggleSection: (section: FilterSidebarSectionKey, opener: HTMLElement | null) => void
}

export function FilterLiveRail({
  railRef,
  filters,
  data,
  isStaleData = false,
  settingsSettled,
  openSection,
  onExpand,
  onHide,
  onClearAll,
  onToggleSection,
}: FilterLiveRailProps) {
  const { t } = useTranslation("torrents")
  const { t: tCommon } = useTranslation("common")
  const incognito = useIncognito()
  const { data: trackerIcons } = useTrackerIcons()
  const gesture = useTriStateGesture()

  const visibleSections = FILTER_SECTIONS.filter((section) => !section.visible || section.visible(filters))

  const liveStatuses = useMemo(() => {
    return data.statusEntries
      .filter((entry) => entry.state !== "neutral" || (entry.meta.railPriority !== undefined && entry.count > 0))
      .sort((a, b) => Number(b.state !== "neutral") - Number(a.state !== "neutral") || (a.meta.railPriority ?? 99) - (b.meta.railPriority ?? 99))
      .slice(0, 5)
  }, [data.statusEntries])

  const liveTrackers = useMemo(() => {
    return data.trackerGroups
      .filter((group) => group.key !== "")
      .sort((a, b) => Number(b.state !== "neutral") - Number(a.state !== "neutral") || b.count - a.count)
      .slice(0, 4)
  }, [data.trackerGroups])

  return (
    <div
      ref={railRef}
      {...themeArea("filter-sidebar")}
      className={cn("relative z-40 flex h-full w-full flex-col items-center py-1.5 select-none", isStaleData && "opacity-60 animate-stale")}
    >
      <FilterHeaderButton
        label={t("filterSidebar.adaptive.expandFilters")}
        tooltipSide="right"
        disabled={!settingsSettled}
        onClick={(event) => { if (event.detail <= 1) onExpand() }}
      >
        <PanelLeftOpen className="size-4" />
      </FilterHeaderButton>
      <Separator className="my-1.5 w-6" />

      <div
        ref={gesture.ref}
        inert={isStaleData}
        style={RAIL_SCROLL_STYLE}
        className="flex min-h-0 w-full flex-1 flex-col items-center gap-1 overflow-y-auto px-1 pb-2"
      >
        {liveStatuses.length > 0 && (
          <div className="flex flex-col items-center gap-1">
            {liveStatuses.map(({ meta, fullLabel, count, state }) => (
              <Tooltip key={meta.value}>
                <TooltipTrigger asChild>
                  <button
                    type="button"
                    {...gesture.bind(`rail-status:${meta.value}`, (exclude) => data.toggleStatus(meta.value, exclude))}
                    aria-label={compactRowAriaLabel(t, fullLabel, state, count)}
                    data-filter-state={state}
                    className={cn(
                      "relative flex w-10 flex-col items-center justify-center gap-0.5 rounded-md py-1 transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring",
                      stateRowClassName(state)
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
                  {t("filterSidebar.adaptive.railItemSummary", { name: fullLabel, total: count })}
                  <span className="block opacity-70">{t("filterSidebar.adaptive.railToggleHint")}</span>
                </TooltipContent>
              </Tooltip>
            ))}
          </div>
        )}

        <div className="my-1 flex flex-col items-center gap-0.5 rounded-lg bg-muted/45 p-0.5 ring-1 ring-inset ring-border/40">
          {visibleSections.map((section) => {
            const count = section.count(filters)
            const activeViewName = section.key === "views" ? (data.activeView?.name ?? null) : null
            const label = t(section.labelKey)
            const isOpen = openSection === section.key
            const ariaLabel = activeViewName !== null
              ? t("filterSidebar.adaptive.sectionWithView", { section: label, view: activeViewName })
              : count > 0
                ? t("filterSidebar.adaptive.sectionActiveCount", { section: label, count })
                : label
            return (
              <Tooltip key={section.key}>
                <TooltipTrigger asChild>
                  <button
                    type="button"
                    className={cn(
                      "group relative inline-flex size-8 shrink-0 items-center justify-center rounded-md transition-colors hover:bg-accent hover:text-accent-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring",
                      isOpen && "bg-secondary text-secondary-foreground",
                      (count > 0 || activeViewName !== null) && "text-primary"
                    )}
                    aria-label={ariaLabel}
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
                    {activeViewName !== null && (
                      <span aria-hidden="true" className="absolute right-1 top-1 size-1.5 rounded-full bg-primary" />
                    )}
                  </button>
                </TooltipTrigger>
                <TooltipContent side="right" className="text-xs">
                  {label}
                  {activeViewName !== null && <span className="block opacity-70">{activeViewName}</span>}
                  {count > 0 && <span className="block opacity-70">{t("filterSidebar.adaptive.activeCount", { count })}</span>}
                </TooltipContent>
              </Tooltip>
            )
          })}
        </div>

        {liveTrackers.length > 0 && (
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
                      aria-label={compactRowAriaLabel(t, display, group.state, group.count)}
                      data-filter-state={group.state}
                      className={cn(
                        "relative flex w-10 flex-col items-center justify-center gap-0.5 rounded-md py-1 transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring",
                        stateRowClassName(group.state)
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
                    {t("filterSidebar.adaptive.railItemSummary", { name: display, total: group.count })}
                    <span className="block opacity-70">{t("filterSidebar.adaptive.railToggleHint")}</span>
                  </TooltipContent>
                </Tooltip>
              )
            })}
          </div>
        )}
      </div>

      <div className="mt-auto flex flex-col items-center gap-1 pt-1">
        {data.activeFilterCount > 0 && (
          <Tooltip>
            <TooltipTrigger asChild>
              <button
                type="button"
                className="inline-flex size-7 items-center justify-center rounded-md text-muted-foreground transition-colors hover:bg-muted hover:text-destructive focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
                aria-label={t("filterSidebar.adaptive.clearActiveCount", { count: data.activeFilterCount })}
                onClick={onClearAll}
              >
                <FilterX className="size-4" />
              </button>
            </TooltipTrigger>
            <TooltipContent side="right" className="text-xs">
              {t("filterSidebar.adaptive.clearActiveCount", { count: data.activeFilterCount })}
            </TooltipContent>
          </Tooltip>
        )}
        <Separator className="my-0.5 w-6" />
        <FilterHeaderButton
          label={tCommon("header.hideFilters")}
          tooltipSide="right"
          disabled={!settingsSettled}
          onClick={onHide}
        >
          <PanelLeftDashed className="size-4" />
        </FilterHeaderButton>
      </div>
    </div>
  )
}
