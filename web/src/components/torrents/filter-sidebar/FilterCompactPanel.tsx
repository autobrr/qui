/*
 * Copyright (c) 2026, s0up and the autobrr contributors.
 * SPDX-License-Identifier: GPL-2.0-or-later
 */

import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip"
import { TrackerIconImage } from "@/components/ui/tracker-icon"
import { TruncatedText } from "@/components/ui/truncated-text"
import { usePersistedAccordion } from "@/hooks/usePersistedAccordion"
import { useTrackerIcons } from "@/hooks/useTrackerIcons"
import type { FilterSidebarSectionKey } from "@/lib/filter-sidebar"
import { useIncognito } from "@/lib/incognito"
import { themeArea } from "@/lib/theme-areas"
import { cn } from "@/lib/utils"
import { Bookmark, ChevronRight, FilterX, GitBranch, Minus, X } from "lucide-react"
import { useMemo, useState, type ReactNode } from "react"
import { useTranslation } from "react-i18next"
import { CompactSectionHeading, CompactStatusList } from "./FilterCompactSections"
import { compactRowAriaLabel, formatCompactCount, stateRowClassName } from "./metadata"
import { selectVisibleCategories, useTriStateGesture, type AdaptiveFilterData } from "./useAdaptiveFilterData"

const MAX_INLINE_ROWS = 10

interface FilterCompactPanelProps {
  data: AdaptiveFilterData
  isStaleData?: boolean
  settingsSettled: boolean
  headerActions: ReactNode
  onClearAll: () => void
  onClearSection: (section: FilterSidebarSectionKey) => void
  onOpenSectionFlyout: (section: FilterSidebarSectionKey, opener?: HTMLElement | null) => void
}

