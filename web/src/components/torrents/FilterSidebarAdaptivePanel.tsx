/*
 * Copyright (c) 2026, s0up and the autobrr contributors.
 * SPDX-License-Identifier: GPL-2.0-or-later
 */

/* eslint-disable */

import { useTriStateGesture, type useAdaptiveFilterData } from "@/components/torrents/FilterSidebarAdaptiveData"
import {
  ActiveFilterStrip,
  CompactSectionHeading,
  CompactStatusList,
  rowAriaLabel
} from "@/components/torrents/FilterSidebarCompactSections"
import { formatCompactCount, stateButtonClass, type SectionKey } from "@/components/torrents/FilterSidebarPrototypeShared"
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip"
import { TrackerIconImage } from "@/components/ui/tracker-icon"
import { TruncatedText } from "@/components/ui/truncated-text"
import { useTrackerIcons } from "@/hooks/useTrackerIcons"
import { useIncognito } from "@/lib/incognito"
import { themeArea } from "@/lib/theme-areas"
import { cn } from "@/lib/utils"
import { Bookmark, ChevronRight, FilterX, Minus } from "lucide-react"
import { useMemo, useState, type ReactNode } from "react"
import { useTranslation } from "react-i18next"

const MAX_INLINE_ROWS = 10

type AdaptiveData = ReturnType<typeof useAdaptiveFilterData>

interface AdaptiveCompactPanelProps {
  layout: "grid-compact" | "list-compact"
  data: AdaptiveData
  isStaleData?: boolean
  headerActions: ReactNode
  onClearAll: () => void
  onOpenSectionFlyout: (section: SectionKey) => void
}

