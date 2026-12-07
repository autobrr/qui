/*
 * Copyright (c) 2026, s0up and the autobrr contributors.
 * SPDX-License-Identifier: GPL-2.0-or-later
 */

import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip"
import { TruncatedText } from "@/components/ui/truncated-text"
import { cn } from "@/lib/utils"
import { useVirtualizer } from "@tanstack/react-virtual"
import { ChevronDown, ChevronRight, Minus, Search } from "lucide-react"
import { Fragment, useRef, type ReactNode } from "react"
import { useTranslation } from "react-i18next"
import { compactRowAriaLabel, formatCompactCount, stateRowClassName } from "./metadata"
import type { StatusEntry, TriStateGestureBinder } from "./useAdaptiveFilterData"

export const COMPACT_VIRTUAL_THRESHOLD = 250
const COMPACT_ROW_HEIGHT = 24

interface CompactSectionHeadingProps {
  title: string
  activeCount: number
  collapsed: boolean
  toggleDisabled?: boolean
  onToggleCollapse: () => void
  onSearch: (opener: HTMLElement) => void
}

export function CompactSectionHeading({
  title,
  activeCount,
  collapsed,
  toggleDisabled = false,
  onToggleCollapse,
  onSearch,
}: CompactSectionHeadingProps) {
  const { t } = useTranslation("torrents")
  const browseLabel = t("filterSidebar.adaptive.searchAndBrowse", { section: title })
  return (
    <div className="mb-1 flex items-center justify-between gap-1 px-0.5">
      <button
        type="button"
        disabled={toggleDisabled}
        onClick={onToggleCollapse}
        aria-expanded={!collapsed}
        className="flex min-w-0 flex-1 items-center gap-1 rounded px-1 py-0.5 text-left text-10 font-semibold uppercase tracking-wider text-muted-foreground hover:bg-muted/60 hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring disabled:pointer-events-none"
      >
        {collapsed ? <ChevronRight className="size-3 shrink-0" /> : <ChevronDown className="size-3 shrink-0" />}
        <span className="truncate">{title}</span>
        {activeCount > 0 && (
          <span className="shrink-0 rounded-full bg-primary/15 px-1.5 text-10 font-medium leading-4 text-primary tabular-nums">
            {activeCount}
          </span>
        )}
      </button>
      <Tooltip>
        <TooltipTrigger asChild>
          <button
            type="button"
            onClick={(event) => onSearch(event.currentTarget)}
            aria-label={browseLabel}
            className="flex size-5 shrink-0 items-center justify-center rounded text-muted-foreground hover:bg-muted hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
          >
            <Search className="size-3" />
          </button>
        </TooltipTrigger>
        <TooltipContent side="right" className="text-xs">{browseLabel}</TooltipContent>
      </Tooltip>
    </div>
  )
}

interface CompactStatusListProps {
  statuses: readonly StatusEntry[]
  gesture: TriStateGestureBinder
  onToggleStatus: (value: string, exclude: boolean) => void
}

export function CompactStatusList({
  statuses,
  gesture,
  onToggleStatus,
}: CompactStatusListProps) {
  const { t } = useTranslation("torrents")
  return (
    <div className="space-y-0.5">
      {statuses.map(({ meta, fullLabel, count, state }) => (
        <button
          key={meta.value}
          type="button"
          {...gesture.bind(`status:${meta.value}`, (exclude) => onToggleStatus(meta.value, exclude))}
          aria-label={compactRowAriaLabel(t, fullLabel, state, count)}
          data-filter-state={state}
          className={cn(
            "flex w-full items-center gap-1.5 rounded px-1.5 py-0.5 text-xs transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring",
            stateRowClassName(state)
          )}
        >
          {state === "exclude" ? (
            <Minus className="size-3.5 shrink-0" />
          ) : (
            <meta.icon className={cn("size-3.5 shrink-0", state === "neutral" && count > 0 && meta.alertToneClass)} />
          )}
          <TruncatedText className="min-w-0 flex-1 text-left">{fullLabel}</TruncatedText>
          {meta.value !== "cross-seeds" && (
            <span className="shrink-0 text-10 tabular-nums opacity-70">{formatCompactCount(count)}</span>
          )}
        </button>
      ))}
    </div>
  )
}

interface CompactVirtualListProps<T> {
  items: readonly T[]
  getKey: (item: T) => string
  renderItem: (item: T) => ReactNode
}

function CompactVirtualizedBody<T>({ items, getKey, renderItem }: CompactVirtualListProps<T>) {
  const scrollRef = useRef<HTMLDivElement>(null)
  const virtualizer = useVirtualizer({
    count: items.length,
    getScrollElement: () => scrollRef.current,
    estimateSize: () => COMPACT_ROW_HEIGHT,
    overscan: 10,
  })

  return (
    <div ref={scrollRef} className="max-h-96 overflow-auto">
      <div className="relative" style={{ height: `${virtualizer.getTotalSize()}px` }}>
        {virtualizer.getVirtualItems().map((virtualRow) => {
          const item = items[virtualRow.index]
          if (item === undefined) return null
          return (
            <div
              key={getKey(item)}
              style={{
                position: "absolute",
                top: 0,
                left: 0,
                width: "100%",
                height: `${virtualRow.size}px`,
                transform: `translateY(${virtualRow.start}px)`,
              }}
            >
              {renderItem(item)}
            </div>
          )
        })}
      </div>
    </div>
  )
}

export function CompactVirtualList<T>(props: CompactVirtualListProps<T>) {
  if (props.items.length > COMPACT_VIRTUAL_THRESHOLD) {
    return <CompactVirtualizedBody {...props} />
  }
  return (
    <div className="space-y-0.5">
      {props.items.map((item) => (
        <Fragment key={props.getKey(item)}>{props.renderItem(item)}</Fragment>
      ))}
    </div>
  )
}