export function FilterCompactPanel({
  data,
  isStaleData = false,
  settingsSettled,
  headerActions,
  onClearAll,
  onClearSection,
  onOpenSectionFlyout,
}: FilterCompactPanelProps) {
  const { t } = useTranslation("torrents")
  const incognito = useIncognito()
  const { data: trackerIcons } = useTrackerIcons()
  const gesture = useTriStateGesture()
  const [expandedItems, setExpandedItems] = usePersistedAccordion()
  const [showAllStatuses, setShowAllStatuses] = useState(false)

  const toggleSection = (key: string) => {
    if (!settingsSettled) return
    setExpandedItems((prev) => (prev.includes(key) ? prev.filter((item) => item !== key) : [...prev, key]))
  }

  const statusOpen = expandedItems.includes("status")
  const categoriesOpen = expandedItems.includes("categories")
  const tagsOpen = expandedItems.includes("tags")
  const trackersOpen = expandedItems.includes("trackers")

  const primaryStatuses = useMemo(() => {
    return data.statusEntries.filter((entry) => {
      if (entry.state !== "neutral") return true
      return entry.meta.railPriority !== undefined && entry.count > 0
    })
  }, [data.statusEntries])

  const extraStatusCount = useMemo(() => {
    const primaryKeys = new Set(primaryStatuses.map((entry) => entry.meta.value))
    return data.statusEntries.filter((entry) => !primaryKeys.has(entry.meta.value) && entry.count > 0).length
  }, [data.statusEntries, primaryStatuses])

  const shownStatuses = useMemo(() => {
    if (showAllStatuses) return data.statusEntries.filter((entry) => entry.count > 0 || entry.state !== "neutral")
    return primaryStatuses.length > 0 ? primaryStatuses : data.statusEntries.filter((entry) => entry.count > 0).slice(0, 6)
  }, [data.statusEntries, primaryStatuses, showAllStatuses])

  const visibleCategories = useMemo(
    () => selectVisibleCategories(data.categoryEntries, data.allowSubcategories, MAX_INLINE_ROWS),
    [data.allowSubcategories, data.categoryEntries]
  )

  const visibleTags = useMemo(() => {
    if (data.tagEntries.length <= MAX_INLINE_ROWS) return data.tagEntries
    const active = data.tagEntries.filter((tag) => tag.state !== "neutral")
    const rest = data.tagEntries.filter((tag) => tag.state === "neutral")
    return [...active, ...rest].slice(0, MAX_INLINE_ROWS)
  }, [data.tagEntries])

  const visibleTrackers = useMemo(() => {
    if (data.trackerGroups.length <= MAX_INLINE_ROWS) return data.trackerGroups
    const active = data.trackerGroups.filter((group) => group.state !== "neutral")
    const rest = data.trackerGroups.filter((group) => group.state === "neutral")
    return [...active, ...rest].slice(0, MAX_INLINE_ROWS)
  }, [data.trackerGroups])

  const statusActiveCount = data.statusEntries.filter((entry) => entry.state !== "neutral").length
  const categoryActiveCount = data.categoryEntries.filter((entry) => entry.state !== "neutral").length
  const tagActiveCount = data.tagEntries.filter((entry) => entry.state !== "neutral").length
  const trackerActiveCount = data.trackerGroups.filter((entry) => entry.state !== "neutral").length

  return (
    <div
      {...themeArea("filter-sidebar")}
      className={cn("flex h-full w-full flex-col select-none", isStaleData && "opacity-60 animate-stale")}
    >
      <div className="flex shrink-0 items-center justify-between gap-1 border-b border-border/60 px-2.5 py-1.5">
        <span className="truncate text-sm font-semibold">{t("filterSidebar.title")}</span>
        <div className="flex shrink-0 items-center gap-0.5">
          {data.activeFilterCount > 0 && (
            <Tooltip>
              <TooltipTrigger asChild>
                <button
                  type="button"
                  onClick={onClearAll}
                  aria-label={t("filterSidebar.adaptive.clearActiveCount", { count: data.activeFilterCount })}
                  className="flex size-7 items-center justify-center rounded-md text-muted-foreground hover:bg-muted hover:text-destructive focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
                >
                  <FilterX className="size-3.5" />
                </button>
              </TooltipTrigger>
              <TooltipContent side="bottom" className="text-xs">
                {t("filterSidebar.adaptive.clearActiveCount", { count: data.activeFilterCount })}
              </TooltipContent>
            </Tooltip>
          )}
          {headerActions}
        </div>
      </div>

      <div ref={gesture.ref} inert={isStaleData} className="min-h-0 flex-1 overflow-y-auto overflow-x-hidden overscroll-contain">
        <div className="w-full divide-y divide-border/50 px-2 py-1">
          {data.customExpr && (
            <div className="py-1">
              <div className="flex items-center justify-between gap-1 rounded bg-warning/10 px-1.5 py-1 text-xs text-warning">
                <button
                  type="button"
                  onClick={(event) => onOpenSectionFlyout("custom", event.currentTarget)}
                  className="flex min-w-0 flex-1 items-center gap-1.5 text-left focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
                >
                  <GitBranch className="size-3.5 shrink-0" />
                  <TruncatedText className="min-w-0 flex-1" tooltipContent={data.customExpr}>
                    {t("filterSidebar.customFilter")}
                  </TruncatedText>
                </button>
                <button
                  type="button"
                  onClick={() => onClearSection("custom")}
                  aria-label={t("filterSidebar.adaptive.clearSectionFilters", { section: t("filterSidebar.customFilter") })}
                  className="rounded p-0.5 hover:bg-warning/20 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
                >
                  <X className="size-3" />
                </button>
              </div>
            </div>
          )}

          <div className="py-1">
            <button
              type="button"
              onClick={(event) => onOpenSectionFlyout("views", event.currentTarget)}
              className={cn(
                "flex w-full items-center justify-between gap-1.5 rounded px-1.5 py-1 text-xs font-medium transition-colors hover:bg-muted/80 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring",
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
              collapsed={!statusOpen}
              toggleDisabled={!settingsSettled}
              onToggleCollapse={() => toggleSection("status")}
              onSearch={(opener) => onOpenSectionFlyout("status", opener)}
            />
            {statusOpen && (
              <CompactStatusList
                statuses={shownStatuses}
                extraCount={extraStatusCount}
                showAll={showAllStatuses}
                gesture={gesture}
                onToggleStatus={data.toggleStatus}
                onToggleShowAll={() => setShowAllStatuses((prev) => !prev)}
              />
            )}
          </section>

          <section className="py-1.5">
            <CompactSectionHeading
              title={t("filterSidebar.categories")}
              activeCount={categoryActiveCount}
              collapsed={!categoriesOpen}
              toggleDisabled={!settingsSettled}
              onToggleCollapse={() => toggleSection("categories")}
              onSearch={(opener) => onOpenSectionFlyout("categories", opener)}
            />
            {categoriesOpen && (
              <div className="space-y-0.5">
                {visibleCategories.map((cat) => (
                  <button
                    key={cat.name || "__uncategorized"}
                    type="button"
                    {...gesture.bind(`cat:${cat.name}`, (exclude) => data.toggleCategory(cat.name, exclude))}
                    className={cn(
                      "flex w-full items-center justify-between gap-1.5 rounded px-1.5 py-0.5 text-xs transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring",
                      stateRowClassName(cat.state)
                    )}
                    style={cat.depth > 0 ? { paddingLeft: `${6 + cat.depth * 10}px` } : undefined}
                    aria-label={compactRowAriaLabel(t, cat.displayName, cat.state, cat.count)}
                    data-filter-state={cat.state}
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
                    onClick={(event) => onOpenSectionFlyout("categories", event.currentTarget)}
                    className="mt-0.5 w-full rounded px-1.5 py-0.5 text-left text-10 font-medium text-muted-foreground hover:bg-muted/60 hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
                  >
                    {t("filterSidebar.adaptive.moreItems", { count: data.categoryEntries.length - visibleCategories.length })}
                  </button>
                )}
              </div>
            )}
          </section>

          <section className="py-1.5">
            <CompactSectionHeading
              title={t("filterSidebar.tags")}
              activeCount={tagActiveCount}
              collapsed={!tagsOpen}
              toggleDisabled={!settingsSettled}
              onToggleCollapse={() => toggleSection("tags")}
              onSearch={(opener) => onOpenSectionFlyout("tags", opener)}
            />
            {tagsOpen && (
              <div className="space-y-0.5">
                {visibleTags.map((tag) => (
                  <button
                    key={tag.name || "__untagged"}
                    type="button"
                    {...gesture.bind(`tag:${tag.name}`, (exclude) => data.toggleTag(tag.name, exclude))}
                    className={cn(
                      "flex w-full items-center justify-between gap-1.5 rounded px-1.5 py-0.5 text-xs transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring",
                      stateRowClassName(tag.state)
                    )}
                    aria-label={compactRowAriaLabel(t, tag.displayName, tag.state, tag.count)}
                    data-filter-state={tag.state}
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
                    onClick={(event) => onOpenSectionFlyout("tags", event.currentTarget)}
                    className="mt-0.5 w-full rounded px-1.5 py-0.5 text-left text-10 font-medium text-muted-foreground hover:bg-muted/60 hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
                  >
                    {t("filterSidebar.adaptive.moreItems", { count: data.tagEntries.length - visibleTags.length })}
                  </button>
                )}
              </div>
            )}
          </section>

          <section className="py-1.5">
            <CompactSectionHeading
              title={t("filterSidebar.trackers")}
              activeCount={trackerActiveCount}
              collapsed={!trackersOpen}
              toggleDisabled={!settingsSettled}
              onToggleCollapse={() => toggleSection("trackers")}
              onSearch={(opener) => onOpenSectionFlyout("trackers", opener)}
            />
            {trackersOpen && (
              <div className="space-y-0.5">
                {visibleTrackers.map((group) => {
                  const display = group.key === "" ? group.displayName : incognito.tracker(group.displayName)
                  const iconName = group.key === "" ? "" : (incognito.on ? display : group.iconDomain)
                  return (
                    <button
                      key={group.key || "__no_tracker"}
                      type="button"
                      {...gesture.bind(`tracker:${group.key}`, (exclude) => data.toggleTrackerGroup(group.domains, exclude))}
                      className={cn(
                        "flex w-full items-center gap-1.5 rounded px-1.5 py-0.5 text-xs transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring",
                        stateRowClassName(group.state)
                      )}
                      aria-label={compactRowAriaLabel(t, display, group.state, group.count)}
                      data-filter-state={group.state}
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
                    onClick={(event) => onOpenSectionFlyout("trackers", event.currentTarget)}
                    className="mt-0.5 w-full rounded px-1.5 py-0.5 text-left text-10 font-medium text-muted-foreground hover:bg-muted/60 hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
                  >
                    {t("filterSidebar.adaptive.moreItems", { count: data.trackerGroups.length - visibleTrackers.length })}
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