export function AdaptiveCompactPanel({
  layout,
  data,
  isStaleData = false,
  headerActions,
  onClearAll,
  onOpenSectionFlyout,
}: AdaptiveCompactPanelProps) {
  const { t } = useTranslation("torrents")
  const incognito = useIncognito()
  const { data: trackerIcons } = useTrackerIcons()
  const gesture = useTriStateGesture()
  const [showAllStatuses, setShowAllStatuses] = useState(false)
  const [collapsedSections, setCollapsedSections] = useState<Record<string, boolean>>({})

  const toggleSection = (key: string) => {
    setCollapsedSections(prev => ({ ...prev, [key]: !prev[key] }))
  }

  const primaryStatuses = useMemo(() => {
    return data.statusEntries.filter((entry) => {
      if (entry.state !== "neutral") return true
      return entry.meta.railPriority !== undefined && entry.count > 0
    })
  }, [data.statusEntries])

  const extraStatusCount = useMemo(() => {
    const primaryKeys = new Set(primaryStatuses.map(entry => entry.meta.value))
    return data.statusEntries.filter(entry => !primaryKeys.has(entry.meta.value) && entry.count > 0).length
  }, [data.statusEntries, primaryStatuses])

  const shownStatuses = useMemo(() => {
    if (showAllStatuses) return data.statusEntries.filter(entry => entry.count > 0 || entry.state !== "neutral")
    return primaryStatuses.length > 0 ? primaryStatuses : data.statusEntries.filter(entry => entry.count > 0).slice(0, 6)
  }, [data.statusEntries, primaryStatuses, showAllStatuses])

  const visibleCategories = useMemo(() => {
    if (data.categoryEntries.length <= MAX_INLINE_ROWS || data.allowSubcategories) {
      return data.categoryEntries.slice(0, MAX_INLINE_ROWS)
    }
    const active = data.categoryEntries.filter(c => c.state !== "neutral")
    const rest = data.categoryEntries.filter(c => c.state === "neutral")
    return [...active, ...rest].slice(0, MAX_INLINE_ROWS)
  }, [data.allowSubcategories, data.categoryEntries])

  const visibleTags = useMemo(() => {
    if (data.tagEntries.length <= MAX_INLINE_ROWS) return data.tagEntries
    const active = data.tagEntries.filter(tag => tag.state !== "neutral")
    const rest = data.tagEntries.filter(tag => tag.state === "neutral")
    return [...active, ...rest].slice(0, MAX_INLINE_ROWS)
  }, [data.tagEntries])

  const visibleTrackers = useMemo(() => {
    if (data.trackerGroups.length <= MAX_INLINE_ROWS) return data.trackerGroups
    const active = data.trackerGroups.filter(g => g.state !== "neutral")
    const rest = data.trackerGroups.filter(g => g.state === "neutral")
    return [...active, ...rest].slice(0, MAX_INLINE_ROWS)
  }, [data.trackerGroups])

  const statusActiveCount = data.statusEntries.filter(s => s.state !== "neutral").length
  const categoryActiveCount = data.categoryEntries.filter(c => c.state !== "neutral").length
  const tagActiveCount = data.tagEntries.filter(tag => tag.state !== "neutral").length
  const trackerActiveCount = data.trackerGroups.filter(g => g.state !== "neutral").length
  const isGrid = layout === "grid-compact"

  return (
    <div
      {...themeArea("filter-sidebar")}
      className={cn("flex h-full w-full flex-col select-none", isStaleData && "opacity-60 animate-stale")}
    >
      <div className="flex shrink-0 items-center justify-between gap-1 border-b border-border/60 px-2.5 py-1.5">
        <span className="truncate text-sm font-semibold">{t("filterSidebar.title")}</span>
        <div className="flex shrink-0 items-center gap-0.5">
          {data.activeChips.length > 0 && (
            <Tooltip>
              <TooltipTrigger asChild>
                <button
                  type="button"
                  onClick={onClearAll}
                  aria-label="Clear sidebar filters"
                  className="flex h-7 w-7 items-center justify-center rounded-md text-muted-foreground hover:bg-muted hover:text-destructive"
                >
                  <FilterX className="size-3.5" />
                </button>
              </TooltipTrigger>
              <TooltipContent side="bottom" className="text-xs">Clear {data.activeChips.length} active</TooltipContent>
            </Tooltip>
          )}
          {headerActions}
        </div>
      </div>

      <div inert={isStaleData} className="min-h-0 flex-1 overflow-y-auto overflow-x-hidden overscroll-contain">
        <div className="w-full divide-y divide-border/50 px-2 py-1">
          <ActiveFilterStrip chips={data.activeChips} />

          <div className="py-1">
            <button
              type="button"
              onClick={() => onOpenSectionFlyout("views")}
              className={cn(
                "flex w-full items-center justify-between gap-1.5 rounded px-1.5 py-1 text-xs font-medium transition-colors hover:bg-muted/80",
                data.activeView ? "bg-primary/10 text-primary" : "text-muted-foreground hover:text-foreground"
              )}
            >
              <span className="flex min-w-0 items-center gap-1.5">
                <Bookmark className="size-3.5 shrink-0" />
                <TruncatedText className="min-w-0 flex-1 text-left">
                  {data.activeView ? data.activeView.name : t("filterSidebar.views.title")}
                </TruncatedText>
              </span>
              <ChevronRight className="size-3 shrink-0 opacity-60" />
            </button>
          </div>

          <section className="py-1.5">
            <CompactSectionHeading
              title={t("filterSidebar.status")}
              activeCount={statusActiveCount}
              collapsed={Boolean(collapsedSections.status)}
              onToggleCollapse={() => toggleSection("status")}
              onSearch={() => onOpenSectionFlyout("status")}
            />
            {!collapsedSections.status && (
              <CompactStatusList
                isGrid={isGrid}
                statuses={shownStatuses}
                extraCount={extraStatusCount}
                showAll={showAllStatuses}
                gesture={gesture}
                onToggleStatus={data.toggleStatus}
                onToggleShowAll={() => setShowAllStatuses(prev => !prev)}
              />
            )}
          </section>

          <section className="py-1.5">
            <CompactSectionHeading
              title={t("filterSidebar.categories")}
              activeCount={categoryActiveCount}
              collapsed={Boolean(collapsedSections.categories)}
              onToggleCollapse={() => toggleSection("categories")}
              onSearch={() => onOpenSectionFlyout("categories")}
            />
            {!collapsedSections.categories && (
              <div className="space-y-0.5">
                {visibleCategories.map((cat) => (
                  <button
                    key={cat.name || "__uncategorized"}
                    type="button"
                    {...gesture.bind(`cat:${cat.name}`, (exclude) => data.toggleCategory(cat.name, exclude))}
                    className={cn("flex w-full items-center justify-between gap-1.5 rounded px-1.5 py-0.5 text-xs transition-colors", stateButtonClass(cat.state))}
                    style={cat.depth > 0 ? { paddingLeft: `${6 + cat.depth * 10}px` } : undefined}
                    aria-label={rowAriaLabel(cat.displayName, cat.state, cat.count)}
                    aria-pressed={cat.state !== "neutral"}
                  >
                    <span className="flex min-w-0 flex-1 items-center gap-1">
                      {cat.state === "exclude" && <Minus className="size-3 shrink-0" />}
                      <TruncatedText
                        className={cn("min-w-0 flex-1 text-left", cat.isEmptyBucket && "italic text-muted-foreground")}
                        tooltipContent={cat.sizeLabel ? `${cat.displayName} (${cat.sizeLabel})` : undefined}
                      >
                        {cat.displayName}
                      </TruncatedText>
                    </span>
                    <span className="shrink-0 text-10 tabular-nums opacity-70">{formatCompactCount(cat.count)}</span>
                  </button>
                ))}
                {data.categoryEntries.length > visibleCategories.length && (
                  <button
                    type="button"
                    onClick={() => onOpenSectionFlyout("categories")}
                    className="mt-0.5 w-full rounded px-1.5 py-0.5 text-left text-10 font-medium text-muted-foreground hover:bg-muted/60 hover:text-foreground"
                  >
                    +{data.categoryEntries.length - visibleCategories.length} more…
                  </button>
                )}
              </div>
            )}
          </section>

          <section className="py-1.5">
            <CompactSectionHeading
              title={t("filterSidebar.tags")}
              activeCount={tagActiveCount}
              collapsed={Boolean(collapsedSections.tags)}
              onToggleCollapse={() => toggleSection("tags")}
              onSearch={() => onOpenSectionFlyout("tags")}
            />
            {!collapsedSections.tags && (
              isGrid ? (
                <div className="flex flex-wrap gap-1 px-0.5">
                  {visibleTags.map((tag) => (
                    <button
                      key={tag.name || "__untagged"}
                      type="button"
                      {...gesture.bind(`tag:${tag.name}`, (exclude) => data.toggleTag(tag.name, exclude))}
                      className={cn("inline-flex max-w-full items-center gap-1 rounded-full border border-border/50 px-2 py-0.5 text-xs transition-colors", stateButtonClass(tag.state))}
                      aria-label={rowAriaLabel(tag.displayName, tag.state, tag.count)}
                      aria-pressed={tag.state !== "neutral"}
                    >
                      {tag.state === "exclude" && <Minus className="size-2.5 shrink-0" />}
                      <TruncatedText className="min-w-0" tooltipContent={tag.sizeLabel ? `${tag.displayName} (${tag.sizeLabel})` : undefined}>
                        {tag.displayName}
                      </TruncatedText>
                      <span className="shrink-0 text-10 tabular-nums opacity-65">{formatCompactCount(tag.count)}</span>
                    </button>
                  ))}
                </div>
              ) : (
                <div className="space-y-0.5">
                  {visibleTags.map((tag) => (
                    <button
                      key={tag.name || "__untagged"}
                      type="button"
                      {...gesture.bind(`tag:${tag.name}`, (exclude) => data.toggleTag(tag.name, exclude))}
                      className={cn("flex w-full items-center justify-between gap-1.5 rounded px-1.5 py-0.5 text-xs transition-colors", stateButtonClass(tag.state))}
                      aria-label={rowAriaLabel(tag.displayName, tag.state, tag.count)}
                      aria-pressed={tag.state !== "neutral"}
                    >
                      <span className="flex min-w-0 flex-1 items-center gap-1">
                        {tag.state === "exclude" && <Minus className="size-3 shrink-0" />}
                        <TruncatedText
                          className={cn("min-w-0 flex-1 text-left", tag.isEmptyBucket && "italic text-muted-foreground")}
                          tooltipContent={tag.sizeLabel ? `${tag.displayName} (${tag.sizeLabel})` : undefined}
                        >
                          {tag.displayName}
                        </TruncatedText>
                      </span>
                      <span className="shrink-0 text-10 tabular-nums opacity-70">{formatCompactCount(tag.count)}</span>
                    </button>
                  ))}
                  {data.tagEntries.length > visibleTags.length && (
                    <button
                      type="button"
                      onClick={() => onOpenSectionFlyout("tags")}
                      className="mt-0.5 w-full rounded px-1.5 py-0.5 text-left text-10 font-medium text-muted-foreground hover:bg-muted/60 hover:text-foreground"
                    >
                      +{data.tagEntries.length - visibleTags.length} more…
                    </button>
                  )}
                </div>
              )
            )}
          </section>

          <section className="py-1.5">
            <CompactSectionHeading
              title={t("filterSidebar.trackers")}
              activeCount={trackerActiveCount}
              collapsed={Boolean(collapsedSections.trackers)}
              onToggleCollapse={() => toggleSection("trackers")}
              onSearch={() => onOpenSectionFlyout("trackers")}
            />
            {!collapsedSections.trackers && (
              <div className="space-y-0.5">
                {visibleTrackers.map((group) => {
                  const display = group.key === "" ? group.displayName : incognito.tracker(group.displayName)
                  const iconName = group.key === "" ? "" : (incognito.on ? display : group.iconDomain)
                  return (
                    <button
                      key={group.key || "__no_tracker"}
                      type="button"
                      {...gesture.bind(`tracker:${group.key}`, (exclude) => data.toggleTrackerGroup(group.domains, exclude))}
                      className={cn("flex w-full items-center gap-1.5 rounded px-1.5 py-0.5 text-xs transition-colors", stateButtonClass(group.state))}
                      aria-label={rowAriaLabel(display, group.state, group.count)}
                      aria-pressed={group.state !== "neutral"}
                    >
                      {group.state === "exclude" ? (
                        <Minus className="size-3.5 shrink-0" />
                      ) : group.key !== "" ? (
                        <TrackerIconImage tracker={iconName} trackerIcons={trackerIcons} />
                      ) : null}
                      <TruncatedText
                        className={cn("min-w-0 flex-1 text-left", group.key === "" && "italic text-muted-foreground")}
                        tooltipContent={group.isCustomized ? `${display} (${group.domains.map(incognito.tracker).join(", ")})` : undefined}
                      >
                        {display}
                      </TruncatedText>
                      <span className="shrink-0 text-10 tabular-nums opacity-70">{formatCompactCount(group.count)}</span>
                    </button>
                  )
                })}
                {data.trackerGroups.length > visibleTrackers.length && (
                  <button
                    type="button"
                    onClick={() => onOpenSectionFlyout("trackers")}
                    className="mt-0.5 w-full rounded px-1.5 py-0.5 text-left text-10 font-medium text-muted-foreground hover:bg-muted/60 hover:text-foreground"
                  >
                    +{data.trackerGroups.length - visibleTrackers.length} more…
                  </button>
                )}
              </div>
            )}
          </section>
        </div>
      </div>
    </div>
  )
}
