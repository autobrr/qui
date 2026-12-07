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
import { useMemo, type ReactNode } from "react"
import { useTranslation } from "react-i18next"
import { CompactSectionHeading, CompactStatusList, CompactVirtualList } from "./FilterCompactSections"
import {
  CategoryItemContextMenu,
  FilterItemDialogs,
  TagItemContextMenu,
  TrackerItemContextMenu
} from "./FilterItemContextMenus"
import { compactRowAriaLabel, formatCompactCount, stateRowClassName } from "./metadata"
import { useTriStateGesture, type AdaptiveFilterData } from "./useAdaptiveFilterData"
import { useFilterItemManagement } from "./useFilterItemManagement"

interface FilterCompactPanelProps {
  instanceId: number
  instanceIds?: number[]
  readOnly?: boolean
  torrentCounts?: Record<string, number>
  data: AdaptiveFilterData
  isStaleData?: boolean
  settingsSettled: boolean
  headerActions: ReactNode
  onClearAll: () => void
  onClearSection: (section: FilterSidebarSectionKey) => void
  onOpenSectionFlyout: (section: FilterSidebarSectionKey, opener?: HTMLElement | null) => void
}

export function FilterCompactPanel({
  instanceId,
  instanceIds,
  readOnly = false,
  torrentCounts,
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
  const management = useFilterItemManagement({
    instanceId,
    instanceIds,
    readOnly,
    supportsTrackerHealth: data.supportsTrackerHealth,
    subcategoriesEnabled: data.subcategoriesEnabled,
    categories: data.effectiveCategories,
    hasReceivedCategoriesData: data.hasReceivedCategoriesData,
    tags: data.effectiveTags,
    torrentCounts,
  })

  const toggleSection = (key: string) => {
    if (!settingsSettled) return
    setExpandedItems((prev) => (prev.includes(key) ? prev.filter((item) => item !== key) : [...prev, key]))
  }

  const statusOpen = expandedItems.includes("status")
  const categoriesOpen = expandedItems.includes("categories")
  const tagsOpen = expandedItems.includes("tags")
  const trackersOpen = expandedItems.includes("trackers")

  const visibleStatuses = useMemo(
    () => data.statusEntries.filter((entry) => entry.count > 0 || entry.state !== "neutral"),
    [data.statusEntries]
  )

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
                statuses={visibleStatuses}
                gesture={gesture}
                onToggleStatus={data.toggleStatus}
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
              <CompactVirtualList
                items={data.categoryEntries}
                getKey={(cat) => cat.name || "__uncategorized"}
                renderItem={(cat) => {
                  const row = (
                    <button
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
                  )
                  if (cat.isEmptyBucket) return row
                  return (
                    <CategoryItemContextMenu
                      management={management}
                      name={cat.name}
                      allowSubcategories={data.allowSubcategories}
                      isSynthetic={cat.isSynthetic}
                    >
                      {row}
                    </CategoryItemContextMenu>
                  )
                }}
              />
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
              <CompactVirtualList
                items={data.tagEntries}
                getKey={(tag) => tag.name || "__untagged"}
                renderItem={(tag) => {
                  const row = (
                    <button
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
                  )
                  if (tag.isEmptyBucket) return row
                  return (
                    <TagItemContextMenu management={management} tag={tag.name}>
                      {row}
                    </TagItemContextMenu>
                  )
                }}
              />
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
              <CompactVirtualList
                items={data.trackerGroups}
                getKey={(group) => group.key || "__no_tracker"}
                renderItem={(group) => {
                  const display = group.key === "" ? group.displayName : incognito.tracker(group.displayName)
                  const iconName = group.key === "" ? "" : (incognito.on ? display : group.iconDomain)
                  const row = (
                    <button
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
                  if (group.key === "") return row
                  return (
                    <TrackerItemContextMenu management={management} domains={group.domains}>
                      {row}
                    </TrackerItemContextMenu>
                  )
                }}
              />
            )}
          </section>
        </div>
      </div>

      <FilterItemDialogs {...management.dialogsProps} />
    </div>
  )
}
